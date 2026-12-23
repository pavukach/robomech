/**
 * Build-time bake: map layouts (src/content/maps.ts) + data/destruction.json -> src/generated/.
 * - fractures structure parts into 3D Voronoi cells
 * - support graph: touching pieces of one structure, and which rest on the ground
 * - the ground: a shell of 3D Voronoi cells following the relief (src/content/relief.ts), flattened near
 *   structures and spawns; the cells are pieces too. Rules: docs/destruction.md#terrain.
 * Deterministic: the same inputs give byte-identical files.
 */
import { Box3, Euler, Quaternion, Vector3 } from "three";
import { layouts, type BoxDef, type MapLayout } from "../../src/content/maps";
import { gzipSync } from "node:zlib";
import type { BakedGround, BakedPiece, GroundDef } from "../../src/content/world";
import { decodeMap, encodeMap, type BakedMap } from "../../src/content/mapfile";
import { cellY, heightAt } from "../../src/sim/ground";
import { footprintDist, groundHeight, makeRelief, type FlattenCfg, type Footprint } from "../../src/content/relief";
import { rng } from "../../src/core/rng";
import D from "../../data/destruction.json";
import { fracture } from "./fracture";
import { EDGE, shellCells, type V } from "./voronoi";

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r2 = (v: number) => Math.round(v * 100) / 100;

// ------------------------------------------------------------------ shared box helpers

function rotation(b: BoxDef): Quaternion {
  return new Quaternion().setFromEuler(new Euler(b.rx ?? 0, b.ry ?? 0, 0, "YXZ"));
}

// Convex contact test: face normals and cross products of edge directions.
function touching(a: Vector3[][], b: Vector3[][]): boolean {
  const av = a.flat(), bv = b.flat();
  function separated(axis: Vector3) {
    if (axis.lengthSq() < 1e-12) return false;
    axis.normalize();
    let amin = Infinity, amax = -Infinity, bmin = Infinity, bmax = -Infinity;
    for (const v of av) {
      const d = axis.dot(v);
      amin = Math.min(amin, d);
      amax = Math.max(amax, d);
    }
    for (const v of bv) {
      const d = axis.dot(v);
      bmin = Math.min(bmin, d);
      bmax = Math.max(bmax, d);
    }
    return amax + 0.005 < bmin || bmax + 0.005 < amin;
  }
  const edges = (f: Vector3[]) => f.map((v, i) => v.clone().sub(f[(i + 1) % f.length]));
  for (const face of [...a, ...b]) {
    const [u, v] = edges(face);
    if (separated(u.cross(v))) return false;
  }
  const be = b.flatMap(edges);
  const axis = new Vector3();
  for (const u of a.flatMap(edges)) for (const v of be) if (separated(axis.crossVectors(u, v))) return false;
  return true;
}

function minY(b: BoxDef): number {
  const q = rotation(b);
  let m = Infinity;
  for (const sx of [-1, 1])
    for (const sy of [-1, 1])
      for (const sz of [-1, 1]) m = Math.min(m, b.y + new Vector3(sx * b.hx, sy * b.hy, sz * b.hz).applyQuaternion(q).y);
  return m;
}

/** `g`: a ground cell, kept for ids and footings but rebuilt by the game instead of written out */
type Piece = BakedPiece & { anchor?: boolean; g?: 1 };

// ------------------------------------------------------------------ structures

function bakeStructures(L: MapLayout, ground: (x: number, z: number) => number): Piece[] {
  // props that sit on the hills: lift each structure to the lowest ground under its footprint
  const lift = new Map<number, number>();
  for (const b of L.boxes) {
    if (!b.sit || minY(b) > 0.1) continue; // only the boxes that touch the ground decide how far up a prop sits
    const q = rotation(b);
    let low = Infinity;
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const c = new Vector3(sx * b.hx, 0, sz * b.hz).applyQuaternion(q);
        low = Math.min(low, ground(b.x + c.x, b.z + c.z));
      }
    lift.set(b.s, Math.min(lift.get(b.s) ?? Infinity, low));
  }
  const pieces: Piece[] = [];
  const faces: Vector3[][][] = [];
  const bounds: Box3[] = [];
  const parts: BoxDef[] = [];
  const corners: Set<string>[] = [];
  const seeds = rng(L.hills.seed);
  for (const b of L.boxes) {
    const up = lift.get(b.s) ?? 0;
    const q = rotation(b);
    const origin = new Vector3(b.x, b.y + up, b.z);
    const spacing = (D.materials as Record<string, { pieceMax?: number }>)[b.mat]?.pieceMax ?? D.pieceMax;
    const shape = b.mat === "rock" || b.mat === "wood" ? b.mat : "wall";
    for (const cell of fracture([2*b.hx, 2*b.hy, 2*b.hz], spacing, Math.floor(seeds() * 2 ** 31), shape)) {
      const poly = cell.map(f => f.map(v => new Vector3(...v).applyQuaternion(q).add(origin)));
      const box = new Box3().setFromPoints(poly.flat());
      const c = box.getCenter(new Vector3());
      const h = box.getSize(new Vector3()).multiplyScalar(0.5);
      const pos: number[] = [], idx: number[] = [];
      const vertices = new Map<string, number>();
      for (const f of poly) {
        const ids = f.map(v => {
          const xyz = v.toArray().map(r3);
          const key = xyz.join();
          if (!vertices.has(key)) {
            vertices.set(key, pos.length / 3);
            pos.push(...xyz);
          }
          return vertices.get(key)!;
        });
        for (let j = 2; j < ids.length; j++) idx.push(ids[0], ids[j-1], ids[j]);
      }
      if (vertices.size < 4 || Math.min(h.x, h.y, h.z) < 0.002) continue;
      parts.push(b);
      corners.push(new Set(vertices.keys()));
      faces.push(poly);
      bounds.push(box.expandByScalar(0.003));
      pieces.push({ x: r3(c.x), y: r3(c.y), z: r3(c.z), hx: r3(h.x), hy: r3(h.y), hz: r3(h.z),
        ry: 0, rx: 0, color: b.color, mat: b.mat, s: b.s, anchor: box.min.y <= up + 0.1, nb: [], mesh: { pos, idx } });
    }
  }
  // support graph within each structure
  const byS = new Map<number, number[]>();
  pieces.forEach((p, i) => byS.set(p.s, [...(byS.get(p.s) ?? []), i]));
  for (const ids of byS.values()) {
    for (let a = 0; a < ids.length; a++)
      for (let b = a + 1; b < ids.length; b++) {
        const i = ids[a], j = ids[b];
        if (!bounds[i].intersectsBox(bounds[j])) continue;
        if (parts[i] === parts[j]) {
          // Cells in one Voronoi cut share a face, an edge or a point. Only faces carry loads.
          let shared = 0;
          for (const key of corners[i]) if (corners[j].has(key)) shared++;
          if (shared < 3) continue;
        } else if (!touching(faces[i], faces[j])) continue;
        pieces[ids[a]].nb.push(ids[b]);
        pieces[ids[b]].nb.push(ids[a]);
      }
  }
  return pieces;
}

// ------------------------------------------------------------------ ground

/**
 * The ground is a SHELL of 3D Voronoi cells (`terrain.layers` deep, `terrain.shell` thick) over bedrock, cut in
 * terrain-following space (x, z, depth below the surface), so the cells follow the hills and no cell is a box or a
 * grid tile. Each breakable cell is a piece with HP and a bounding box (for splash); its real shape is rebuilt
 * from the shared vertices at load (src/sim/ground.ts). Only the cells at the arena perimeter stay fixed.
 * Rules: docs/destruction.md#terrain.
 */
function bakeGround(L: MapLayout, pieces: Piece[], ground: (x: number, z: number) => number): BakedGround {
  const T = D.terrain;
  const half = L.half;
  const n = Math.round((2 * half) / T.cell);
  const cs = (2 * half) / n;
  const r = rng(L.hills.seed * 9871 + 3);
  const h: number[] = [];
  for (let iz = 0; iz <= n; iz++) for (let ix = 0; ix <= n; ix++) h.push(r3(ground(-half + ix * cs, -half + iz * cs)));
  const surface = (x: number, z: number) => heightAt({ cell: cs, n, x0: -half, z0: -half, h } as unknown as GroundDef, x, z);

  // the bedrock floor: flat, `shell` below the base level, lowered if the deepest ravine would leave less than `minShell`
  let low = Infinity;
  for (const y of h) low = Math.min(low, y);
  const floor = r3(Math.min(-T.shell, low - T.minShell));
  const depthY = (x: number, z: number, d: number) => cellY({ cell: cs, n, x0: -half, z0: -half, h, shell: T.shell, floor } as unknown as GroundDef, x, z, d);

  // jittered sites: a column per ~tile-sized area, as many layers as its ground is deep (cells about `shell / layers`
  // tall everywhere). Sites live in the shell's own space, depth 0..-shell, which the game stretches down to the floor.
  const sn = Math.max(1, Math.round((2 * half) / T.tile));
  const sp = (2 * half) / sn;
  const cellH = T.shell / T.layers;
  const sites: V[] = [];
  const colStart: number[] = [];
  for (let gz = 0; gz < sn; gz++)
    for (let gx = 0; gx < sn; gx++) {
      colStart.push(sites.length);
      const cx = -half + (gx + 0.5) * sp;
      const cz = -half + (gz + 0.5) * sp;
      const layers = Math.max(1, Math.round((surface(cx, cz) - floor) / cellH));
      const ly = T.shell / layers;
      for (let gy = 0; gy < layers; gy++)
        // rounded to the map file's grid: it stores them to compute the vertices from
        sites.push([r2(-half + (gx + 0.5 + (r() - 0.5) * 0.8) * sp), r2(-T.shell + (gy + 0.5 + (r() - 0.5) * 0.8) * ly), r2(-half + (gz + 0.5 + (r() - 0.5) * 0.8) * sp)]);
    }
  colStart.push(sites.length);
  const cells = shellCells(sites, sn, colStart, half, T.shell);

  // shared vertices (rounded, so neighbouring cells agree), faces as [label, count, ...vertex]
  const verts: number[] = [];
  const vid = new Map<string, number>();
  const packed: number[][] = cells.map((cell) => {
    const out: number[] = [];
    for (const f of cell) {
      const ids: number[] = [];
      for (const p of f.v) {
        const key = `${r2(p[0])},${r2(p[1])},${r2(p[2])}`;
        let k = vid.get(key);
        if (k === undefined) {
          vid.set(key, (k = verts.length / 3));
          verts.push(r2(p[0]), r2(p[2]), r2(p[1]));
        }
        if (ids[ids.length - 1] !== k && ids[0] !== k) ids.push(k);
      }
      // start every ring at its lowest vertex: the two sides of a face then differ only in direction (mapfile.ts)
      const low = ids.indexOf(Math.min(...ids));
      if (ids.length >= 3) out.push(f.l, ids.length, ...ids.slice(low), ...ids.slice(0, low));
    }
    return out;
  });

  // leave a solid footing at the arena boundary; every other cell is a breakable piece
  const id: number[] = sites.map(() => -1);
  cells.forEach((cell, i) => {
    if (!cell.length) return;
    const [sx, , sz] = sites[i];
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y0 = Infinity, y1 = -Infinity, rad = 0;
    for (const f of cell)
      for (const [x, d, z] of f.v) {
        const y = depthY(x, z, d);
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        z0 = Math.min(z0, z);
        z1 = Math.max(z1, z);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
        rad = Math.max(rad, Math.hypot(x - sx, z - sz));
      }
    if (L.walls.some((b) => footprintDist(b, sx, sz) < rad + 0.5)) return;
    if (cell.some((f) => f.l === EDGE)) return;
    id[i] = pieces.length;
    // not written out: the game rebuilds ground pieces from the cells (src/content/world.ts)
    pieces.push({ x: (x0 + x1) / 2, y: 0, z: (z0 + z1) / 2, hx: 0, hy: 0, hz: 0, ry: 0, rx: 0, color: L.ground, mat: "ground", s: pieces.length, nb: [], g: 1 });
  });
  // The cell under a foundation's centre, at the surface, holds it up.
  for (const p of pieces) {
    if (!p.anchor) continue;
    let nearest = Infinity;
    for (let i = 0; i < sites.length; i++) {
      const d = (sites[i][0] - p.x) ** 2 + sites[i][1] ** 2 + (sites[i][2] - p.z) ** 2;
      if (d >= nearest) continue;
      nearest = d;
      p.footing = id[i];
    }
  }

  // the far ground, coarser, out to the fog line (cells line up with the arena edge)
  const oc = half / Math.max(1, Math.round(half / T.outerCell));
  const om = Math.ceil((half + T.margin) / oc);
  const on = 2 * om;
  const oh: number[] = [];
  for (let iz = 0; iz <= on; iz++) for (let ix = 0; ix <= on; ix++) oh.push(r3(ground(-om * oc + ix * oc, -om * oc + iz * oc)));

  return {
    cell: cs,
    n,
    x0: -half,
    z0: -half,
    shell: T.shell,
    floor,
    h,
    v: verts,
    sites: sites.flat(),
    cells: packed,
    ids: id,
    colors: [L.ground, L.dirt, L.rock],
    outer: { cell: oc, n: on, x0: -om * oc, h: oh },
  };
}

function bakeMap(L: MapLayout): { pieces: BakedPiece[]; ground: BakedGround } {
  const relief = makeRelief(L);
  const flat: Footprint[] = [...L.walls, ...L.boxes.filter((b) => !b.sit)];
  const cfg = D.terrain as FlattenCfg;
  const surface = (x: number, z: number) => groundHeight(relief, flat, L.spawns, cfg, x, z);
  const pieces = bakeStructures(L, surface);
  const ground = bakeGround(L, pieces, surface);
  return { pieces: pieces.filter((p) => !p.g).map(({ anchor: _anchor, ...piece }) => piece), ground };
}

// ------------------------------------------------------------------ output

/** the file must read back to exactly what the game used to build from the numbers: same floats, same cells */
function verify(m: BakedMap, bin: Uint8Array) {
  const d = decodeMap(bin.slice().buffer);
  const same = (what: string, a: ArrayLike<number>, b: ArrayLike<number>) => {
    if (a.length !== b.length) throw new Error(`mapfile ${m.id}: ${what} length ${a.length} != ${b.length}`);
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) throw new Error(`mapfile ${m.id}: ${what}[${i}] ${a[i]} != ${b[i]}`);
  };
  const g = m.ground;
  same("h", d.ground.h, Float32Array.from(g.h));
  same("outer.h", d.ground.outer.h, Float32Array.from(g.outer.h));
  same("v", d.ground.v, Float32Array.from(g.v));
  same("ids", d.ground.ids, g.ids);
  if (d.ground.cells.length !== g.cells.length) throw new Error(`mapfile ${m.id}: cell count`);
  g.cells.forEach((c, i) => same(`cells[${i}]`, d.ground.cells[i], c));
  m.pieces.forEach((p, i) => {
    const q = d.pieces[i];
    if (JSON.stringify({ ...p, mesh: undefined }) !== JSON.stringify({ ...q, mesh: undefined })) throw new Error(`mapfile ${m.id}: piece ${i}`);
    if (p.mesh) {
      same(`piece ${i} pos`, q.mesh!.pos, Float32Array.from(p.mesh.pos));
      same(`piece ${i} idx`, q.mesh!.idx, p.mesh.idx);
    }
  });
}

/** FNV-1a over every file's name and bytes */
function fnvBytes(files: (readonly [string, string | Uint8Array])[]): string {
  let h = 2166136261 >>> 0;
  const enc = new TextEncoder();
  for (const [name, content] of files)
    for (const bytes of [enc.encode(name + "\n"), typeof content === "string" ? enc.encode(content) : content])
      for (let i = 0; i < bytes.length; i++) {
        h ^= bytes[i];
        h = Math.imul(h, 16777619);
      }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** path (relative to src/generated) -> file content */
export function bake(): Record<string, string | Uint8Array> {
  const files: Record<string, string | Uint8Array> = {};
  for (const L of layouts()) {
    const { pieces, ground } = bakeMap(L);
    const map: BakedMap = { id: L.id, name: L.name, half: L.half, walls: L.walls, pieces, ground, spawns: L.spawns, sky: L.sky, fog: L.fog };
    const bin = encodeMap(map);
    verify(map, bin);
    // gzip level and header are fixed (no file name, mtime 0), so the bytes stay deterministic
    files[`maps/${L.id}.rmap`] = gzipSync(bin, { level: 9 });
  }
  files["bake.json"] = JSON.stringify({ hash: fnvBytes(Object.keys(files).sort().map((k) => [k, files[k]] as const)) });
  return files;
}
