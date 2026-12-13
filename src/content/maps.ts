/**
 * Map layouts: what stands where. This is the input of the bake (`scripts/bake/`), which splits every
 * breakable box into pieces, builds the support graph and the terrain. The game reads the baked
 * result through `src/content/world.ts`, never these layouts directly. Scale: docs/game-design.md.
 */
import { rng } from "../core/rng";
import { makeRelief, valueNoise, type Ravine, type Relief } from "./relief";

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
}

export interface MapInfo {
  id: string;
  name: string;
  desc: string;
}

export const MAPS: MapInfo[] = [
  { id: "highlands", name: "Highlands", desc: "Pine forests on rolling hills, a ravine with two bridges." },
  { id: "badlands", name: "Badlands", desc: "Red mesas and open desert split by a canyon." },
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
  forest(R: Relief, half: number, o: { seed: number; thr: number; spacing: number; avoid: number; tree: (x: number, z: number, r: () => number) => void }) {
    const r = rng(o.seed);
    const big = valueNoise(o.seed + 1);
    const small = valueNoise(o.seed + 2);
    for (let gz = -half + 20; gz < half - 20; gz += o.spacing)
      for (let gx = -half + 20; gx < half - 20; gx += o.spacing) {
        const x = gx + (r() - 0.5) * o.spacing * 0.8;
        const z = gz + (r() - 0.5) * o.spacing * 0.8;
        const dens = big(x / 90, z / 90) * 0.75 + small(x / 28, z / 28) * 0.25;
        if (dens < o.thr || R.carve(x, z) > 0.3 || R.slope(x, z) > 0.55) continue;
        if (this.spawns.some((s) => Math.hypot(s.x - x, s.z - z) < o.avoid)) continue;
        if (!this.free(x, z, 10)) continue;
        o.tree(x, z, r);
      }
  }

  /** boulders scattered over free, gentle ground */
  scatter(R: Relief, half: number, seed: number, count: number, size: [number, number], color: number) {
    const r = rng(seed);
    for (let n = 0, placed = 0; n < count * 20 && placed < count; n++) {
      const x = (r() * 2 - 1) * (half - 25);
      const z = (r() * 2 - 1) * (half - 25);
      const s = size[0] + r() * (size[1] - size[0]);
      if (R.carve(x, z) > 0.3 || R.slope(x, z) > 0.6 || !this.free(x, z, s + 6)) continue;
      if (this.spawns.some((sp) => Math.hypot(sp.x - x, sp.z - z) < 40)) continue;
      this.boulder(x, z, s, color, seed + n);
      this.taken.push([x, z, s + 4]);
      placed++;
    }
  }
}

function pick(b: Builder) {
  return { walls: b.walls, boxes: b.boxes, spawns: b.spawns };
}

function highlands(): MapLayout {
  const half = 210;
  const hills = { height: 34, scale: 150, seed: 71 };
  const ravines: Ravine[] = [{ pts: [[-165, -25], [-95, 15], [-20, -20], [60, 25], [165, 0]], half: 40, depth: 16 }];
  const R = makeRelief({ half, hills, ravines });
  const b = new Builder();
  b.arenaWalls(half, 40, 0x59606a);

  for (let i = 0; i < 6; i++) {
    const x = -75 + i * 30;
    b.spawns.push({ x, z: -195, team: 0 }, { x, z: 195, team: 1 });
  }
  for (const s of b.spawns) b.taken.push([s.x, s.z, 14]);

  // two bridges and a small outpost at each of them
  b.bridge(ravines[0], R.along(0, 0.27), 0x8d9096);
  b.bridge(ravines[0], R.along(0, 0.76), 0x8d9096);
  b.building(-125, -110, 6, 5, 3, 0xb9b2a0, 11);
  b.building(125, 110, 6, 5, 3, 0xb9b2a0, 12);
  b.building(10, 105, 4, 4, 5, 0xa8a496, 13);

  b.scatter(R, half, 300, 30, [5, 10], 0x7c8084);
  b.forest(R, half, {
    seed: 500,
    thr: 0.44,
    spacing: 15,
    avoid: 45,
    tree: (x, z, r) => {
      const n = Math.floor(r() * 1e6);
      if (r() < 0.7) b.pine(x, z, 24 + r() * 16, [0x2f5a34, 0x37653a, 0x2a5236][n % 3], n);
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
  };
}

function badlands(): MapLayout {
  const half = 210;
  const hills = { height: 42, scale: 190, seed: 913 };
  const ravines: Ravine[] = [{ pts: [[-10, -165], [30, -80], [-20, 10], [25, 100], [0, 165]], half: 45, depth: 22 }];
  const R = makeRelief({ half, hills, ravines });
  const b = new Builder();
  b.arenaWalls(half, 40, 0x7a5a44);

  for (let i = 0; i < 6; i++) {
    const z = -75 + i * 30;
    b.spawns.push({ x: -195, z, team: 0 }, { x: 195, z, team: 1 });
  }
  for (const s of b.spawns) b.taken.push([s.x, s.z, 14]);

  b.bridge(ravines[0], R.along(0, 0.3), 0x9a8a78);
  b.bridge(ravines[0], R.along(0, 0.72), 0x9a8a78);

  // mesas: tall layered rock on flat pads, kept out of the ravine and away from the spawns
  const r = rng(77);
  const mesaColors = [0xb5704a, 0x9c5b3b, 0xc98458];
  for (let n = 0, placed = 0; n < 200 && placed < 9; n++) {
    const x = (r() * 2 - 1) * (half - 60);
    const z = (r() * 2 - 1) * (half - 40);
    const w = 14 + r() * 10;
    if (R.carve(x, z) > 0 || R.carve(x + w * 2, z) > 0 || R.carve(x - w * 2, z) > 0 || !b.free(x, z, w * 1.3 + 20)) continue;
    if (b.spawns.some((s) => Math.hypot(s.x - x, s.z - z) < 70)) continue;
    b.mesa(x, z, w, 26 + r() * 22, mesaColors[placed % 3], 900 + n);
    placed++;
  }

  b.building(-120, 95, 6, 5, 3, 0xc8b08a, 21);
  b.building(125, -90, 6, 5, 3, 0xc8b08a, 22);
  b.building(95, 80, 3, 3, 6, 0xb8a078, 23);

  b.scatter(R, half, 400, 36, [5, 11], 0x9a6a4c);
  b.forest(R, half, {
    seed: 800,
    thr: 0.6,
    spacing: 20,
    avoid: 45,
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
  };
}

/** every layout, keyed by map id (bake input) */
export function layouts(): MapLayout[] {
  return [highlands(), badlands()];
}
