import { randomCode } from "./rng";
import { currentLoadout, settings } from "./settings";
import { RoomHost } from "../net/RoomHost";
import { RoomClient } from "../net/RoomClient";
import { createClientTransport, createDirectory, createHostTransport, netMode, NoHostError, type ClientTransport } from "../net/transport";
import type { RoomSettings } from "../net/protocol";
import { PUBLIC_ROOMS, publicRoomSettings, type PublicRoom } from "../content/rooms";

/** The currently active room connection; survives scene changes between lobby and game. */
class Session {
  host: RoomHost | null = null;
  client: RoomClient | null = null;
  practice = false;
  /** public room code the lobby should (re)join on entry, set after losing a host tie-break */
  autoJoin: string | null = null;
  private transport: ClientTransport | null = null;

  /** Private rooms get a random code; fixed public rooms pass their own. */
  async hostRoom(rs: RoomSettings, code = randomCode()): Promise<RoomClient> {
    this.leave();
    const directory = rs.public ? createDirectory() : null;
    // the status connection and the room join are independent: run them side by side. Status is optional.
    const directoryReady = directory ? directory.start(() => {}).catch(() => {}) : Promise.resolve();
    const host = new RoomHost(code, rs, createHostTransport(), directory);
    let conflict = false;
    const yieldRoom = () => {
      // someone else claimed this public room a moment before us: become their client
      if (this.host !== host || !this.client) return;
      this.autoJoin = code;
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
      this.client.join(settings.name, currentLoadout());
      if (conflict) setTimeout(yieldRoom, 0); // after the caller has wired up close listeners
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
    const t = createClientTransport();
    try {
      const ch = await t.connect(room.code, { discoverMs: netMode() === "metered" ? 2500 : 600 });
      return this.attachClient(t, ch);
    } catch (e) {
      t.close();
      if (!(e instanceof NoHostError)) throw e;
    }
    return this.hostRoom(publicRoomSettings(room), room.code);
  }

  /** consume a pending auto-join */
  takeAutoJoin(): PublicRoom | null {
    const code = this.autoJoin;
    this.autoJoin = null;
    return PUBLIC_ROOMS.find((r) => r.code === code) ?? null;
  }

  private attachClient(t: ClientTransport, ch: import("../net/channel").Channel): RoomClient {
    this.transport = t;
    this.client = new RoomClient(ch, false);
    this.client.join(settings.name, currentLoadout());
    return this.client;
  }

  async startPractice(map: string, bots: number): Promise<RoomClient> {
    this.leave();
    const rs: RoomSettings = {
      name: "Practice",
      mode: "ffa",
      map,
      maxPlayers: 1,
      public: false,
      scoreLimit: 999,
      timeLimit: 3600,
    };
    const host = new RoomHost("PRACTICE", rs, null, null, bots);
    const ch = await host.open();
    this.host = host;
    this.practice = true;
    this.client = new RoomClient(ch, true);
    this.client.join(settings.name, currentLoadout());
    // wait for welcome before starting
    await new Promise((r) => setTimeout(r, 30));
    host.startMatch();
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
