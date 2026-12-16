/*
 * Transports: how the host and its clients find each other and exchange messages.
 * - netlib (default): Poki netlib lobbies + WebRTC (src/net/netlib.ts)
 * - local (`?net=local`): BroadcastChannel between tabs, no network service (src/net/local.ts)
 * - Metered (src/net/metered.ts) is kept but not wired in.
 */
import type { PublicRoom } from "../content/rooms";
import type { Channel } from "./channel";
import { NoHostError, type RoomAdvert } from "./common";
import { LocalClient, LocalDirectory, LocalHost } from "./local";
import { joinOrCreatePublic, NetlibClient, NetlibDirectory, NetlibHost, prewarm } from "./netlib";

export { NoHostError, type RoomAdvert };

export interface HostTransport {
  /**
   * Start accepting peers; resolves to the room code (netlib picks its own).
   * onConflict: another host already owns this (fixed) room and wins the tie-break (local mode only).
   */
  start(onConnect: (peerId: string, ch: Channel) => void, onDisconnect: (peerId: string) => void, onConflict?: () => void): Promise<string>;
  close(): void;
}

export interface ConnectOptions {
  /** overall time to get an open link */
  timeoutMs?: number;
  /** give up with NoHostError if no host answers within this time (local mode: claim empty public rooms) */
  discoverMs?: number;
}

/** after a host handoff: we host now (on this transport, adopting the room), or here is the link to the new host */
export type Handoff = { host: HostTransport } | { ch: Channel };

export interface ClientTransport {
  connect(code: string, opts?: ConnectOptions): Promise<Channel>;
  /**
   * The host is gone: wait for the room's next host (docs/netcode.md#host-handoff). Rejects when none turns up in time.
   * When we are the one, this transport is spent (without leaving the room) and the returned host transport takes over.
   */
  handoff(timeoutMs: number): Promise<Handoff>;
  close(): void;
}

export interface Directory {
  /** onList: lobby browser callback; null when only advertising */
  start(onList: ((ads: RoomAdvert[]) => void) | null): Promise<void>;
  advertise(ad: RoomAdvert | null): void;
  close(): void;
}

const forceLocal = new URLSearchParams(location.search).get("net") === "local";

export function netMode(): "netlib" | "local" {
  return forceLocal ? "local" : "netlib";
}

/** a new room; `code` is only used by transports that can't pick their own */
export function createHostTransport(opts: { code: string; listed: boolean; maxPlayers: number }): HostTransport {
  return netMode() === "netlib" ? new NetlibHost({ listed: opts.listed, maxPlayers: opts.maxPlayers }) : new LocalHost(opts.code);
}
export function createClientTransport(): ClientTransport {
  return netMode() === "netlib" ? new NetlibClient() : new LocalClient();
}
export function createDirectory(): Directory {
  return netMode() === "netlib" ? new NetlibDirectory() : new LocalDirectory();
}

/**
 * Enter a fixed public room: join its host, or host it if nobody is.
 * Netlib decides atomically on the server; local mode looks for a host first.
 */
export async function openPublic(room: PublicRoom): Promise<{ host: HostTransport; code: string } | { client: ClientTransport; ch: Channel }> {
  if (netMode() === "netlib") {
    const r = await joinOrCreatePublic(room);
    return "host" in r ? { host: r.host, code: "" } : r;
  }
  const client = new LocalClient();
  try {
    return { client, ch: await client.connect(room.code, { discoverMs: 600 }) };
  } catch (e) {
    client.close();
    if (!(e instanceof NoHostError)) throw e;
  }
  return { host: new LocalHost(room.code), code: room.code };
}

/** open the signalling connection ahead of time */
export function warmUp(): void {
  if (netMode() === "netlib") prewarm();
}
