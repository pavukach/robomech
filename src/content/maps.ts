/**
 * Map layouts: what stands where. This is the input of the bake (`scripts/bake/`), which splits every
 * breakable box into pieces, builds the support graph and the terrain. The game reads the baked
 * result through `src/content/world.ts`, never these layouts directly. Scale: docs/game-design.md.
 */
import { rng } from "../core/rng";
import { makeRelief, valueNoise, type Plain, type Ravine, type Relief } from "./relief";

export interface BoxDef {
  x: number;
  y: number;
  z: number;
  hx: number;
  hy: number;
  hz: number;
  /** rotation (Euler order YXZ: yaw then pitch) */
  ry?: number;
  rx?: number;
  color: number;
}

/** a breakable box; boxes sharing `s` form one structure (they hold each other up) */
export interface StructBox extends BoxDef {
  mat: string;
  s: number;
  /** prop that rests on the hills: the bake lifts it onto the ground under its footprint instead of flattening the ground around it */
  sit?: boolean;
}

export interface SpawnDef {
  x: number;
  z: number;
  team: 0 | 1;
}

export interface MapLayout {
  id: string;
  name: string;
  half: number; // playable half-extent
  /** unbreakable arena walls */
  walls: BoxDef[];
  boxes: StructBox[];
  spawns: SpawnDef[];
  sky: number;
  fog: number;
  /** terrain colours: surface, exposed sides, bedrock */
  ground: number;
  dirt: number;
  rock: number;
  /** hill height (m), feature size (m), noise seed */
  hills: { height: number; scale: number; seed: number };
  ravines: Ravine[];
  plains?: Plain[];
  ridges?: Ravine[];
}

export interface MapInfo {
  id: string;
  name: string;
  desc: string;
}

export const MAPS: MapInfo[] = [
  { id: "highlands", name: "Highlands", desc: "Pinewood, rolling hills and open meadows, a ravine with three bridges." },
  { id: "badlands", name: "Badlands", desc: "A mesa maze, open salt pans and a canyon with three bridges." },
  { id: "tundra", name: "Tundra", desc: "Frozen open plain, rocky ridges and a ruined station." },
];

const CELL = 6; // building block size

export const shadeColor = (c: number, k: number): number => {
  const r = Math.min(255, ((c >> 16) & 255) * k);
  const g = Math.min(255, ((c >> 8) & 255) * k);
  const b = Math.min(255, (c & 255) * k);
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b);
};

class Builder {
  walls: BoxDef[] = [];
  boxes: StructBox[] = [];
  spawns: SpawnDef[] = [];
  /** circles (x, z, radius) already used by something big */
  taken: [number, number, number][] = [];
  private s = -1;
  private mat = "concrete";
  private sit = false;

  /** start a new structure; following boxes belong to it. `sit`: a prop that rests on the hills */
  structure(mat: string, sit = false) {
    this.s++;
    this.mat = mat;
    this.sit = sit;
    return this;
  }

  box(x: number, y: number, z: number, hx: number, hy: number, hz: number, color: number, ry = 0, rx = 0) {
    this.boxes.push({ x, y, z, hx, hy, hz, color, ry, rx, mat: this.mat, s: this.s, ...(this.sit ? { sit: true } : {}) });
  }

  /** box resting on the ground */
  block(x: number, z: number, hx: number, h: number, hz: number, color: number, ry = 0) {
    this.box(x, h / 2, z, hx, h / 2, hz, color, ry);
  }

  /** ramp rising along local +Z from ground (at z0) to height h over length len */
  ramp(x: number, z: number, width: number, len: number, h: number, ry: number, color: number, thick = 0.8) {
    const slope = Math.hypot(len, h);
    const ang = Math.atan2(h, len);
    const cx = x + Math.sin(ry) * (len / 2);
    const cz = z + Math.cos(ry) * (len / 2);
    this.box(cx, h / 2 - thick, cz, width / 2, thick, slope / 2, color, ry, -ang);
  }

  /** Roofless depots: deep gate reveals, clerestory openings and a partly collapsed upper gallery. */
  building(cx: number, cz: number, w: number, d: number, levels: number, color: number, seed: number) {
    this.structure("concrete");
    const x = w * CELL / 2;
    const z = d * CELL / 2;
    const h = Math.max(22, levels * CELL);
    this.taken.push([cx, cz, Math.max(x, z) + 8]);
    const steel = shadeColor(color, 0.48);
    const trim = shadeColor(color, 0.78);
    const ruined = seed % 2 ? 1 : -1;
    for (const side of [-1, 1]) {
      const end = cz + side * (z - 1);
      const flank = cx + side * (x - 1);
      const top = side === ruined ? h - 4 : h;
      for (const sign of [-1, 1]) {
        this.block(cx + sign * (x + 6) / 2, end, (x - 6) / 2, h, 1, color);
        this.block(cx + sign * 6.6, end + side * 1.4, 0.6, 18, 0.55, steel);
      }
      this.box(cx, 19, end, 6, 1, 1, trim);
      this.box(cx, 18.5, end + side * 1.5, 7.2, 0.5, 0.6, 0xb55530);
      this.box(cx, h + 0.5, end, x + 0.5, 0.5, 1.35, steel);
      // Continuous sill and ribs around open windows. One corner has lost the roof and lintel.
      this.block(flank, cz, 1, 7, z - 2, trim);
      const bays = d - 1;
      const pitch = (2 * z - 6) / bays;
      for (let i = 0; i <= bays; i++) {
        const high = side === ruined && i === bays ? 10 : top;
        this.box(flank, (high + 7) / 2, cz - z + 3 + i * pitch, 1.25, (high - 7) / 2, 1, color);
      }
      const gap = side === ruined ? pitch : 0;
      this.box(flank, top - 1.5, cz - gap / 2, 1, 1.5, z - 2 - gap / 2, color);
      this.box(flank - side * 1.5, top + 0.5, cz - gap / 2, 3, 0.5, z - 2 - gap / 2, steel);
    }
  }

  /**
   * Bridge across a ravine at `p` (a point on its centre line and the line's direction). The deck spans
   * the cut, rests on an abutment at each end and on piers that reach the ravine floor; ramps lead up.
   */
  bridge(r: Ravine, p: { x: number; z: number; dx: number; dz: number }, color: number) {
    const DECK = 7; // deck top above the banks
    const W = 12; // half width
    const L = r.half + 14; // half length of deck
    const ry = Math.atan2(-p.dz, p.dx); // local +Z across the ravine
    const sin = Math.sin(ry);
    const cos = Math.cos(ry);
    const at = (lx: number, lz: number): [number, number] => [p.x + lx * cos + lz * sin, p.z - lx * sin + lz * cos];
    this.structure("concrete");
    this.taken.push([p.x, p.z, L + 40]);
    const put = (lx: number, lz: number, y: number, hx: number, hy: number, hz: number, c = color) => {
      const [x, z] = at(lx, lz);
      this.box(x, y, z, hx, hy, hz, c, ry);
    };
    put(0, 0, DECK - 1.5, W, 1.5, L); // deck
    put(-(W - 1), 0, DECK + 2, 1, 2, L, shadeColor(color, 0.8)); // parapets
    put(W - 1, 0, DECK + 2, 1, 2, L, shadeColor(color, 0.8));
    for (const s of [-1, 1]) put(0, s * (r.half + 9), (DECK - 0.5) / 2, W, (DECK - 0.5) / 2, 5, shadeColor(color, 0.9)); // abutments
    const top = DECK - 3;
    const bottom = -(r.depth + 3);
    for (const lz of [-0.55 * r.half, 0, 0.55 * r.half])
      for (const lx of [-7, 7]) put(lx, lz, (top + bottom) / 2, 3.5, (top - bottom) / 2, 3.5, shadeColor(color, 0.75)); // piers
    for (const s of [-1, 1]) {
      const [x, z] = at(0, s * (L + 28));
      this.ramp(x, z, 2 * W, 28, DECK, s < 0 ? ry : ry + Math.PI, shadeColor(color, 1.1));
    }
  }

  arenaWalls(half: number, h: number, color: number) {
    const wall = (x: number, z: number, hx: number, hz: number) => this.walls.push({ x, y: h / 2, z, hx, hy: h / 2, hz, color });
    wall(0, -half - 1, half + 2, 1);
    wall(0, half + 1, half + 2, 1);
    wall(-half - 1, 0, 1, half + 2);
    wall(half + 1, 0, 1, half + 2);
  }

  /** is a circle clear of everything big placed so far */
  free(x: number, z: number, rad: number) {
    return this.taken.every(([tx, tz, tr]) => Math.hypot(tx - x, tz - z) > tr + rad);
  }

  // ---- nature (material "wood" and "rock"; all rest on the hills)

  /** conifer: a trunk under three rotated, narrowing tiers */
  pine(x: number, z: number, h: number, green: number, seed: number) {
    this.structure("wood", true);
    const r = rng(seed);
    const th = h * 0.45;
    this.box(x, (th - 3) / 2, z, 1.6, (th + 3) / 2, 1.6, 0x5a4130, r() * 3);
    const base = th - 4;
    const tiers = [7.5, 5.5, 3.2];
    tiers.forEach((hw, i) => this.box(x, base + i * 7 + 5, z, hw * (0.9 + r() * 0.2), 5, hw * (0.9 + r() * 0.2), shadeColor(green, 1 - i * 0.07 + r() * 0.08), i * 0.78 + r()));
  }

  /** broadleaf: thick trunk, a wide crown and a small cap */
  oak(x: number, z: number, h: number, green: number, seed: number) {
    this.structure("wood", true);
    const r = rng(seed);
    const th = h * 0.5;
    this.box(x, (th - 3) / 2, z, 2.2, (th + 3) / 2, 2.2, 0x6a4a32, r() * 3);
    this.box(x, th + 3, z, 9 + r() * 2, 5, 9 + r() * 2, shadeColor(green, 0.95 + r() * 0.1), r() * 3);
    this.box(x + (r() - 0.5) * 3, th + 9, z + (r() - 0.5) * 3, 5.5, 3.5, 5.5, shadeColor(green, 1.05 + r() * 0.1), r() * 3);
  }

  /** dead tree: bare trunk with a leaning limb */
  snag(x: number, z: number, h: number, seed: number) {
    this.structure("wood", true);
    const r = rng(seed);
    this.box(x, (h - 3) / 2, z, 1.4, (h + 3) / 2, 1.4, 0x6a5038, r() * 3);
    const a = r() * Math.PI * 2;
    this.box(x + Math.sin(a) * 4, h * 0.7, z + Math.cos(a) * 4, 0.8, 4.5, 0.8, 0x5c4630, a, 0.9);
  }

  /** boulder: a few tilted blocks sunk into the ground */
  boulder(x: number, z: number, size: number, color: number, seed: number) {
    this.structure("rock", true);
    const r = rng(seed);
    this.box(x, size * 0.35, z, size * (0.8 + r() * 0.3), size * 0.55, size * (0.7 + r() * 0.3), shadeColor(color, 0.9 + r() * 0.2), r() * 3, (r() - 0.5) * 0.4);
    this.box(x + (r() - 0.5) * size * 0.8, size * 0.5, z + (r() - 0.5) * size * 0.8, size * 0.5, size * 0.5, size * 0.55, shadeColor(color, 0.9 + r() * 0.2), r() * 3, (r() - 0.5) * 0.5);
  }

  /** layered rock formation on its own flat ground: three narrowing, rotated slabs */
  mesa(x: number, z: number, w: number, h: number, color: number, seed: number) {
    this.structure("rock");
    const r = rng(seed);
    this.taken.push([x, z, w * 1.3 + 20]);
    this.block(x, z, w, h * 0.5, w * 0.8, shadeColor(color, 0.9), r() * 3);
    this.block(x + (r() - 0.5) * w * 0.3, z + (r() - 0.5) * w * 0.3, w * 0.65, h * 0.8, w * 0.6, color, r() * 3);
    this.block(x + (r() - 0.5) * w * 0.4, z + (r() - 0.5) * w * 0.4, w * 0.33, h, w * 0.3, shadeColor(color, 1.12), r() * 3);
  }

  /**
   * Trees on any ground that is gentle and outside the ravines, where the forest noise is high enough.
   * `pick` chooses the tree for a spot.
   */
  forest(R: Relief, half: number, o: { seed: number; thr: number; spacing: number; avoid: number; bias?: (x: number, z: number) => number; tree: (x: number, z: number, r: () => number) => void }) {
    const r = rng(o.seed);
    const big = valueNoise(o.seed + 1);
    const small = valueNoise(o.seed + 2);
    for (let gz = -half + 20; gz < half - 20; gz += o.spacing)
      for (let gx = -half + 20; gx < half - 20; gx += o.spacing) {
        const x = gx + (r() - 0.5) * o.spacing * 0.8;
        const z = gz + (r() - 0.5) * o.spacing * 0.8;
        const dens = big(x / 90, z / 90) * 0.75 + small(x / 28, z / 28) * 0.25 + (o.bias?.(x, z) ?? 0);
        if (dens < o.thr || R.carve(x, z) > 0.3 || R.slope(x, z) > 0.55) continue;
        if (this.spawns.some((s) => Math.hypot(s.x - x, s.z - z) < o.avoid)) continue;
        if (!this.free(x, z, 10)) continue;
        o.tree(x, z, r);
      }
  }

  /** boulders scattered over free, gentle ground */
  scatter(R: Relief, half: number, seed: number, count: number, size: [number, number], color: number, where: (x: number, z: number) => boolean = () => true) {
    const r = rng(seed);
    for (let n = 0, placed = 0; n < count * 20 && placed < count; n++) {
      const x = (r() * 2 - 1) * (half - 25);
      const z = (r() * 2 - 1) * (half - 25);
      const s = size[0] + r() * (size[1] - size[0]);
      if (!where(x, z) || R.carve(x, z) > 0.3 || R.slope(x, z) > 0.6 || !this.free(x, z, s + 6)) continue;
      if (this.spawns.some((sp) => Math.hypot(sp.x - x, sp.z - z) < 40)) continue;
      this.boulder(x, z, s, color, seed + n);
      this.taken.push([x, z, s + 4]);
      placed++;
    }
  }

  // ---- cover

  /** shipping container (material "crate"), `stack` high; `sit` rests it on the hills */
  container(x: number, z: number, ry: number, color: number, stack = 1, sit = false) {
    this.structure("crate", sit);
    for (let i = 0; i < stack; i++) this.box(x, 3.5 + i * 7, z, 3.5, 3.5, 9, shadeColor(color, 1 - i * 0.1), ry + i * 0.15);
  }

  /** a ruined wall stub on the hills: two sections, the second broken lower */
  stub(x: number, z: number, len: number, h: number, ry: number, color: number) {
    this.structure("concrete", true);
    const ax = Math.cos(ry);
    const az = -Math.sin(ry);
    this.box(x - ax * len / 4, h / 2, z - az * len / 4, len / 4, h / 2, 1.2, color, ry);
    this.box(x + ax * len / 4, h * 0.3, z + az * len / 4, len / 4, h * 0.3, 1.2, shadeColor(color, 0.9), ry);
    this.taken.push([x, z, len / 2 + 4]);
  }

  /** sparse field cover: wall stubs and lone containers on free, gentle ground within `where` */
  cover(R: Relief, half: number, seed: number, count: number, color: number, crate: number, where: (x: number, z: number) => boolean) {
    const r = rng(seed);
    for (let n = 0, placed = 0; n < count * 30 && placed < count; n++) {
      const x = (r() * 2 - 1) * (half - 30);
      const z = (r() * 2 - 1) * (half - 30);
      const ry = r() * Math.PI;
      if (!where(x, z) || R.carve(x, z) > 0.3 || R.slope(x, z) > 0.35 || !this.free(x, z, 20)) continue;
      if (this.spawns.some((sp) => Math.hypot(sp.x - x, sp.z - z) < 50)) continue;
      if (r() < 0.65) this.stub(x, z, 16 + r() * 10, 9 + r() * 5, ry, color);
      else {
        this.container(x, z, ry, crate, 1, true);
        this.taken.push([x, z, 12]);
      }
      placed++;
    }
  }

  /** a depot with containers stacked around it */
  outpost(cx: number, cz: number, w: number, d: number, levels: number, color: number, seed: number) {
    this.building(cx, cz, w, d, levels, color, seed);
    const r = rng(seed * 7919 + 1);
    const rad = (Math.max(w, d) * CELL) / 2 + 24;
    const crates = [0x9a5232, 0x4a6a8a, 0x5f7a4a, 0xb08a3a];
    for (let i = 0; i < 4; i++) {
      const a = (i + 0.25 + r() * 0.5) * (Math.PI / 2);
      this.container(cx + Math.sin(a) * rad, cz + Math.cos(a) * rad, a + (r() < 0.5 ? 0 : Math.PI / 2) + (r() - 0.5) * 0.3, crates[(i + seed) % 4], r() < 0.45 ? 2 : 1);
    }
    this.taken.push([cx, cz, rad + 14]);
  }

  /** radio mast: a tall pier with a tilted dish on top */
  mast(x: number, z: number, h: number, color: number) {
    this.structure("concrete");
    this.block(x, z, 2.5, h, 2.5, color);
    this.box(x, h + 0.5, z, 9, 0.6, 7, shadeColor(color, 1.15), 0.7, 0.5);
    this.taken.push([x, z, 14]);
  }

  /** boulders along the crest of each ridge */
  outcrops(R: Relief, ridges: Ravine[], seed: number, step: number, color: number) {
    const r = rng(seed);
    for (const g of ridges)
      for (let k = 0; k + 1 < g.pts.length; k++) {
        const [ax, az] = g.pts[k];
        const [bx, bz] = g.pts[k + 1];
        const len = Math.hypot(bx - ax, bz - az);
        for (let s = r() * step; s < len; s += step * (0.7 + r() * 0.6)) {
          const x = ax + ((bx - ax) * s) / len + (r() - 0.5) * g.half * 0.6;
          const z = az + ((bz - az) * s) / len + (r() - 0.5) * g.half * 0.6;
          const size = 6 + r() * 6;
          if (R.slope(x, z) > 0.9 || !this.free(x, z, size)) continue;
          this.boulder(x, z, size, color, seed + Math.floor(s) + k * 1000);
          this.taken.push([x, z, size + 2]);
        }
      }
  }
}

function pick(b: Builder) {
  return { walls: b.walls, boxes: b.boxes, spawns: b.spawns };
}

const ss = (a: number, b: number, v: number) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** `n` spawns of one team, evenly spaced from `a` to `c` */
function spawnLine(b: Builder, team: 0 | 1, a: [number, number], c: [number, number], n: number) {
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const x = a[0] + (c[0] - a[0]) * t;
    const z = a[1] + (c[1] - a[1]) * t;
    b.spawns.push({ x, z, team });
    b.taken.push([x, z, 14]);
  }
}

/**
 * Highlands. West: pinewood with an outpost each side of the ravine (close range). Centre: rolling hills,
 * oak groves and two tall depots (mid range). East: two open meadows with sparse cover (long range).
 */
function highlands(): MapLayout {
  const half = 400;
  const hills = { height: 34, scale: 210, seed: 71 };
  const ravines: Ravine[] = [{ pts: [[-350, -35], [-230, 15], [-110, -30], [0, 15], [120, -25], [240, 20], [350, -15]], half: 40, depth: 16 }];
  const plains: Plain[] = [{ x: 270, z: 215, r: 110, k: 0.12 }, { x: 270, z: -215, r: 110, k: 0.12 }];
  const R = makeRelief({ half, hills, ravines, plains });
  const b = new Builder();
  b.arenaWalls(half, 40, 0x59606a);
  spawnLine(b, 0, [-280, -375], [280, -375], 8);
  spawnLine(b, 1, [-280, 375], [280, 375], 8);

  for (const t of [0.17, 0.5, 0.83]) b.bridge(ravines[0], R.along(0, t), 0x8d9096);
  b.outpost(-265, -170, 5, 4, 3, 0xb9b2a0, 11);
  b.outpost(-265, 175, 4, 5, 3, 0xb9b2a0, 12);
  b.building(70, 165, 4, 4, 5, 0xa8a496, 13);
  b.building(-70, -160, 4, 4, 5, 0xa8a496, 14);

  const meadow = (x: number) => x > 150;
  b.cover(R, half, 600, 14, 0x8d9096, 0x9a5232, meadow);
  b.scatter(R, half, 300, 45, [5, 10], 0x7c8084);
  b.forest(R, half, {
    seed: 500,
    thr: 0.62,
    spacing: 24,
    avoid: 45,
    bias: (x) => 0.15 * ss(-110, -190, x) - 0.6 * ss(100, 160, x),
    tree: (x, z, r) => {
      const n = Math.floor(r() * 1e6);
      if (r() < (x < -120 ? 0.9 : 0.4)) b.pine(x, z, 24 + r() * 16, [0x2f5a34, 0x37653a, 0x2a5236][n % 3], n);
      else b.oak(x, z, 20 + r() * 8, [0x4f7a3c, 0x5a8442, 0x6b8a3a][n % 3], n);
      b.taken.push([x, z, 4]);
    },
  });

  return {
    id: "highlands",
    name: "Highlands",
    half,
    ...pick(b),
    sky: 0xa9c4dd,
    fog: 0xb4cadf,
    ground: 0x5b7a3f,
    dirt: 0x6b5640,
    rock: 0x6f7478,
    hills,
    ravines,
    plains,
  };
}

/**
 * Badlands. North: a maze of mesas (close range). Middle: desert with a depot each side of the canyon
 * (mid range). South: two flat salt pans with dead trees and a few wall stubs (long range).
 */
function badlands(): MapLayout {
  const half = 400;
  const hills = { height: 40, scale: 240, seed: 913 };
  const ravines: Ravine[] = [{ pts: [[-15, -345], [35, -220], [-25, -90], [25, 40], [-30, 170], [15, 345]], half: 45, depth: 22 }];
  const plains: Plain[] = [{ x: -200, z: -250, r: 120, k: 0.08 }, { x: 200, z: -250, r: 120, k: 0.08 }];
  const R = makeRelief({ half, hills, ravines, plains });
  const b = new Builder();
  b.arenaWalls(half, 40, 0x7a5a44);
  spawnLine(b, 0, [-375, -280], [-375, 280], 8);
  spawnLine(b, 1, [375, -280], [375, 280], 8);

  for (const t of [0.2, 0.5, 0.8]) b.bridge(ravines[0], R.along(0, t), 0x9a8a78);
  b.outpost(-200, 30, 6, 5, 3, 0xc8b08a, 21);
  b.outpost(200, -30, 6, 5, 3, 0xc8b08a, 22);
  b.building(110, 120, 3, 3, 6, 0xb8a078, 23);
  b.building(-110, -120, 3, 3, 6, 0xb8a078, 24);

  // mesas: tall layered rock on flat pads, crowded in the north, a few lone ones in the middle
  const r = rng(77);
  const mesaColors = [0xb5704a, 0x9c5b3b, 0xc98458];
  const mesas = (count: number, z0: number, z1: number) => {
    for (let n = 0, placed = 0; n < 400 && placed < count; n++) {
      const x = (r() * 2 - 1) * (half - 60);
      const z = z0 + r() * (z1 - z0);
      const w = 14 + r() * 10;
      if (R.carve(x, z) > 0 || R.carve(x + w * 2, z) > 0 || R.carve(x - w * 2, z) > 0 || !b.free(x, z, w * 1.3 + 20)) continue;
      if (b.spawns.some((s) => Math.hypot(s.x - x, s.z - z) < 70)) continue;
      b.mesa(x, z, w, 26 + r() * 22, mesaColors[placed % 3], 900 + n);
      placed++;
    }
  };
  mesas(11, 120, half - 40);
  mesas(3, -100, 100);

  const pan = (_x: number, z: number) => z < -130;
  b.cover(R, half, 700, 12, 0x9a8a78, 0x9a5232, pan);
  b.scatter(R, half, 400, 45, [5, 11], 0x9a6a4c);
  b.forest(R, half, {
    seed: 800,
    thr: 0.6,
    spacing: 24,
    avoid: 45,
    bias: (_x, z) => -0.08 * ss(-100, -160, z),
    tree: (x, z, r) => {
      b.snag(x, z, 14 + r() * 12, Math.floor(r() * 1e6));
      b.taken.push([x, z, 4]);
    },
  });

  return {
    id: "badlands",
    name: "Badlands",
    half,
    ...pick(b),
    sky: 0xe0b98b,
    fog: 0xd8b088,
    ground: 0xc9a26b,
    dirt: 0x9a6a42,
    rock: 0x8a5a3c,
    hills,
    ravines,
    plains,
  };
}

/**
 * Tundra: a frozen, mostly open plain for long range. Teams start in opposite corners (SW, NE). Two broken
 * rocky ridges run along each flank; a ruined radar station sits in the middle and a weather post in each
 * of the other corners.
 */
function tundra(): MapLayout {
  const half = 400;
  const hills = { height: 16, scale: 280, seed: 4242 };
  const ridges: Ravine[] = [
    { pts: [[-335, 5], [-280, 50], [-220, 120]], half: 32, depth: 20 },
    { pts: [[-165, 170], [-110, 215], [-55, 285]], half: 32, depth: 20 },
    { pts: [[335, -5], [280, -50], [220, -120]], half: 32, depth: 20 },
    { pts: [[165, -170], [110, -215], [55, -285]], half: 32, depth: 20 },
  ];
  const R = makeRelief({ half, hills, ravines: [], ridges });
  const b = new Builder();
  b.arenaWalls(half, 40, 0x6a7480);
  spawnLine(b, 0, [-375, -110], [-110, -375], 8);
  spawnLine(b, 1, [375, 110], [110, 375], 8);

  // the station: three depots, a mast and containers, ringed by broken walls
  const concrete = 0x9aa0a6;
  b.building(0, 0, 5, 4, 4, concrete, 31);
  b.building(-75, 50, 3, 4, 3, concrete, 32);
  b.building(75, -50, 4, 3, 3, concrete, 33);
  b.mast(-35, 30, 46, 0x8a9096);
  b.container(-40, -45, 0.4, 0x9a5232, 2);
  b.container(40, 45, 0.4 + Math.PI / 2, 0x4a6a8a);
  b.container(-100, -15, 1.2, 0x5f7a4a);
  b.container(100, 15, 1.2, 0xb08a3a, 2);
  b.taken.push([0, 0, 120]);
  b.outpost(-275, 275, 3, 3, 3, concrete, 34);
  b.outpost(275, -275, 3, 3, 3, concrete, 35);

  b.outcrops(R, ridges, 4300, 28, 0x7d858c);
  b.cover(R, half, 900, 8, concrete, 0x9a5232, (x, z) => Math.hypot(x, z) < 190);
  b.cover(R, half, 901, 10, concrete, 0x4a6a8a, (x, z) => Math.hypot(x, z) > 220);
  b.scatter(R, half, 902, 30, [4, 9], 0x7d858c);
  b.forest(R, half, {
    seed: 950,
    thr: 0.72,
    spacing: 30,
    avoid: 45,
    tree: (x, z, r) => {
      b.snag(x, z, 14 + r() * 10, Math.floor(r() * 1e6));
      b.taken.push([x, z, 4]);
    },
  });

  return {
    id: "tundra",
    name: "Tundra",
    half,
    ...pick(b),
    sky: 0xc3d1de,
    fog: 0xcfd9e2,
    ground: 0xaab5a4,
    dirt: 0x75695a,
    rock: 0x6c737a,
    hills,
    ravines: [],
    ridges,
  };
}

/** every layout, keyed by map id (bake input) */
export function layouts(): MapLayout[] {
  return [highlands(), badlands(), tundra()];
}
