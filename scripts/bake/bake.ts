/**
 * Build-time bake: map layouts (src/content/maps.ts) + data/destruction.json -> src/generated/.
 * - fractures structure parts into 3D Voronoi cells
 * - support graph: touching pieces of one structure, and which rest on the ground
 * - the ground: one continuous surface from the relief (src/content/relief.ts), flattened near structures and
 *   spawns, partitioned into irregular fracture chunks that are pieces too. Rules: docs/destruction.md#terrain.
 * Deterministic: the same inputs give byte-identical files.
 */
import { Box3, Euler, Quaternion, Vector3 } from "three";
import { layouts, shadeColor, type BoxDef, type MapLayout } from "../../src/content/maps";
import type { BakedGround, BakedPiece } from "../../src/content/world";
import { footprintDist, groundHeight, makeRelief, type FlattenCfg, type Footprint } from "../../src/content/relief";
import { rng } from "../../src/core/rng";
import D from "../../data/destruction.json";
import { fracture } from "./fracture";

const r3 = (v: number) => Math.round(v * 1000) / 1000;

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

type Piece = BakedPiece & { anchor?: boolean };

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

/** a corner of a cell polygon; `l` is the site across the edge that starts here (-1 = the arena edge) */
interface Corner {
  x: number;
  z: number;
  l: number;
}

/** keep the part of a convex polygon on the side nx*x + nz*z <= c; the new edge along the cut belongs to `label` */
function clipPoly(poly: Corner[], nx: number, nz: number, c: number, label: number): Corner[] {
  const out: Corner[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const da = nx * a.x + nz * a.z - c;
    const db = nx * b.x + nz * b.z - c;
    const hit = (): { x: number; z: number } => {
      const t = da / (da - db);
      return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
    };
    if (da <= 0) {
      out.push(a);
      if (db > 0) out.push({ ...hit(), l: label });
    } else if (db <= 0) out.push({ ...hit(), l: a.l });
  }
  return out;
}

/**
 * The ground is one continuous surface (heights on a raster, sampled smoothly) partitioned into SHARDS:
 * the convex Voronoi cells of a jittered set of sites, so every edge runs at its own angle (never a grid,
 * never squares). Each breakable shard is a piece with HP and a bounding box (for splash); its real shape
 * is rebuilt from the polygon at load (src/sim/ground.ts). Only the arena perimeter stays fixed.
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

  // jittered sites, one per ~tile-sized area
  const sn = Math.max(1, Math.round((2 * half) / T.tile));
  const sp = (2 * half) / sn;
  const sites: [number, number][] = [];
  for (let gz = 0; gz < sn; gz++) for (let gx = 0; gx < sn; gx++) sites.push([-half + (gx + 0.5 + (r() - 0.5) * 0.8) * sp, -half + (gz + 0.5 + (r() - 0.5) * 0.8) * sp]);

  // each site's cell: the arena square clipped by the bisector with every nearby site
  const polys: Corner[][] = sites.map(([sx, sz], i) => {
    const gx = i % sn;
    const gz = Math.floor(i / sn);
    let poly: Corner[] = [{ x: -half, z: -half, l: -1 }, { x: half, z: -half, l: -1 }, { x: half, z: half, l: -1 }, { x: -half, z: half, l: -1 }];
    const near: number[] = [];
    for (let dz = -2; dz <= 2; dz++)
      for (let dx = -2; dx <= 2; dx++) {
        const x = gx + dx;
        const z = gz + dz;
        if ((dx || dz) && x >= 0 && z >= 0 && x < sn && z < sn) near.push(z * sn + x);
      }
    near.sort((a, b) => Math.hypot(sites[a][0] - sx, sites[a][1] - sz) - Math.hypot(sites[b][0] - sx, sites[b][1] - sz));
    for (const j of near) {
      const nx = sites[j][0] - sx;
      const nz = sites[j][1] - sz;
      poly = clipPoly(poly, nx, nz, (nx * (sx + sites[j][0]) + nz * (sz + sites[j][1])) / 2, j);
    }
    // Drop only edges that vanish at baked precision. A distance threshold can make
    // opposite faces keep different endpoints and tear apart when excavated.
    const rounded = poly.map(c => ({ x: r3(c.x), z: r3(c.z), l: c.l }));
    return rounded.filter((c, k) => {
      const next = rounded[(k + 1) % rounded.length];
      return c.x !== next.x || c.z !== next.z;
    });
  });

  const edges = new Set<string>();
  for (const poly of polys) {
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k], b = poly[(k + 1) % poly.length];
      if (a.l < 0) continue;
      if (!edges.delete(`${b.x},${b.z}:${a.x},${a.z}`)) edges.add(`${a.x},${a.z}:${b.x},${b.z}`);
    }
  }
  if (edges.size) throw new Error(`${L.id}: unmatched terrain edge ${edges.values().next().value}`);

  // leave a solid footing at the arena boundary
  const id: number[] = sites.map(() => -1);
  polys.forEach((poly, i) => {
    const rad = Math.max(...poly.map((c) => Math.hypot(c.x - sites[i][0], c.z - sites[i][1])));
    if (L.walls.some((b) => footprintDist(b, sites[i][0], sites[i][1]) < rad + 0.5)) return;
    let x0 = Infinity;
    let x1 = -Infinity;
    let z0 = Infinity;
    let z1 = -Infinity;
    let top = -Infinity;
    for (const c of poly) {
      x0 = Math.min(x0, c.x);
      x1 = Math.max(x1, c.x);
      z0 = Math.min(z0, c.z);
      z1 = Math.max(z1, c.z);
      top = Math.max(top, ground(c.x, c.z));
    }
    const box: BoxDef = { x: (x0 + x1) / 2, y: (top + T.bedrock) / 2, z: (z0 + z1) / 2, hx: (x1 - x0) / 2, hy: (top - T.bedrock) / 2, hz: (z1 - z0) / 2, color: shadeColor(L.ground, 0.92 + r() * 0.16) };
    id[i] = pieces.length;
    pieces.push({ ...box, x: r3(box.x), y: r3(box.y), z: r3(box.z), hx: r3(box.hx), hy: r3(box.hy), hz: r3(box.hz), ry: 0, rx: 0, mat: "ground", s: pieces.length, nb: [], g: 1 });
  });
  // The closest Voronoi site owns the ground under this foundation.
  for (const p of pieces) {
    if (!p.anchor) continue;
    let nearest = Infinity;
    for (let i = 0; i < sites.length; i++) {
      const d = (sites[i][0] - p.x) ** 2 + (sites[i][1] - p.z) ** 2;
      if (d >= nearest) continue;
      nearest = d;
      p.footing = id[i];
    }
  }
  // neighbours: shards that share an edge
  polys.forEach((poly, i) => {
    if (id[i] < 0) return;
    for (const c of poly) if (c.l >= 0 && id[c.l] >= 0 && !pieces[id[i]].nb.includes(id[c.l])) pieces[id[i]].nb.push(id[c.l]);
  });

  // the far ground, coarser, out to the fog line (cells line up with the arena edge)
  const oc = half / Math.max(1, Math.round(half / T.outerCell));
  const om = Math.ceil((half + T.margin) / oc);
  const on = 2 * om;
  const oh: number[] = [];
  for (let iz = 0; iz <= on; iz++) for (let ix = 0; ix <= on; ix++) oh.push(r3(ground(-om * oc + ix * oc, -om * oc + iz * oc)));

  if (Math.min(...h, ...oh) < T.bedrock + T.crater.maxDepth) throw new Error(`${L.id}: ground reaches below the bedrock level (terrain.bedrock)`);
  return {
    cell: cs,
    n,
    x0: -half,
    z0: -half,
    crater: T.crater,
    bedrock: T.bedrock,
    h,
    polys: polys.map((poly) => poly.flatMap((c) => [c.x, c.z])),
    ids: id,
    colors: [L.ground, L.dirt, L.rock],
    outer: { cell: oc, n: on, x0: -om * oc, h: oh },
  };
}

function bakeMap(L: MapLayout): { pieces: BakedPiece[]; ground: BakedGround } {
  const relief = makeRelief({ half: L.half, hills: L.hills, ravines: L.ravines });
  const flat: Footprint[] = [...L.walls, ...L.boxes.filter((b) => !b.sit)];
  const cfg = D.terrain as FlattenCfg;
  const surface = (x: number, z: number) => groundHeight(relief, flat, L.spawns, cfg, x, z);
  const pieces = bakeStructures(L, surface);
  const ground = bakeGround(L, pieces, surface);
  return { pieces: pieces.map(({ anchor: _anchor, ...piece }) => piece), ground };
}

// ------------------------------------------------------------------ output

function fnv(s: string): string {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** path (relative to src/generated) -> file content */
export function bake(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const L of layouts()) {
    const { pieces, ground } = bakeMap(L);
    files[`maps/${L.id}.json`] = JSON.stringify({
      id: L.id,
      name: L.name,
      half: L.half,
      walls: L.walls,
      pieces,
      ground,
      spawns: L.spawns,
      sky: L.sky,
      fog: L.fog,
    });
  }
  files["bake.json"] = JSON.stringify({ hash: fnv(Object.keys(files).sort().map((k) => k + files[k]).join("\n")) });
  return files;
}
