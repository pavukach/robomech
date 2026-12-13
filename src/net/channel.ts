/* eslint-disable @typescript-eslint/no-explicit-any */
import { decodeMsg, encodeMsg } from "./codec";

export interface LinkStats {
  /** ms, from the ICE candidate pair; null until the browser has measured it */
  rtt: number | null;
  /** true when traffic goes through a TURN relay instead of directly peer-to-peer */
  relay: boolean;
}

/** Duplex message link between a client and the host. */
export abstract class Channel {
  private handler: ((msg: any, rel: boolean) => void) | null = null;
  private queue: [any, boolean][] = [];
  private closeHandlers: (() => void)[] = [];
  closed = false;

  abstract sendRel(msg: unknown): void;
  abstract sendUnrel(msg: unknown): void;
  abstract close(): void;

  /** Network path info; null for in-process links. */
  async stats(): Promise<LinkStats | null> {
    return null;
  }

  setHandler(h: ((msg: any, rel: boolean) => void) | null): void {
    this.handler = h;
    if (h) {
      const q = this.queue;
      this.queue = [];
      for (const [m, r] of q) h(m, r);
    }
  }

  onClose(cb: () => void): void {
    if (this.closed) cb();
    else this.closeHandlers.push(cb);
  }

  protected deliver(msg: any, rel: boolean): void {
    if (this.closed) return;
    if (this.handler) this.handler(msg, rel);
    else if (this.queue.length < 1000) this.queue.push([msg, rel]);
  }

  /** mark closed and notify listeners (idempotent) */
  fireClose(): void {
    if (this.closed) return;
    this.closed = true;
    const hs = this.closeHandlers;
    this.closeHandlers = [];
    for (const h of hs) h();
  }
}

/** In-memory pair, used by the host's own local player and practice mode. */
class MemChannel extends Channel {
  other!: MemChannel;
  sendRel(msg: unknown): void {
    this.post(msg, true);
  }
  sendUnrel(msg: unknown): void {
    this.post(msg, false);
  }
  private post(msg: unknown, rel: boolean) {
    if (this.closed) return;
    // round-trip through the wire format so the host's own player sees exactly what remote players see
    const bin = encodeMsg(msg);
    const copy = bin ? decodeMsg(bin) : JSON.parse(JSON.stringify(msg));
    queueMicrotask(() => this.other.deliver(copy, rel));
  }
  close(): void {
    this.fireClose();
    queueMicrotask(() => this.other.fireClose());
  }
}

export function memPair(): [Channel, Channel] {
  const a = new MemChannel();
  const b = new MemChannel();
  a.other = b;
  b.other = a;
  return [a, b];
}

/** Channel over two RTCDataChannels: "rel" (reliable, ordered) and "unrel" (unordered, no retransmits). */
export class DcChannel extends Channel {
  private rel: RTCDataChannel | null = null;
  private unrel: RTCDataChannel | null = null;
  private resolveReady!: () => void;
  ready: Promise<void> = new Promise((r) => (this.resolveReady = r));
  /** current peer connection carrying the channels (set by the transport; used for stats) */
  pc: (() => RTCPeerConnection) | null = null;

  attach(dc: RTCDataChannel): void {
    if (dc.label === "rel") this.rel = dc;
    else if (dc.label === "unrel") this.unrel = dc;
    else return;
    const rel = dc.label === "rel";
    dc.binaryType = "arraybuffer";
    dc.onmessage = (e) => {
      try {
        this.deliver(typeof e.data === "string" ? JSON.parse(e.data) : decodeMsg(e.data as ArrayBuffer), rel);
      } catch {
        /* ignore malformed */
      }
    };
    dc.onopen = () => this.checkReady();
    this.checkReady();
  }

  private checkReady() {
    if (this.rel?.readyState === "open" && this.unrel?.readyState === "open") this.resolveReady();
  }

  sendRel(msg: unknown): void {
    if (this.rel?.readyState === "open") send(this.rel, msg);
  }

  sendUnrel(msg: unknown): void {
    const dc = this.unrel;
    if (dc?.readyState !== "open") return;
    if (dc.bufferedAmount > 256 * 1024) return; // congestion: drop
    send(dc, msg);
  }

  async stats(): Promise<LinkStats | null> {
    return this.pc ? pcStats(this.pc()) : null;
  }

  close(): void {
    try {
      this.rel?.close();
      this.unrel?.close();
    } catch {
      /* ignore */
    }
    this.fireClose();
  }
}

/** RTT and relay use of the selected ICE candidate pair */
export async function pcStats(pc: RTCPeerConnection): Promise<LinkStats | null> {
  const rep = await pc.getStats();
  let pair: any = null;
  rep.forEach((s: any) => {
    if (s.type === "transport" && s.selectedCandidatePairId) pair = rep.get(s.selectedCandidatePairId);
  });
  // Firefox has no transport stats; it flags the pair itself
  if (!pair) rep.forEach((s: any) => s.type === "candidate-pair" && (s.selected || (s.nominated && s.state === "succeeded")) && (pair ??= s));
  if (!pair) return null;
  const local: any = rep.get(pair.localCandidateId);
  const remote: any = rep.get(pair.remoteCandidateId);
  return {
    rtt: typeof pair.currentRoundTripTime === "number" ? pair.currentRoundTripTime * 1000 : null,
    relay: local?.candidateType === "relay" || remote?.candidateType === "relay",
  };
}

function send(dc: RTCDataChannel, msg: unknown) {
  const bin = encodeMsg(msg);
  if (bin) dc.send(bin);
  else dc.send(JSON.stringify(msg));
}
