import { MeteredPeer, SignallingClient, type RemotePeer } from "@metered-ca/realtime";
import { Channel, DcChannel } from "./channel";
import { decodeMsg, encodeMsg } from "./codec";

/* ------------------------------------------------------------------ public */

export interface HostTransport {
  /** onConflict: another host already owns this room and wins the tie-break (lower peer id). */
  start(
    code: string,
    onConnect: (peerId: string, ch: Channel) => void,
    onDisconnect: (peerId: string) => void,
    onConflict?: () => void,
  ): Promise<void>;
  close(): void;
}

export interface ConnectOptions {
  /** overall time to get an open link (default 20 s Metered, 6 s local) */
  timeoutMs?: number;
  /** give up with NoHostError if no host answers within this time (used to claim empty public rooms) */
  discoverMs?: number;
}

export interface ClientTransport {
  connect(code: string, opts?: ConnectOptions): Promise<Channel>;
  close(): void;
}

/** Nobody is hosting the room. */
export class NoHostError extends Error {
  constructor() {
    super("Room not found");
  }
}

/** Live status of a fixed public room; name/mode/map come from content/rooms.ts. */
export interface RoomAdvert {
  t: "ad";
  code: string;
  host: string;
  players: number;
  inGame: boolean;
}

export interface Directory {
  start(onList: (ads: RoomAdvert[]) => void): Promise<void>;
  advertise(ad: RoomAdvert | null): void;
  close(): void;
}

const KEY = (import.meta.env.VITE_METERED_KEY as string | undefined)?.trim() ?? "";
const forceLocal = new URLSearchParams(location.search).get("net") === "local";

/** A rejected handshake only surfaces as an opaque "closeCode=1006"; point at the likely cause. */
function keyHint<T>(p: Promise<T>): Promise<T> {
  return p.catch((e: unknown) => {
    if (/^pk_live_\S+$/.test(KEY)) throw e;
    throw new Error("VITE_METERED_KEY must be a publishable key starting with pk_live_ (Metered dashboard → Realtime Messaging → API Keys)");
  });
}

export function netMode(): "metered" | "local" {
  return KEY && !forceLocal ? "metered" : "local";
}

const roomChannel = (code: string) => `robomech/room/${code.toUpperCase()}`;
const LOBBY = "robomech/lobby";

/*
 * Signalling budget (Metered free plan: 100k publish/send calls a month; subscribe and presence are free).
 * Adverts are only published on change (at most every AD_MIN_GAP), as a heartbeat, and in reply to
 * a lobby browser's query (coalesced). Browsers drop adverts older than AD_TTL.
 */
const AD_MIN_GAP = 3000;
const AD_HEARTBEAT = 60000;
const AD_QUERY_DELAY = 1000;
const AD_TTL = 150000;
/** how long after joining an apparently empty room we wait for a host before concluding there is none */
const EMPTY_ROOM_MS = 800;

export function createHostTransport(): HostTransport {
  return netMode() === "metered" ? new MeteredHost() : new LocalHost();
}
export function createClientTransport(): ClientTransport {
  return netMode() === "metered" ? new MeteredClient() : new LocalClient();
}
export function createDirectory(): Directory {
  return netMode() === "metered" ? new MeteredDirectory() : new LocalDirectory();
}

/* ---------------------------------------------------------------- metered */

type Remote = RemotePeer;

function openDataChannels(remote: Remote, link: DcChannel) {
  link.attach(remote.pc.createDataChannel("rel", { ordered: true }));
  link.attach(remote.pc.createDataChannel("unrel", { ordered: false, maxRetransmits: 0 }));
}

function trackPc(remote: Remote, link: DcChannel) {
  link.pc = () => remote.pc as unknown as RTCPeerConnection;
}

class MeteredHost implements HostTransport {
  private peer: MeteredPeer | null = null;
  private links = new Map<string, DcChannel>();

  async start(code: string, onConnect: (id: string, ch: Channel) => void, onDisconnect: (id: string) => void, onConflict?: () => void) {
    const peer = new MeteredPeer({ apiKey: KEY });
    this.peer = peer;
    let conflicted = false;
    peer.on("peer-joined", ({ peer: r }: { peer: Remote }) => {
      const link = new DcChannel();
      trackPc(r, link);
      this.links.set(r.id, link);
      r.on("data-channel", ({ channel }: { channel: RTCDataChannel }) => link.attach(channel));
      if (!r.polite) openDataChannels(r, link);
      r.on("connection-reset", () => {
        if (!r.polite) openDataChannels(r, link);
      });
      void link.ready.then(() => {
        if (this.links.get(r.id) === link) onConnect(r.id, link);
      });
      r.send({ t: "host" }).catch(() => {});
    });
    peer.on("peer-left", ({ peer: r }: { peer: Remote }) => {
      const link = this.links.get(r.id);
      if (!link) return;
      this.links.delete(r.id);
      link.fireClose();
      onDisconnect(r.id);
    });
    peer.on("data", ({ senderPeerId, data }: { senderPeerId: string; data: unknown }) => {
      const t = (data as { t?: string })?.t;
      if (t === "whohost") peer.sendTo(senderPeerId, { t: "host" }).catch(() => {});
      // two pilots claimed the same empty room at once: the lower peer id keeps it
      else if (t === "host" && !conflicted && peer.peerId && senderPeerId < peer.peerId) {
        conflicted = true;
        onConflict?.();
      }
    });
    await keyHint(peer.join(roomChannel(code)));
  }

  close() {
    for (const l of this.links.values()) l.close();
    this.links.clear();
    this.peer?.close("host closed");
    this.peer = null;
  }
}

class MeteredClient implements ClientTransport {
  private peer: MeteredPeer | null = null;
  private timer = 0;

  async connect(code: string, opts: ConnectOptions = {}): Promise<Channel> {
    const peer = new MeteredPeer({ apiKey: KEY });
    this.peer = peer;
    const remotes = new Map<string, Remote>();
    const pendingDcs = new Map<string, RTCDataChannel[]>();
    const link = new DcChannel();
    let hostId: string | null = null;
    let hostSetup = false;

    const setupHost = () => {
      if (hostSetup || !hostId) return;
      const r = remotes.get(hostId);
      if (!r) return;
      hostSetup = true;
      trackPc(r, link);
      for (const dc of pendingDcs.get(r.id) ?? []) link.attach(dc);
      if (!r.polite) openDataChannels(r, link);
      r.on("connection-reset", () => {
        if (!r.polite) openDataChannels(r, link);
      });
    };

    peer.on("peer-joined", ({ peer: r }: { peer: Remote }) => {
      remotes.set(r.id, r);
      r.on("data-channel", ({ channel }: { channel: RTCDataChannel }) => {
        if (r.id === hostId && hostSetup) link.attach(channel);
        else pendingDcs.set(r.id, [...(pendingDcs.get(r.id) ?? []), channel]);
      });
      setupHost();
    });
    peer.on("peer-left", ({ peer: r }: { peer: Remote }) => {
      remotes.delete(r.id);
      if (r.id === hostId) link.fireClose();
    });
    peer.on("data", ({ senderPeerId, data }: { senderPeerId: string; data: unknown }) => {
      if ((data as { t?: string })?.t === "host" && !hostId) {
        hostId = senderPeerId;
        setupHost();
      }
    });
    peer.on("error", () => link.fireClose());

    try {
      await keyHint(peer.join(roomChannel(code)));
      // The host announces itself to every joiner, so asking is only a fallback (each ask is a billed message).
      const noHost = new Promise<never>((_, reject) => {
        const started = performance.now();
        let lastAsk = -Infinity;
        this.timer = window.setInterval(() => {
          if (hostId) return;
          const t = performance.now() - started;
          // the roster arrives right after the subscribe ack: an empty one this long after means nobody is there
          if (opts.discoverMs !== undefined && (t > opts.discoverMs || (remotes.size === 0 && t > EMPTY_ROOM_MS))) reject(new NoHostError());
          else if (t > 1500 && t - lastAsk > 2500) {
            lastAsk = t;
            peer.send({ t: "whohost" }).catch(() => {});
          }
        }, 100);
      });
      await withTimeout(Promise.race([link.ready, noHost]), opts.timeoutMs ?? 20000, "Room not found or host unreachable");
    } catch (e) {
      this.close();
      throw e;
    } finally {
      clearInterval(this.timer);
    }
    return link;
  }

  close() {
    clearInterval(this.timer);
    this.peer?.close("left");
    this.peer = null;
  }
}

class MeteredDirectory implements Directory {
  private client: SignallingClient | null = null;
  private ads = new Map<string, { ad: RoomAdvert; at: number }>();
  private timers: number[] = [];
  private pub = new AdPublisher((m) => this.client?.publish(LOBBY, m).catch(() => {}));

  async start(onList: (ads: RoomAdvert[]) => void) {
    const client = new SignallingClient({ apiKey: KEY });
    this.client = client;
    client.on("message", ({ data }: { data: unknown }) => handleLobbyMsg(data, this.ads, this.pub, onList));
    await keyHint(client.connect());
    await client.subscribe(LOBBY);
    await client.publish(LOBBY, { t: "query" }).catch(() => {});
    this.timers.push(window.setInterval(() => onList(pruneAds(this.ads)), 5000));
    this.pub.flush(); // an advert set while we were still connecting
  }

  advertise(ad: RoomAdvert | null) {
    this.pub.set(ad);
  }

  close() {
    this.pub.dispose();
    this.timers.forEach(clearInterval);
    const c = this.client;
    this.client = null;
    setTimeout(() => c?.close(), 200);
  }
}

/* ------------------------------------------------------------------ local */
// BroadcastChannel based transport: lets you test multiplayer across tabs
// of the same browser without any network service.

interface LocalMsg {
  from: string;
  to?: string;
  k: "hello" | "host" | "msg" | "bye" | "ping";
  rel?: boolean;
  data?: unknown;
}

class LocalLink extends Channel {
  lastSeen = performance.now();
  constructor(
    private bc: BroadcastChannel,
    private me: string,
    private peer: string,
  ) {
    super();
  }
  sendRel(msg: unknown) {
    this.post(msg, true);
  }
  sendUnrel(msg: unknown) {
    this.post(msg, false);
  }
  private post(data: unknown, rel: boolean) {
    if (this.closed) return;
    const m: LocalMsg = { from: this.me, to: this.peer, k: "msg", rel, data: encodeMsg(data) ?? data };
    this.bc.postMessage(m);
  }
  receive(data: unknown, rel: boolean) {
    try {
      this.deliver(data instanceof ArrayBuffer ? decodeMsg(data) : data, rel);
    } catch {
      /* ignore malformed */
    }
  }
  close() {
    if (!this.closed) this.bc.postMessage({ from: this.me, to: this.peer, k: "bye" } satisfies LocalMsg);
    this.fireClose();
  }
}

const unloaders = new Set<() => void>();
window.addEventListener("pagehide", () => unloaders.forEach((f) => f()));

class LocalHost implements HostTransport {
  private bc: BroadcastChannel | null = null;
  private me = crypto.randomUUID();
  private links = new Map<string, LocalLink>();
  private timer = 0;
  private unload = () => this.close();

  async start(code: string, onConnect: (id: string, ch: Channel) => void, onDisconnect: (id: string) => void, onConflict?: () => void) {
    const bc = new BroadcastChannel(roomChannel(code));
    this.bc = bc;
    unloaders.add(this.unload);
    let conflicted = false;
    const drop = (id: string) => {
      const l = this.links.get(id);
      if (!l) return;
      this.links.delete(id);
      l.fireClose();
      onDisconnect(id);
    };
    bc.onmessage = (e: MessageEvent<LocalMsg>) => {
      const m = e.data;
      if (m.to && m.to !== this.me) return;
      const link = this.links.get(m.from);
      if (link) link.lastSeen = performance.now();
      switch (m.k) {
        case "hello":
          bc.postMessage({ from: this.me, to: m.from, k: "host" } satisfies LocalMsg);
          if (!link) {
            const l = new LocalLink(bc, this.me, m.from);
            this.links.set(m.from, l);
            onConnect(m.from, l);
          }
          break;
        case "msg":
          link?.receive(m.data, !!m.rel);
          break;
        case "ping":
          // untargeted pings come from hosts only: another tab hosts this room too
          if (!m.to && !conflicted && m.from < this.me) {
            conflicted = true;
            onConflict?.();
          }
          break;
        case "bye":
          drop(m.from);
          break;
      }
    };
    this.timer = window.setInterval(() => {
      bc.postMessage({ from: this.me, k: "ping" } satisfies LocalMsg);
      const now = performance.now();
      for (const [id, l] of this.links) if (now - l.lastSeen > 6000) drop(id);
    }, 1000);
  }

  close() {
    clearInterval(this.timer);
    unloaders.delete(this.unload);
    if (this.bc) {
      this.bc.postMessage({ from: this.me, k: "bye" } satisfies LocalMsg);
      this.bc.close();
    }
    for (const l of this.links.values()) l.fireClose();
    this.links.clear();
    this.bc = null;
  }
}

class LocalClient implements ClientTransport {
  private bc: BroadcastChannel | null = null;
  private me = crypto.randomUUID();
  private timer = 0;
  private link: LocalLink | null = null;
  private unload = () => this.close();

  connect(code: string, opts: ConnectOptions = {}): Promise<Channel> {
    const bc = new BroadcastChannel(roomChannel(code));
    this.bc = bc;
    unloaders.add(this.unload);
    let hostId: string | null = null;
    const timeoutMs = opts.discoverMs ?? opts.timeoutMs ?? 6000;
    return new Promise<Channel>((resolve, reject) => {
      const started = performance.now();
      bc.onmessage = (e: MessageEvent<LocalMsg>) => {
        const m = e.data;
        if (m.to && m.to !== this.me) return;
        if (m.k === "host" && !hostId) {
          hostId = m.from;
          this.link = new LocalLink(bc, this.me, hostId);
          resolve(this.link);
          return;
        }
        if (!hostId || m.from !== hostId || !this.link) return;
        this.link.lastSeen = performance.now();
        if (m.k === "msg") this.link.receive(m.data, !!m.rel);
        else if (m.k === "bye") this.link.fireClose();
      };
      const hello = () => bc.postMessage({ from: this.me, k: "hello" } satisfies LocalMsg);
      hello();
      this.timer = window.setInterval(() => {
        const now = performance.now();
        if (!hostId) {
          if (now - started > timeoutMs) {
            this.close();
            reject(opts.discoverMs !== undefined ? new NoHostError() : new Error("Room not found (local mode: host must be another tab of this browser)"));
            return;
          }
          hello();
        } else {
          bc.postMessage({ from: this.me, to: hostId, k: "ping" } satisfies LocalMsg);
          if (this.link && now - this.link.lastSeen > 6000) this.link.fireClose();
        }
      }, opts.discoverMs !== undefined ? 250 : 1000);
    });
  }

  close() {
    clearInterval(this.timer);
    unloaders.delete(this.unload);
    this.link?.close();
    this.bc?.close();
    this.bc = null;
  }
}

class LocalDirectory implements Directory {
  private bc: BroadcastChannel | null = null;
  private ads = new Map<string, { ad: RoomAdvert; at: number }>();
  private timers: number[] = [];
  private unload = () => this.close();
  private pub = new AdPublisher((m) => this.bc?.postMessage(m));

  async start(onList: (ads: RoomAdvert[]) => void) {
    const bc = new BroadcastChannel(LOBBY);
    this.bc = bc;
    unloaders.add(this.unload);
    bc.onmessage = (e) => handleLobbyMsg(e.data, this.ads, this.pub, onList);
    bc.postMessage({ t: "query" });
    this.timers.push(window.setInterval(() => onList(pruneAds(this.ads)), 5000));
    this.pub.flush();
  }

  advertise(ad: RoomAdvert | null) {
    this.pub.set(ad);
  }

  close() {
    this.pub.dispose();
    unloaders.delete(this.unload);
    this.timers.forEach(clearInterval);
    this.bc?.close();
    this.bc = null;
  }
}

/* ----------------------------------------------------------------- shared */

/** Publishes a room advert only when it changes (rate limited), as a slow heartbeat, and on query. */
class AdPublisher {
  private ad: RoomAdvert | null = null;
  private lastKey = "";
  private lastAt = -Infinity;
  private pending = 0;
  private heartbeat = 0;

  constructor(private publish: (msg: unknown) => void) {}

  set(ad: RoomAdvert | null) {
    if (!ad) {
      if (this.ad) this.publish({ t: "gone", code: this.ad.code });
      this.ad = null;
      this.lastKey = "";
      clearTimeout(this.pending);
      clearInterval(this.heartbeat);
      this.pending = this.heartbeat = 0;
      return;
    }
    this.ad = ad;
    if (!this.heartbeat) this.heartbeat = window.setInterval(() => this.request(0, true), AD_HEARTBEAT);
    if (JSON.stringify(ad) !== this.lastKey) this.request(0, false);
  }

  /** (re)send the current advert, e.g. one set before the connection was up */
  flush() {
    if (this.ad) this.request(0, true);
  }

  /** a lobby browser just opened: reply once for everyone who asked within AD_QUERY_DELAY */
  query() {
    if (this.ad) this.request(AD_QUERY_DELAY, true);
  }

  private request(minDelay: number, force: boolean) {
    if (this.pending) return; // the pending publish will send the latest state
    const wait = Math.max(minDelay, this.lastAt + AD_MIN_GAP - performance.now());
    this.pending = window.setTimeout(() => {
      this.pending = 0;
      const ad = this.ad;
      if (!ad) return;
      const key = JSON.stringify(ad);
      if (!force && key === this.lastKey) return;
      this.lastKey = key;
      this.lastAt = performance.now();
      this.publish(ad);
    }, wait);
  }

  dispose() {
    this.set(null);
  }
}

function handleLobbyMsg(data: unknown, ads: Map<string, { ad: RoomAdvert; at: number }>, pub: AdPublisher, onList: (ads: RoomAdvert[]) => void) {
  if (!data || typeof data !== "object") return;
  const d = data as { t?: string; code?: unknown; host?: unknown; players?: unknown; inGame?: unknown };
  if (d.t === "query") pub.query();
  else if (d.t === "gone" && typeof d.code === "string") {
    ads.delete(d.code);
    onList(pruneAds(ads));
  } else if (d.t === "ad" && typeof d.code === "string") {
    ads.set(d.code, {
      ad: { t: "ad", code: d.code, host: String(d.host ?? "?").slice(0, 16), players: Number(d.players) || 0, inGame: !!d.inGame },
      at: performance.now(),
    });
    onList(pruneAds(ads));
  }
}

function pruneAds(ads: Map<string, { ad: RoomAdvert; at: number }>): RoomAdvert[] {
  const now = performance.now();
  for (const [k, v] of ads) if (now - v.at > AD_TTL) ads.delete(k);
  return [...ads.values()].map((v) => v.ad);
}

function withTimeout<T>(p: Promise<T>, ms: number, msg: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(msg)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}
