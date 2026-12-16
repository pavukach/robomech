/*
 * Metered Realtime transport (signalling by Metered, WebRTC data channels, TURN fallback).
 * NOT IN USE: the game runs on Poki netlib (src/net/netlib.ts). Kept so it can be switched back:
 * route the factories in transport.ts here. Needs VITE_METERED_KEY (see README).
 */
import { MeteredPeer, SignallingClient, type RemotePeer } from "@metered-ca/realtime";
import { DcChannel, type Channel } from "./channel";
import { AdPublisher, handleLobbyMsg, NoHostError, pruneAds, withTimeout, type RoomAdvert } from "./common";
import type { ClientTransport, ConnectOptions, Directory, HostTransport } from "./transport";

const KEY = (import.meta.env.VITE_METERED_KEY as string | undefined)?.trim() ?? "";

/** A rejected handshake only surfaces as an opaque "closeCode=1006"; point at the likely cause. */
function keyHint<T>(p: Promise<T>): Promise<T> {
  return p.catch((e: unknown) => {
    if (/^pk_live_\S+$/.test(KEY)) throw e;
    throw new Error("VITE_METERED_KEY must be a publishable key starting with pk_live_ (Metered dashboard → Realtime Messaging → API Keys)");
  });
}

export const meteredAvailable = () => KEY !== "";

const roomChannel = (code: string) => `robomech/room/${code.toUpperCase()}`;
const LOBBY = "robomech/lobby";
/** how long after joining an apparently empty room we wait for a host before concluding there is none */
const EMPTY_ROOM_MS = 800;


type Remote = RemotePeer;

function openDataChannels(remote: Remote, link: DcChannel) {
  link.attach(remote.pc.createDataChannel("rel", { ordered: true }));
  link.attach(remote.pc.createDataChannel("unrel", { ordered: false, maxRetransmits: 0 }));
}

function trackPc(remote: Remote, link: DcChannel) {
  link.pc = () => remote.pc as unknown as RTCPeerConnection;
}

export class MeteredHost implements HostTransport {
  private peer: MeteredPeer | null = null;
  private links = new Map<string, DcChannel>();

  constructor(private code: string) {}

  async start(onConnect: (id: string, ch: Channel) => void, onDisconnect: (id: string) => void, onConflict?: () => void) {
    const code = this.code;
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
    return code;
  }

  close() {
    for (const l of this.links.values()) l.close();
    this.links.clear();
    this.peer?.close("host closed");
    this.peer = null;
  }
}

export class MeteredClient implements ClientTransport {
  private peer: MeteredPeer | null = null;
  private timer = 0;

  /** not wired in, so no host handoff */
  async handoff(): Promise<never> {
    throw new Error("No handoff");
  }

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

export class MeteredDirectory implements Directory {
  private client: SignallingClient | null = null;
  private ads = new Map<string, { ad: RoomAdvert; at: number }>();
  private timers: number[] = [];
  private pub = new AdPublisher((m) => this.client?.publish(LOBBY, m).catch(() => {}));

  async start(onList: ((ads: RoomAdvert[]) => void) | null) {
    const client = new SignallingClient({ apiKey: KEY });
    this.client = client;
    client.on("message", ({ data }: { data: unknown }) => handleLobbyMsg(data, this.ads, this.pub, onList));
    await keyHint(client.connect());
    await client.subscribe(LOBBY);
    await client.publish(LOBBY, { t: "query" }).catch(() => {});
    if (onList) this.timers.push(window.setInterval(() => onList(pruneAds(this.ads)), 5000));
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
