import type { GameMode } from "./protocol";

/** Nobody is hosting the room. */
export class NoHostError extends Error {
  constructor() {
    super("Room not found");
  }
}

/** Live status of a listed room, as the lobby browser shows it. */
export interface RoomAdvert {
  t: "ad";
  code: string;
  host: string;
  players: number;
  max: number;
  inGame: boolean;
  name: string;
  mode: GameMode;
  map: string;
  /** id of the fixed public room (content/rooms.ts) this is, if any */
  fixed?: string;
}

export function sanitizeAdvert(d: unknown): RoomAdvert | null {
  if (!d || typeof d !== "object") return null;
  const a = d as Record<string, unknown>;
  if (typeof a.code !== "string") return null;
  return {
    t: "ad",
    code: a.code,
    host: String(a.host ?? "?").slice(0, 16),
    players: Number(a.players) || 0,
    max: Number(a.max) || 8,
    inGame: !!a.inGame,
    name: String(a.name ?? "Room").slice(0, 32),
    mode: a.mode === "tdm" ? "tdm" : a.mode === "ffa" ? "ffa" : "raid",
    map: String(a.map ?? ""),
    ...(typeof a.fixed === "string" ? { fixed: a.fixed } : {}),
  };
}

/*
 * Advert broadcasting for transports without a server-side lobby list (local, Metered). Adverts are
 * only published on change (at most every AD_MIN_GAP), as a heartbeat, and in reply to a lobby
 * browser's query (coalesced). Browsers drop adverts older than AD_TTL.
 */
const AD_MIN_GAP = 3000;
const AD_HEARTBEAT = 60000;
const AD_QUERY_DELAY = 1000;
const AD_TTL = 150000;

export class AdPublisher {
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

export function handleLobbyMsg(data: unknown, ads: Map<string, { ad: RoomAdvert; at: number }>, pub: AdPublisher, onList: ((ads: RoomAdvert[]) => void) | null) {
  if (!data || typeof data !== "object") return;
  const d = data as { t?: string; code?: unknown };
  if (d.t === "query") pub.query();
  if (!onList) return;
  if (d.t === "gone" && typeof d.code === "string") {
    ads.delete(d.code);
    onList(pruneAds(ads));
  } else if (d.t === "ad") {
    const ad = sanitizeAdvert(d);
    if (!ad) return;
    ads.set(ad.code, { ad, at: performance.now() });
    onList(pruneAds(ads));
  }
}

export function pruneAds(ads: Map<string, { ad: RoomAdvert; at: number }>): RoomAdvert[] {
  const now = performance.now();
  for (const [k, v] of ads) if (now - v.at > AD_TTL) ads.delete(k);
  return [...ads.values()].map((v) => v.ad);
}

export function withTimeout<T>(p: Promise<T>, ms: number, msg: string): Promise<T> {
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
