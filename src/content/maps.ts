import { rng } from "../core/rng";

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

export interface ChunkDef extends BoxDef {
  id: number;
  /** chunk resting on top of this one (collapses when this is destroyed), -1 = none */
  above: number;
  hp: number;
}

export interface SpawnDef {
  x: number;
  z: number;
  team: 0 | 1;
}

export interface MapDef {
  id: string;
  name: string;
  half: number; // playable half-extent
  statics: BoxDef[];
  chunks: ChunkDef[];
  spawns: SpawnDef[];
  sky: number;
  fog: number;
  ground: number;
}

export interface MapInfo {
  id: string;
  name: string;
  desc: string;
}

export const MAPS: MapInfo[] = [
  { id: "foundry", name: "Foundry", desc: "Industrial blocks around a central plaza." },
  { id: "outpost", name: "Outpost", desc: "Scattered compounds between rocky mesas." },
];

const CELL = 2; // destructible block size

class Builder {
  statics: BoxDef[] = [];
  chunks: ChunkDef[] = [];
  spawns: SpawnDef[] = [];

  box(x: number, y: number, z: number, hx: number, hy: number, hz: number, color: number, ry = 0, rx = 0) {
    this.statics.push({ x, y, z, hx, hy, hz, color, ry, rx });
  }

  /** box resting on the ground */
  block(x: number, z: number, hx: number, h: number, hz: number, color: number, ry = 0) {
    this.box(x, h / 2, z, hx, h / 2, hz, color, ry);
  }

  /** ramp rising along local +Z from ground (at z0) to height h over length len */
  ramp(x: number, z: number, width: number, len: number, h: number, ry: number, color: number) {
    const slope = Math.hypot(len, h);
    const ang = Math.atan2(h, len);
    // centre of the ramp surface, slab thickness 0.4
    const cx = x + Math.sin(ry) * (len / 2);
    const cz = z + Math.cos(ry) * (len / 2);
    this.box(cx, h / 2 - 0.2, cz, width / 2, 0.2, slope / 2, color, ry, -ang);
  }

  /**
   * Destructible building: hollow perimeter of CELL-sized blocks.
   * w/d in cells, levels in cells. Doors on the ±Z faces, windows above.
   */
  building(cx: number, cz: number, w: number, d: number, levels: number, color: number, seed: number) {
    const r = rng(seed);
    const x0 = cx - (w * CELL) / 2 + CELL / 2;
    const z0 = cz - (d * CELL) / 2 + CELL / 2;
    const doorA = Math.floor(w / 2) - 1;
    const doorSide = Math.floor(d / 2);
    for (let i = 0; i < w; i++) {
      for (let j = 0; j < d; j++) {
        const edge = i === 0 || j === 0 || i === w - 1 || j === d - 1;
        if (!edge) continue;
        let prev = -1;
        for (let lv = 0; lv < levels; lv++) {
          const frontBack = j === 0 || j === d - 1;
          const isDoor = frontBack && (i === doorA || i === doorA + 1) && lv < 2;
          const isSideDoor = (i === 0 || i === w - 1) && j === doorSide && lv < 2 && w > 5;
          const isWindow = lv === 2 && levels > 3 && ((frontBack && i % 3 === 1) || (!frontBack && j % 3 === 1));
          if (isDoor || isSideDoor || isWindow) {
            prev = -1; // blocks above an opening are supported by the lintel neighbours – treat as new column base
            continue;
          }
          const shade = 0.85 + r() * 0.2;
          const c = shadeColor(color, shade);
          const id = this.chunks.length;
          this.chunks.push({
            id,
            x: x0 + i * CELL,
            y: lv * CELL + CELL / 2,
            z: z0 + j * CELL,
            hx: CELL / 2,
            hy: CELL / 2,
            hz: CELL / 2,
            color: c,
            above: -1,
            hp: 450,
          });
          if (prev >= 0) this.chunks[prev].above = id;
          prev = id;
        }
      }
    }
  }

  walls(half: number, h: number, color: number) {
    this.block(0, -half - 1, half + 2, h, 1, color);
    this.block(0, half + 1, half + 2, h, 1, color);
    this.block(-half - 1, 0, 1, h, half + 2, color);
    this.block(half + 1, 0, 1, h, half + 2, color);
  }
}

function shadeColor(c: number, k: number): number {
  const r = Math.min(255, ((c >> 16) & 255) * k);
  const g = Math.min(255, ((c >> 8) & 255) * k);
  const b = Math.min(255, (c & 255) * k);
  return (r << 16) | (g << 8) | b;
}

function foundry(): MapDef {
  const b = new Builder();
  const half = 90;
  const r = rng(1337);
  b.walls(half, 14, 0x4a4f57);

  // central plaza pillars + low cover
  for (const [x, z] of [[-12, -12], [12, -12], [-12, 12], [12, 12]]) b.block(x, z, 1.5, 12, 1.5, 0x5d636d);
  b.block(0, 0, 5, 1.6, 0.6, 0x6b717b);
  b.block(0, 0, 0.6, 1.6, 5, 0x6b717b);

  // raised platforms with ramps
  for (const s of [-1, 1]) {
    b.block(s * 28, 0, 6, 3.5, 6, 0x555b64);
    b.ramp(s * 28, -6 - 12, 5, 12, 3.5, 0, 0x606670);
    b.ramp(s * 28, 6 + 12, 5, 12, 3.5, Math.PI, 0x606670);
  }

  // destructible buildings
  let seed = 10;
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) b.building(sx * 50, sz * 42, 10, 7, 4, 0x8c7a62, seed++);
  b.building(0, -62, 12, 5, 3, 0x7d8a92, seed++);
  b.building(0, 62, 12, 5, 3, 0x7d8a92, seed++);
  b.building(-68, 0, 4, 4, 7, 0x96826a, seed++);
  b.building(68, 0, 4, 4, 7, 0x96826a, seed++);

  // scattered crates
  for (let i = 0; i < 26; i++) {
    const x = (r() * 2 - 1) * (half - 8);
    const z = (r() * 2 - 1) * (half - 8);
    if (Math.abs(x) < 18 && Math.abs(z) < 18) continue;
    if (Math.abs(z) > half - 14) continue;
    const s = 1 + r() * 1.2;
    b.block(x, z, s, s * 2 * (0.7 + r() * 0.6), s, 0x6e5b45, r() * Math.PI);
  }

  for (let i = 0; i < 6; i++) {
    const x = -45 + i * 18;
    b.spawns.push({ x, z: -82, team: 0 }, { x, z: 82, team: 1 });
  }
  return { id: "foundry", name: "Foundry", half, ...pick(b), sky: 0x8fa6bf, fog: 0x8fa6bf, ground: 0x4b4f45 };
}

function outpost(): MapDef {
  const b = new Builder();
  const half = 100;
  const r = rng(4242);
  b.walls(half, 16, 0x6b5a48);

  const taken: [number, number, number][] = []; // x,z,radius
  const free = (x: number, z: number, rad: number) =>
    taken.every(([tx, tz, tr]) => Math.hypot(tx - x, tz - z) > tr + rad) && Math.abs(x) < half - rad - 16;

  // mesas (indestructible rock)
  for (let n = 0; n < 60 && taken.length < 9; n++) {
    const x = (r() * 2 - 1) * 70;
    const z = (r() * 2 - 1) * 80;
    const rad = 7 + r() * 6;
    if (!free(x, z, rad)) continue;
    taken.push([x, z, rad]);
    const h = 5 + r() * 9;
    b.block(x, z, rad * 0.7, h, rad * 0.55, 0x8a6f52, r() * Math.PI);
    b.block(x + rad * 0.3, z, rad * 0.4, h + 3, rad * 0.35, 0x7e654b, r() * Math.PI);
  }
  // compounds
  let seed = 100;
  for (let n = 0; n < 80 && taken.length < 20; n++) {
    const x = (r() * 2 - 1) * 70;
    const z = (r() * 2 - 1) * 82;
    const w = 5 + Math.floor(r() * 5);
    const d = 4 + Math.floor(r() * 4);
    const rad = Math.max(w, d) * 1.2 + 3;
    if (!free(x, z, rad)) continue;
    taken.push([x, z, rad]);
    b.building(Math.round(x / 2) * 2, Math.round(z / 2) * 2, w, d, 3 + Math.floor(r() * 3), 0xa08c70, seed++);
  }
  // ramps onto a central plateau
  b.block(0, 0, 8, 4, 8, 0x7a6550);
  b.ramp(0, -8 - 14, 6, 14, 4, 0, 0x846d56);
  b.ramp(0, 8 + 14, 6, 14, 4, Math.PI, 0x846d56);

  for (let i = 0; i < 6; i++) {
    const z = -50 + i * 20;
    b.spawns.push({ x: -92, z, team: 0 }, { x: 92, z, team: 1 });
  }
  return { id: "outpost", name: "Outpost", half, ...pick(b), sky: 0xd9b48a, fog: 0xcfa985, ground: 0x9a7d5c };
}

function pick(b: Builder) {
  return { statics: b.statics, chunks: b.chunks, spawns: b.spawns };
}

const cache = new Map<string, MapDef>();

export function buildMap(id: string): MapDef {
  let m = cache.get(id);
  if (!m) {
    m = id === "outpost" ? outpost() : foundry();
    cache.set(id, m);
  }
  return m;
}
