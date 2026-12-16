/*
 * Local transport: BroadcastChannel between tabs of the same browser, for testing multiplayer without
 * any network service (`?net=local`).
 */
import { Channel } from "./channel";
import { decodeMsg, encodeMsg } from "./codec";
import { AdPublisher, handleLobbyMsg, NoHostError, pruneAds, type RoomAdvert } from "./common";
import type { ClientTransport, ConnectOptions, Directory, Handoff, HostTransport } from "./transport";

const roomChannel = (code: string) => `robomech/room/${code.toUpperCase()}`;
const LOBBY = "robomech/lobby";

interface LocalMsg {
  from: string;
  to?: string;
  k: "hello" | "host" | "msg" | "bye" | "ping" | "cand";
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
    const m: LocalMsg = { from: this.me, to: this.peer, k: "msg", rel, data: encodeMsg(data, this) ?? data };
    try {
      this.bc.postMessage(m);
    } catch {
      /* the room channel closed under us (the tab is going away) */
    }
  }
  receive(data: unknown, rel: boolean) {
    try {
      this.deliver(data instanceof ArrayBuffer ? decodeMsg(data, this) : data, rel);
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

export class LocalHost implements HostTransport {
  private bc: BroadcastChannel | null = null;
  private me = crypto.randomUUID();
  private links = new Map<string, LocalLink>();
  private timer = 0;
  private unload = () => this.close();

  constructor(private code: string) {}

  async start(onConnect: (id: string, ch: Channel) => void, onDisconnect: (id: string) => void, onConflict?: () => void) {
    const code = this.code;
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
    return code;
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

export class LocalClient implements ClientTransport {
  private bc: BroadcastChannel | null = null;
  private me = crypto.randomUUID();
  private timer = 0;
  private link: LocalLink | null = null;
  private unload = () => this.close();
  private code = "";

  connect(code: string, opts: ConnectOptions = {}): Promise<Channel> {
    this.code = code;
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

  /**
   * The host is gone. Local mode has no server to elect a new one: every tab still in the room calls out for a second,
   * and the lowest id hosts; the others look for it as when joining.
   */
  async handoff(timeoutMs: number): Promise<Handoff> {
    const bc = this.bc;
    if (!bc) throw new Error("Not in a room");
    clearInterval(this.timer);
    this.link = null;
    const cands = new Set<string>([this.me]);
    bc.onmessage = (e: MessageEvent<LocalMsg>) => {
      if (e.data.k === "cand") cands.add(e.data.from);
    };
    for (let i = 0; i < 4; i++) {
      bc.postMessage({ from: this.me, k: "cand" } satisfies LocalMsg);
      await new Promise((r) => setTimeout(r, 250));
    }
    bc.onmessage = null;
    bc.close();
    this.bc = null;
    unloaders.delete(this.unload);
    if ([...cands].sort()[0] === this.me) return { host: new LocalHost(this.code) };
    return { ch: await this.connect(this.code, { timeoutMs }) };
  }

  close() {
    clearInterval(this.timer);
    unloaders.delete(this.unload);
    this.link?.close();
    this.bc?.close();
    this.bc = null;
  }
}

export class LocalDirectory implements Directory {
  private bc: BroadcastChannel | null = null;
  private ads = new Map<string, { ad: RoomAdvert; at: number }>();
  private timers: number[] = [];
  private unload = () => this.close();
  private pub = new AdPublisher((m) => this.bc?.postMessage(m));

  async start(onList: ((ads: RoomAdvert[]) => void) | null) {
    const bc = new BroadcastChannel(LOBBY);
    this.bc = bc;
    unloaders.add(this.unload);
    bc.onmessage = (e) => handleLobbyMsg(e.data, this.ads, this.pub, onList);
    bc.postMessage({ t: "query" });
    if (onList) this.timers.push(window.setInterval(() => onList(pruneAds(this.ads)), 5000));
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
