/**
 * Baked maps. Generated at build time by `scripts/bake/` (it runs automatically
 * with `npm run dev` and `npm run build`) into `src/generated/`, which is not checked in.
 * Rules: docs/destruction.md.
 */
import type { BoxDef, SpawnDef } from "./maps";

/** one breakable piece: the unit the gameplay knows (collider, HP, intact or destroyed) */
export interface PieceDef extends BoxDef {
  id: number;
  mat: string;
  /** structure id; collapse is checked within a structure */
  s: number;
  /** supporting terrain id; -1 is the fixed perimeter, undefined means no anchor */
  footing?: number;
  /** touching pieces of the same structure, or (for a ground chunk) the chunks beside it: damage bleeds along these */
  nb: number[];
  /** a ground chunk: its box is only a bounding box (for debris and splash), the real shape is in `MapDef.ground` */
  ground?: 1;
  mesh?: { pos: Float32Array; idx: Uint32Array };
}

/** the ground: one continuous surface (heights on a raster) partitioned into convex shards (see src/sim/ground.ts) */
export interface GroundDef {
  /** raster the heights are sampled on: cell edge (m) and cells per side; the grid covers the arena exactly */
  cell: number;
  n: number;
  x0: number;
  z0: number;
  crater: { depth: number; maxDepth: number; radius: number };
  bedrock: number;
  /** surface height at cell corners, (n + 1)² row-major (z rows) */
  h: Float32Array;
  /** the shards: one convex polygon each (x, z pairs), and the piece id that owns it, or -1 if it can't break (perimeter) */
  polys: Float32Array[];
  ids: Int32Array;
  /** surface, side walls, bedrock */
  colors: [number, number, number];
  /** far ground out to the fog line: coarser, decorative */
  outer: { cell: number; n: number; x0: number; h: Float32Array };
}

export interface MapDef {
  id: string;
  name: string;
  half: number;
  walls: BoxDef[];
  pieces: PieceDef[];
  ground: GroundDef;
  spawns: SpawnDef[];
  sky: number;
  fog: number;
}

// ---------------------------------------------------------------- baked file shapes

export interface BakedPiece {
  x: number;
  y: number;
  z: number;
  hx: number;
  hy: number;
  hz: number;
  ry: number;
  rx: number;
  color: number;
  mat: string;
  s: number;
  footing?: number;
  nb: number[];
  g?: 1;
  mesh?: { pos: number[]; idx: number[] };
}

export interface BakedGround extends Omit<GroundDef, "h" | "polys" | "ids" | "outer"> {
  h: number[];
  polys: number[][];
  ids: number[];
  outer: { cell: number; n: number; x0: number; h: number[] };
}

export interface BakedMap {
  id: string;
  name: string;
  half: number;
  walls: BoxDef[];
  pieces: BakedPiece[];
  ground: BakedGround;
  spawns: SpawnDef[];
  sky: number;
  fog: number;
}

// ---------------------------------------------------------------- loading

const mapFiles = import.meta.glob<BakedMap>("../generated/maps/*.json", { eager: true, import: "default" });
const bakeFiles = import.meta.glob<{ hash: string }>("../generated/bake.json", { eager: true, import: "default" });

/** identifies the bake; peers with different bakes would disagree on piece ids */
export const BAKE_HASH: string = Object.values(bakeFiles)[0]?.hash ?? "none";

const cache = new Map<string, MapDef>();

export function getMap(id: string): MapDef {
  let m = cache.get(id);
  if (m) return m;
  const raw = mapFiles[`../generated/maps/${id}.json`] ?? Object.values(mapFiles)[0];
  if (!raw) throw new Error("No baked maps: run `npm run bake` (or `npm run dev`)");
  const pieces: PieceDef[] = raw.pieces.map((p, id) => ({
    id,
    x: p.x,
    y: p.y,
    z: p.z,
    hx: p.hx,
    hy: p.hy,
    hz: p.hz,
    ry: p.ry,
    rx: p.rx,
    color: p.color,
    mat: p.mat,
    s: p.s,
    footing: p.footing,
    nb: p.nb,
    ground: p.g,
    mesh: p.mesh && { pos: Float32Array.from(p.mesh.pos), idx: Uint32Array.from(p.mesh.idx) },
  }));
  m = {
    id: raw.id,
    name: raw.name,
    half: raw.half,
    walls: raw.walls,
    pieces,
    ground: { ...raw.ground, h: Float32Array.from(raw.ground.h), polys: raw.ground.polys.map((p) => Float32Array.from(p)), ids: Int32Array.from(raw.ground.ids), outer: { ...raw.ground.outer, h: Float32Array.from(raw.ground.outer.h) } },
    spawns: raw.spawns,
    sky: raw.sky,
    fog: raw.fog,
  };
  cache.set(id, m);
  return m;
}
