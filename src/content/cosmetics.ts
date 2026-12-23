/** Paints, decals and credits. Rules: docs/cosmetics.md. Numbers and the catalogue: data/cosmetics.json. */
import json from "../../data/cosmetics.json";
import { chassis } from "./mechs";

export type Pattern = "solid" | "camo" | "digital" | "tiger" | "stripes" | "bands" | "checker";
export type DecalShape = "star" | "roundel" | "chevrons" | "bolt" | "ace" | "seven" | "target" | "skull";

export interface Paint {
  id: string;
  name: string;
  pattern: Pattern;
  /** 1 to 3 colours, `#rrggbb`: the base first */
  colors: string[];
  /** pattern repeats per design unit (see docs/models.md#scale) */
  scale?: number;
  /** for a whole mech; a hardpoint costs `gunShare` of it */
  price: number;
}

export interface Decal {
  id: string;
  name: string;
  shape: DecalShape;
  color: string;
  price: number;
}

interface Cosmetics {
  /** credits a new pilot has */
  start: number;
  /** credits per point of score, the bonus for the top pilot, and the share of it all practice pays */
  reward: { perScore: number; mvp: number; practice: number };
  gunShare: number;
  paints: Paint[];
  decals: Decal[];
}

const DATA = json as Cosmetics;
export const START_CREDITS = DATA.start;

/** where decals go, the same on every chassis (found on the model: src/render/decals.ts) */
export const DECAL_PLACES = ["chest", "back", "larm", "rarm"] as const;
export type DecalPlace = (typeof DECAL_PLACES)[number];
const PLACE_NAMES: Record<DecalPlace, string> = { chest: "Chest", back: "Back", larm: "Left Arm", rarm: "Right Arm" };

/** what a mech wears: place id -> item id */
export type Skin = Record<string, string>;

export interface Place {
  /** `body`, `gun:<mount id>` or `decal:<place>` */
  id: string;
  name: string;
  kind: "body" | "gun" | "decal";
}

export const gunPlace = (mountId: string) => `gun:${mountId}`;
export const decalPlace = (p: DecalPlace) => `decal:${p}`;

export function placesOf(chassisId: string): Place[] {
  const c = chassis(chassisId);
  // a swap chassis carries its stowed weapons on its back: a decal there would never be seen
  const spots = DECAL_PLACES.filter((p) => p !== "back" || c.ability?.id !== "swap");
  return [
    { id: "body", name: "Mech", kind: "body" },
    ...c.mounts.map((m): Place => ({ id: gunPlace(m.id), name: m.name, kind: "gun" })),
    ...spots.map((p): Place => ({ id: decalPlace(p), name: PLACE_NAMES[p], kind: "decal" })),
  ];
}

const paints = new Map(DATA.paints.map((p) => [p.id, p]));
const decals = new Map(DATA.decals.map((d) => [d.id, d]));
export const paint = (id: string | undefined): Paint | null => paints.get(id ?? "") ?? null;
export const decal = (id: string | undefined): Decal | null => decals.get(id ?? "") ?? null;

export const itemsFor = (p: Place): (Paint | Decal)[] => (p.kind === "decal" ? DATA.decals : DATA.paints);
export const itemAt = (p: Place, id: string | undefined): Paint | Decal | null => (p.kind === "decal" ? decal(id) : paint(id));
export const priceAt = (p: Place, item: Paint | Decal): number => (p.kind === "gun" ? Math.round((item.price * DATA.gunShare) / 5) * 5 : item.price);

/** keep only the places this chassis has and items that exist; undefined when nothing is left */
export function sanitizeSkin(chassisId: string, raw: unknown): Skin | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const out: Skin = {};
  for (const p of placesOf(chassisId)) {
    const id = (raw as Record<string, unknown>)[p.id];
    if (typeof id === "string" && itemAt(p, id)) out[p.id] = id;
  }
  return Object.keys(out).length ? out : undefined;
}

/** credits for a finished match; `mvp`: the pilot topped the score table */
export function matchReward(score: number, mvp: boolean, practice: boolean): number {
  if (score <= 0) return 0;
  const r = DATA.reward;
  return Math.round((score * r.perScore + (mvp ? r.mvp : 0)) * (practice ? r.practice : 1));
}
