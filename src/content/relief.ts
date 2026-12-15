/**
 * Ground relief of a map: rolling hills plus ravines cut through them. Shared by the bake (which turns it
 * into terrain tiles) and the map layouts (which use it to place trees and rocks on sensible ground).
 * Deterministic. Rules: docs/destruction.md#terrain.
 */

/** a ravine follows a polyline; the cut is `half` wide on each side and `depth` deep at the centre */
export interface Ravine {
  pts: [number, number][];
  half: number;
  depth: number;
}

/** an open field: within `r` of the centre the hills keep only fraction `k` of their height, fading back over `r / 2` */
export interface Plain {
  x: number;
  z: number;
  r: number;
  k: number;
}

export interface ReliefDef {
  /** playable half-extent; ground outside the walls rises higher */
  half: number;
  /** hill height (m), feature size (m), noise seed */
  hills: { height: number; scale: number; seed: number };
  ravines: Ravine[];
  plains?: Plain[];
  /** raised rocky crests: same shape as a ravine, `depth` is the crest height */
  ridges?: Ravine[];
}

export function valueNoise(seed: number) {
  const hash = (ix: number, iz: number) => {
    let h = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 2246822519)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const s = (t: number) => t * t * (3 - 2 * t);
  return (x: number, z: number) => {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    const u = s(x - ix);
    const v = s(z - iz);
    const a = hash(ix, iz);
    const b = hash(ix + 1, iz);
    const c = hash(ix, iz + 1);
    const d = hash(ix + 1, iz + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}

/** anything with a footprint on the ground: a wall, a structure box, a ground piece */
export interface Footprint {
  x: number;
  z: number;
  hx: number;
  hz: number;
  ry?: number;
}

/** distance (m) from a point to a footprint's edge, 0 if inside */
export function footprintDist(b: Footprint, x: number, z: number): number {
  const ry = b.ry ?? 0;
  const dx = x - b.x;
  const dz = z - b.z;
  const lx = dx * Math.cos(ry) - dz * Math.sin(ry);
  const lz = dx * Math.sin(ry) + dz * Math.cos(ry);
  const ex = Math.max(0, Math.abs(lx) - b.hx);
  const ez = Math.max(0, Math.abs(lz) - b.hz);
  return Math.hypot(ex, ez);
}

export interface FlattenCfg {
  flatMargin: number;
  blend: number;
  spawnFlat: number;
}

/** 0 on flat ground (around structures and spawns), 1 where hills rise fully */
export function flatness(flat: Footprint[], spawns: { x: number; z: number }[], cfg: FlattenCfg, x: number, z: number): number {
  let d = Infinity;
  for (const b of flat) d = Math.min(d, footprintDist(b, x, z) - cfg.flatMargin);
  for (const s of spawns) d = Math.min(d, Math.hypot(x - s.x, z - s.z) - cfg.spawnFlat);
  const t = Math.max(0, Math.min(1, d / cfg.blend));
  return t * t * (3 - 2 * t);
}

/** the ground's actual surface height: hills flattened near structures and spawns, minus the ravine cut */
export function groundHeight(r: Relief, flat: Footprint[], spawns: { x: number; z: number }[], cfg: FlattenCfg, x: number, z: number): number {
  return r.hills(x, z) * flatness(flat, spawns, cfg, x, z) - r.carve(x, z);
}

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

export interface Relief {
  /** hill height at a point, before flattening around structures */
  hills(x: number, z: number): number;
  /** how deep the ravines cut at a point (>= 0) */
  carve(x: number, z: number): number;
  /** ground height before flattening: hills - carve */
  height(x: number, z: number): number;
  /** steepest rise per metre around a point, before flattening */
  slope(x: number, z: number): number;
  /** point on ravine `i` at fraction `t` of its length, and its direction (unit, xz) */
  along(i: number, t: number): { x: number; z: number; dx: number; dz: number };
}

export function makeRelief(d: ReliefDef): Relief {
  const noise = valueNoise(d.hills.seed);
  const fbm = (x: number, z: number) => {
    let f = 0;
    let amp = 0.6;
    let freq = 1 / d.hills.scale;
    for (let o = 0; o < 3; o++) {
      f += noise(x * freq, z * freq) * amp;
      amp *= 0.45;
      freq *= 2.1;
    }
    return f / 0.9915; // 0.6 + 0.27 + 0.1215
  };
  /** highest smoothstep profile of a set of polylines at a point */
  const profile = (lines: Ravine[], x: number, z: number) => {
    let c = 0;
    for (const r of lines) {
      let m = Infinity;
      for (let i = 0; i + 1 < r.pts.length; i++) m = Math.min(m, segDist(x, z, r.pts[i][0], r.pts[i][1], r.pts[i + 1][0], r.pts[i + 1][1]));
      const t = Math.max(0, 1 - m / r.half);
      c = Math.max(c, r.depth * t * t * (3 - 2 * t));
    }
    return c;
  };
  const plain = (x: number, z: number) => {
    let k = 1;
    for (const p of d.plains ?? []) {
      const t = Math.max(0, Math.min(1, (Math.hypot(x - p.x, z - p.z) - p.r) / (p.r / 2)));
      k = Math.min(k, p.k + (1 - p.k) * t * t * (3 - 2 * t));
    }
    return k;
  };
  const hills = (x: number, z: number) => {
    const f = Math.max(0, Math.min(1, (fbm(x, z) - 0.3) / 0.42));
    const outside = Math.max(Math.abs(x), Math.abs(z)) > d.half + 2 ? 1.6 : 1;
    const ridge = d.ridges?.length ? profile(d.ridges, x, z) * (0.65 + 0.35 * noise(x / 45 + 17, z / 45 + 31)) : 0;
    return d.hills.height * outside * f * f * (3 - 2 * f) * plain(x, z) + ridge;
  };
  const carve = (x: number, z: number) => profile(d.ravines, x, z);
  const height = (x: number, z: number) => hills(x, z) - carve(x, z);
  return {
    hills,
    carve,
    height,
    slope(x, z) {
      const e = 6;
      const h = height(x, z);
      return Math.max(Math.abs(height(x + e, z) - h), Math.abs(height(x - e, z) - h), Math.abs(height(x, z + e) - h), Math.abs(height(x, z - e) - h)) / e;
    },
    along(i, t) {
      const p = d.ravines[i].pts;
      const lens = p.slice(1).map((q, k) => Math.hypot(q[0] - p[k][0], q[1] - p[k][1]));
      let at = t * lens.reduce((a, b) => a + b, 0);
      let k = 0;
      while (k < lens.length - 1 && at > lens[k]) at -= lens[k++];
      const u = Math.min(1, at / lens[k]);
      const dx = (p[k + 1][0] - p[k][0]) / lens[k];
      const dz = (p[k + 1][1] - p[k][1]) / lens[k];
      return { x: p[k][0] + (p[k + 1][0] - p[k][0]) * u, z: p[k][1] + (p[k + 1][1] - p[k][1]) * u, dx, dz };
    },
  };
}
