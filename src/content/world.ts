/**
 * Baked maps. Generated at build time by `scripts/bake/` (it runs automatically
 * with `npm run dev` and `npm run build`) into `src/generated/`, which is not checked in.
 * Rules: docs/destruction.md.
 */
import type { BoxDef, SpawnDef } from "./maps";
import { heightAt } from "../sim/ground";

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
  /** a ground cell: its box is only a bounding box (for debris and splash), the real shape is in `MapDef.ground` */
  ground?: 1;
  mesh?: { pos: Float32Array; idx: Uint32Array };
}

/** the ground: a shell of 3D Voronoi cells over bedrock, following the surface (heights on a raster); see src/sim/ground.ts */
export interface GroundDef {
  /** raster the heights are sampled on: cell edge (m) and cells per side; the grid covers the arena exactly */
  cell: number;
  n: number;
  x0: number;
  z0: number;
  /** depth (m) of the shell; bedrock follows the surface this far down */
  shell: number;
  /** surface height at cell corners, (n + 1)² row-major (z rows) */
  h: Float32Array;
  /** cell vertices in terrain-following space: x, z, depth below the surface (<= 0) */
  v: Float32Array;
  /** the cells: faces packed as [label, count, ...vertex], label = the cell across (>= 0), -1 surface, -2 bedrock, -3 arena edge */
  cells: Int32Array[];
  /** piece id of each cell, or -1 if it can't break (perimeter) */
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
  mesh?: { pos: number[]; idx: number[] };
}

export interface BakedGround extends Omit<GroundDef, "h" | "v" | "cells" | "ids" | "outer"> {
  h: number[];
  v: number[];
  cells: number[][];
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
    mesh: p.mesh && { pos: Float32Array.from(p.mesh.pos), idx: Uint32Array.from(p.mesh.idx) },
  }));
  const ground: GroundDef = { ...raw.ground, h: Float32Array.from(raw.ground.h), v: Float32Array.from(raw.ground.v), cells: raw.ground.cells.map((c) => Int32Array.from(c)), ids: Int32Array.from(raw.ground.ids), outer: { ...raw.ground.outer, h: Float32Array.from(raw.ground.outer.h) } };
  groundPieces(ground, pieces);
  m = {
    id: raw.id,
    name: raw.name,
    half: raw.half,
    walls: raw.walls,
    pieces,
    ground,
    spawns: raw.spawns,
    sky: raw.sky,
    fog: raw.fog,
  };
  cache.set(id, m);
  return m;
}

/** Ground cells are pieces too, after the structures, in cell order. The bake leaves them out to keep maps small. */
function groundPieces(g: GroundDef, pieces: PieceDef[]) {
  g.ids.forEach((id, c) => {
    if (id < 0) return;
    if (id !== pieces.length) throw new Error("ground piece ids out of order: re-bake");
    const cell = g.cells[c];
    const nb: number[] = [];
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let k = 0; k < cell.length; k += 2 + cell[k + 1]) {
      const l = cell[k];
      if (l >= 0 && g.ids[l] >= 0 && !nb.includes(g.ids[l])) nb.push(g.ids[l]);
      for (let j = k + 2; j < k + 2 + cell[k + 1]; j++) {
        const x = g.v[cell[j] * 3], z = g.v[cell[j] * 3 + 1];
        const y = heightAt(g, x, z) + g.v[cell[j] * 3 + 2];
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
        z0 = Math.min(z0, z);
        z1 = Math.max(z1, z);
      }
    }
    pieces.push({ id, x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: (z0 + z1) / 2, hx: (x1 - x0) / 2, hy: (y1 - y0) / 2, hz: (z1 - z0) / 2, ry: 0, rx: 0, color: g.colors[0], mat: "ground", s: id, nb, ground: 1 });
  });
}
