import { RAID } from "../content/npcs";
import { GAME } from "../content/data";
import { sanitizeLoadout } from "../content/loadout";
import { randomCode } from "./rng";
import { currentLoadout, settings } from "./settings";
import { dressed } from "./wardrobe";
import { RoomHost } from "../net/RoomHost";
import { RoomClient } from "../net/RoomClient";
import { createClientTransport, createDirectory, createHostTransport, openPublic, type ClientTransport, type HostTransport } from "../net/transport";
import type { Channel } from "../net/channel";
import type { RoomAdvert } from "../net/common";
import type { RoomSettings } from "../net/protocol";
import { PUBLIC_ROOMS, publicRoomSettings, type PublicRoom } from "../content/rooms";

/** The currently active room connection; survives scene changes between lobby and game. */
class Session {
  host: RoomHost | null = null;
  client: RoomClient | null = null;
  practice = false;
  /** public room the lobby should (re)join on entry, set after losing a host tie-break (local mode) */
  autoJoin: string | null = null;
  private transport: ClientTransport | null = null;

  /** Host a new custom room. */
  hostRoom(rs: RoomSettings): Promise<RoomClient> {
    this.leave();
    return this.startHost(rs, createHostTransport({ code: randomCode(), listed: rs.public, maxPlayers: rs.maxPlayers }));
  }

  private async startHost(rs: RoomSettings, transport: HostTransport, code = ""): Promise<RoomClient> {
    const directory = rs.public ? createDirectory() : null;
    // the status connection and the room are independent: run them side by side. Status is optional.
    const directoryReady = directory ? directory.start(null).catch(() => {}) : Promise.resolve();
    const host = new RoomHost(code, rs, transport, directory);
    let conflict = false;
    const yieldRoom = () => {
      // someone else claimed this public room a moment before us: become their client
      if (this.host !== host || !this.client) return;
      this.autoJoin = rs.fixed ?? null;
      this.client.closeReason = "Room already hosted, rejoining";
      this.leave();
    };
    host.onConflict = () => {
      conflict = true;
      yieldRoom();
    };
    try {
      const [ch] = await Promise.all([host.open(), directoryReady]);
      this.host = host;
      this.client = new RoomClient(ch, true);
      this.client.join(settings.name, dressed(currentLoadout()));
      if (conflict) setTimeout(yieldRoom, 0); // after the caller has wired up close listeners
      else if (rs.fixed) {
        // a public room has no lobby: its match starts at once and restarts when it ends, others join it live
        await new Promise((r) => setTimeout(r, 30)); // after the host's own join has been handled
        if (this.host === host) await host.startMatch();
      }
      return this.client;
    } catch (e) {
      host.close();
      throw e;
    }
  }

  async joinRoom(code: string): Promise<RoomClient> {
    this.leave();
    const t = createClientTransport();
    try {
      const ch = await t.connect(code.trim().toUpperCase());
      return this.attachClient(t, ch);
    } catch (e) {
      t.close();
      throw e;
    }
  }

  /** Join a fixed public room, or host it if nobody is. */
  async joinPublic(room: PublicRoom): Promise<RoomClient> {
    this.leave();
    const r = await openPublic(room);
    if ("ch" in r) return this.attachClient(r.client, r.ch);
    return this.startHost(publicRoomSettings(room), r.host, r.code);
  }

  /**
   * Play online: join a running public match, the busiest one with room (a custom room only if its match is on), or if
   * there is none open an empty public room and host it. No room to choose.
   */
  async quickPlay(): Promise<RoomClient> {
    this.leave();
    let ads: RoomAdvert[] = [];
    const dir = createDirectory();
    // the room list is a nicety: without it (offline, slow) we just open a room. Wait for the first list, not for
    // `start` (local mode's returns before any room answers), then a moment more for the others answering with it
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 2500);
      let first = true;
      dir
        .start((l) => {
          ads = l;
          if (!first) return;
          first = false;
          clearTimeout(timer);
          setTimeout(resolve, 300);
        })
        .catch(() => {});
    });
    dir.close();
    const open = ads.filter((a) => a.players > 0 && a.players < a.max && (a.fixed || a.inGame)).sort((a, b) => b.players - a.players);
    const best = open[0];
    if (best) {
      const fixed = PUBLIC_ROOMS.find((r) => r.code === best.fixed);
      return fixed ? this.joinPublic(fixed) : this.joinRoom(best.code);
    }
    // nobody to join: a public room nobody is in, so the map varies
    const taken = new Set(ads.map((a) => a.fixed));
    const empty = PUBLIC_ROOMS.filter((r) => !taken.has(r.code));
    const pool = empty.length ? empty : PUBLIC_ROOMS;
    return this.joinPublic(pool[Math.floor(Math.random() * pool.length)]);
  }

  /** consume a pending auto-join */
  takeAutoJoin(): PublicRoom | null {
    const code = this.autoJoin;
    this.autoJoin = null;
    return PUBLIC_ROOMS.find((r) => r.code === code) ?? null;
  }

  private attachClient(t: ClientTransport, ch: Channel): RoomClient {
    this.transport = t;
    const c = new RoomClient(ch, false);
    this.client = c;
    c.onLost = () => this.handoff(c);
    c.join(settings.name, dressed(currentLoadout()));
    return c;
  }

  /**
   * The host left mid-match (docs/netcode.md#host-handoff): follow the room's next host, or become it and carry the
   * match on from our own state. False when there is none (the room is closed then).
   */
  private async handoff(c: RoomClient): Promise<boolean> {
    const t = this.transport;
    if (!t || this.client !== c || !c.lastInit || !c.lastSnap) return false;
    try {
      const r = await t.handoff(10000);
      if (this.client !== c) return false; // left meanwhile
      if ("ch" in r) {
        c.rebind(r.ch, false, settings.name, dressed(currentLoadout()));
        return true;
      }
      this.transport = null;
      const init = c.lastInit;
      const rs: RoomSettings = c.room?.settings ?? { name: "Room", mode: init.mode, map: init.map, maxPlayers: 8, public: false, scoreLimit: init.scoreLimit, timeLimit: init.timeLimit };
      const directory = rs.public ? createDirectory() : null;
      void directory?.start(null).catch(() => {});
      const host = new RoomHost(c.room?.code ?? "", rs, r.host, directory);
      this.host = host;
      try {
        c.rebind(await host.resume(c), true, settings.name, dressed(currentLoadout()));
      } catch (e) {
        host.close();
        this.host = null;
        throw e;
      }
      return true;
    } catch {
      return false;
    }
  }

  /** `tutorial`: the tutorial's map and mech (docs/tutorial.md), no waves, no bots, no time limit */
  async startPractice(map: string, bots: number, tutorial = false): Promise<RoomClient> {
    this.leave();
    const rs: RoomSettings = {
      name: tutorial ? "Tutorial" : "Practice",
      mode: "raid",
      map,
      maxPlayers: 1,
      public: false,
      scoreLimit: 0,
      timeLimit: RAID.duration, // not counted down in the tutorial
    };
    const host = new RoomHost("PRACTICE", rs, null, null, tutorial ? 0 : bots, tutorial);
    const ch = await host.open();
    this.host = host;
    this.practice = true;
    this.client = new RoomClient(ch, true);
    this.client.join(settings.name, tutorial ? sanitizeLoadout(GAME.tutorial.loadout) : dressed(currentLoadout()));
    // wait for welcome before starting
    await new Promise((r) => setTimeout(r, 30));
    await host.startMatch();
    return this.client;
  }

  leave() {
    const c = this.client;
    this.client = null;
    if (c && !c.ch.closed) c.leave();
    this.host?.close();
    this.host = null;
    this.transport?.close();
    this.transport = null;
    this.practice = false;
  }
}

export const session = new Session();
