/*
 * Poki netlib transport: lobbies on Poki's signalling server, WebRTC data channels between peers,
 * TURN fallback. Netlib connects every peer in a lobby to every other one; the game only uses the
 * links to the host (the lobby leader when the player joined). Rules: docs/netcode.md.
 */
import { Network, type LobbyListEntry, type Peer } from "@poki/netlib";
import { BAKE_HASH } from "../content/world";
import { PUBLIC_MAX_PLAYERS, type PublicRoom } from "../content/rooms";
import { Channel, pcStats, type LinkStats } from "./channel";
import { decodeMsg, encodeMsg } from "./codec";
import { sanitizeAdvert, withTimeout, type RoomAdvert } from "./common";
import type { ClientTransport, ConnectOptions, Directory, Handoff, HostTransport } from "./transport";

/** any UUID works; every build that should meet in the same lobbies must share it */
const GAME_ID = (import.meta.env.VITE_NETLIB_GAME_ID as string | undefined)?.trim() || "2b32c282-06f1-4c5a-bc18-4ee588539723";
/** lobby list refresh while the browser is open (ms) */
const LIST_EVERY = 3000;
/** minimum gap between lobby status updates (ms) */
const UPDATE_GAP = 1000;

type NetListener = Parameters<Network["on"]>[1];

/* ------------------------------------------------------------ connection */

let netP: Promise<Network> | null = null;

/**
 * The one signalling connection, opened on first use and kept for the session: listing, hosting and
 * joining all reuse it, so joining a room skips the handshake.
 */
export function network(): Promise<Network> {
  if (netP) return netP;
  const net = new Network(GAME_ID);
  // must match on every peer (channels are negotiated by index); snapshots and inputs want unordered
  net.dataChannels = {
    reliable: { ordered: true },
    unreliable: { ordered: false, maxRetransmits: 0 },
    control: { ordered: false },
  };
  const p = withTimeout(
    new Promise<Network>((resolve, reject) => {
      net.once("ready", () => resolve(net));
      net.once("failed", () => reject(new Error("Netlib signalling failed")));
    }),
    10000,
    "Netlib signalling unreachable",
  );
  netP = p;
  if (import.meta.env.DEV) (window as unknown as { __net: Network }).__net = net;
  const reset = () => {
    if (netP === p) netP = null;
  };
  p.catch(() => {
    reset();
    net.close();
  });
  net.on("close", reset);
  return p;
}

/** start connecting early (title screen), so the lobby opens instantly */
export function prewarm(): void {
  network().catch(() => {});
}

/** subscribe to a network event; returns the unsubscribe function */
function on<E extends keyof NetworkEvents>(net: Network, ev: E, fn: NetworkEvents[E]): () => void {
  net.on(ev, fn as NetListener);
  return () => net.off(ev, fn as NetListener);
}
type NetworkEvents = {
  connected: (peer: Peer) => void;
  disconnected: (peer: Peer) => void;
  leader: (leader: string) => void;
  message: (peer: Peer, channel: string, data: unknown) => void;
};

function isOpen(peer: Peer): boolean {
  const chans = (peer as unknown as { channels?: Record<string, RTCDataChannel> }).channels;
  return !!chans && Object.values(chans).length > 0 && Object.values(chans).every((c) => c.readyState === "open");
}

/* -------------------------------------------------------------- the link */

class NetlibLink extends Channel {
  constructor(
    private net: Network,
    readonly peer: Peer,
  ) {
    super();
  }

  sendRel(msg: unknown) {
    this.post("reliable", msg);
  }

  sendUnrel(msg: unknown) {
    const dc = (this.peer as unknown as { channels?: Record<string, RTCDataChannel> }).channels?.unreliable;
    if (dc && dc.bufferedAmount > 256 * 1024) return; // congestion: drop
    this.post("unreliable", msg);
  }

  private post(channel: string, msg: unknown) {
    if (this.closed) return;
    try {
      this.net.send(channel, this.peer.id, encodeMsg(msg, this) ?? JSON.stringify(msg));
    } catch {
      /* channel not open (yet / anymore) */
    }
  }

  receive(data: unknown, rel: boolean) {
    try {
      if (typeof data === "string") this.deliver(JSON.parse(data), rel);
      else if (data instanceof ArrayBuffer) this.deliver(decodeMsg(data, this), rel);
    } catch {
      /* ignore malformed */
    }
  }

  async stats(): Promise<LinkStats | null> {
    return pcStats(this.peer.conn);
  }

  close() {
    this.fireClose();
  }
}

/* ------------------------------------------------------------------ host */

export type NetlibHostMode = { listed: boolean; maxPlayers: number } | { adopt: string };

export class NetlibHost implements HostTransport {
  private links = new Map<string, NetlibLink>();
  private offs: (() => void)[] = [];
  private net: Network | null = null;

  /** `adopt`: we already lead this lobby (joinOrCreate created it) */
  constructor(private mode: NetlibHostMode) {}

  async start(onConnect: (id: string, ch: Channel) => void, onDisconnect: (id: string) => void): Promise<string> {
    const net = await network();
    this.net = net;
    const add = (peer: Peer) => {
      if (this.links.has(peer.id)) return;
      const link = new NetlibLink(net, peer);
      this.links.set(peer.id, link);
      onConnect(peer.id, link);
    };
    this.offs.push(
      on(net, "connected", add),
      on(net, "disconnected", (peer) => {
        const link = this.links.get(peer.id);
        if (!link) return;
        this.links.delete(peer.id);
        link.fireClose();
        onDisconnect(peer.id);
      }),
      on(net, "message", (peer, channel, data) => this.links.get(peer.id)?.receive(data, channel === "reliable")),
    );
    let code: string;
    if ("adopt" in this.mode) code = this.mode.adopt;
    else {
      code = await net.create({
        public: this.mode.listed,
        maxPlayers: this.mode.maxPlayers,
        codeFormat: "short",
        canUpdateBy: "leader",
        customData: { v: BAKE_HASH },
      });
      if (!code) throw new Error("Room failed");
    }
    // peers that finished connecting before we listened
    for (const p of net.peers.values()) if (isOpen(p)) add(p);
    return code;
  }

  close() {
    this.offs.forEach((f) => f());
    this.offs = [];
    for (const l of this.links.values()) l.fireClose();
    this.links.clear();
    void this.net?.leave().catch(() => {});
    this.net = null;
  }
}

/* ---------------------------------------------------------------- client */

export class NetlibClient implements ClientTransport {
  private offs: (() => void)[] = [];
  private net: Network | null = null;
  private link: NetlibLink | null = null;
  /** the lobby leader as we last heard: the host */
  private leader: string | null = null;
  /** waiting for a leader change or a peer to connect */
  private waiters: (() => void)[] = [];

  async connect(code: string, opts: ConnectOptions = {}): Promise<Channel> {
    const net = await network();
    let info: LobbyListEntry | undefined;
    try {
      info = await net.join(code.trim());
    } catch (e) {
      throw new Error(lobbyError(e));
    }
    if (!info) throw new Error("Room not found");
    return this.attach(net, info.leader, opts.timeoutMs);
  }

  /** we are in a lobby: open the link to its leader (the host) */
  attach(net: Network, leader: string | undefined, timeoutMs = 15000): Promise<Channel> {
    this.net = net;
    if (!leader || leader === net.id) return Promise.reject(new Error("Room has no host"));
    this.leader = leader;
    const poke = () => this.waiters.splice(0).forEach((f) => f());
    this.offs.push(
      on(net, "connected", poke),
      on(net, "disconnected", (peer) => {
        if (this.link && peer.id === this.link.peer.id) this.link.fireClose();
        poke();
      }),
      // the host left and netlib elected someone else: our link is done, a handoff may follow
      on(net, "leader", (l) => {
        this.leader = l;
        if (this.link && this.link.peer.id !== l) this.link.fireClose();
        poke();
      }),
      on(net, "message", (peer, channel, data) => {
        const link = this.link;
        if (link && !link.closed && peer.id === link.peer.id) link.receive(data, channel === "reliable");
      }),
    );
    return withTimeout(this.linkToLeader(), timeoutMs, "Host unreachable").catch((e) => {
      this.close();
      throw e;
    });
  }

  /** once the leader's peer connection is open, it is our link */
  private linkToLeader(): Promise<Channel> {
    return new Promise((resolve) => {
      const check = () => {
        const net = this.net;
        if (!net) return;
        const p = this.leader ? net.peers.get(this.leader) : undefined;
        if (p && isOpen(p)) resolve((this.link = new NetlibLink(net, p)));
        else this.waiters.push(check);
      };
      check();
    });
  }

  async handoff(timeoutMs: number): Promise<Handoff> {
    const net = this.net;
    if (!net) throw new Error("Not in a room");
    const old = this.link?.peer.id;
    this.link = null;
    // a new leader: netlib elects one when the old one leaves the lobby
    await withTimeout(
      new Promise<void>((resolve) => {
        const check = () => {
          const cur = net.currentLeader;
          if (cur && cur !== this.leader) this.leader = cur;
          if (this.leader && this.leader !== old) resolve();
          else this.waiters.push(check);
        };
        check();
      }),
      timeoutMs,
      "No new host",
    );
    if (this.leader === net.id) {
      const code = net.currentLobby;
      if (!code) throw new Error("Room gone");
      // we host it now: stop listening as a client, but stay in the lobby
      this.offs.forEach((f) => f());
      this.offs = [];
      this.net = null;
      return { host: new NetlibHost({ adopt: code }) };
    }
    return { ch: await withTimeout(this.linkToLeader(), timeoutMs, "New host unreachable") };
  }

  close() {
    this.offs.forEach((f) => f());
    this.offs = [];
    this.waiters = [];
    this.link?.fireClose();
    this.link = null;
    void this.net?.leave().catch(() => {});
    this.net = null;
  }
}

function lobbyError(e: unknown): string {
  const m = String((e as { message?: string })?.message ?? e).toLowerCase();
  if (m.includes("full")) return "Room full";
  if (m.includes("not found") || m.includes("unknown") || m.includes("lobby")) return "Room not found";
  return String((e as { message?: string })?.message ?? e);
}

/** Fixed public room: join the live lobby for it, or create it and become its host, atomically. */
export async function joinOrCreatePublic(room: PublicRoom): Promise<{ host: NetlibHost } | { client: NetlibClient; ch: Channel }> {
  const net = await network();
  let info: LobbyListEntry | undefined;
  try {
    info = await net.joinOrCreate({
      filter: { fixed: room.code, v: BAKE_HASH },
      maxPlayers: PUBLIC_MAX_PLAYERS,
      codeFormat: "short",
      canUpdateBy: "leader",
      customData: { v: BAKE_HASH, fixed: room.code, name: room.name, mode: room.mode, map: room.map },
    });
  } catch (e) {
    throw new Error(lobbyError(e));
  }
  if (!info) throw new Error("Room failed");
  if (info.leader === net.id) return { host: new NetlibHost({ adopt: info.code }) };
  const client = new NetlibClient();
  const ch = await client.attach(net, info.leader);
  return { client, ch };
}

/* ------------------------------------------------------------- directory */

/** Lobby list from the signalling server; the host keeps its lobby's status in the lobby's custom data. */
export class NetlibDirectory implements Directory {
  private timer = 0;
  private closed = false;
  private lastKey = "";
  private lastAt = -Infinity;
  private pending = 0;
  private ad: RoomAdvert | null = null;

  async start(onList: ((ads: RoomAdvert[]) => void) | null) {
    const net = await network();
    if (!onList || this.closed) return;
    const poll = async () => {
      try {
        const list = await net.list({ v: BAKE_HASH }, undefined, 50);
        if (this.closed) return;
        onList(list.map((e) => sanitizeAdvert({ ...e.customData, code: e.code, players: e.playerCount, max: e.maxPlayers })).filter((a): a is RoomAdvert => !!a));
      } catch {
        /* keep the last list */
      }
    };
    await poll();
    if (!this.closed) this.timer = window.setInterval(poll, LIST_EVERY);
  }

  /** host side: publish the room's status (player count comes from netlib itself) */
  advertise(ad: RoomAdvert | null) {
    this.ad = ad;
    if (!ad || this.pending) return;
    this.pending = window.setTimeout(() => void this.push(), Math.max(0, this.lastAt + UPDATE_GAP - performance.now()));
  }

  private async push() {
    this.pending = 0;
    const ad = this.ad;
    if (!ad || this.closed) return;
    const data = { v: BAKE_HASH, name: ad.name, mode: ad.mode, map: ad.map, host: ad.host, inGame: ad.inGame, ...(ad.fixed ? { fixed: ad.fixed } : {}) };
    const key = JSON.stringify(data);
    if (key === this.lastKey) return;
    const net = await network();
    if (!net.currentLobby || net.currentLeader !== net.id) return;
    this.lastKey = key;
    this.lastAt = performance.now();
    await net.setLobbySettings({ customData: data }).catch(() => {});
  }

  close() {
    this.closed = true;
    clearInterval(this.timer);
    clearTimeout(this.pending);
  }
}
