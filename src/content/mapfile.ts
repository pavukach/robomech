/**
 * The baked map file (`src/generated/maps/<id>.rmap`), written by the bake and read by `world.ts`.
 * A small JSON header for names, layout and scalars, then the big arrays as packed byte streams, the whole file
 * gzipped. Reading decodes integers instead of parsing megabytes of number text.
 *
 *   "RMAP" | u32 version | u32 header bytes | header (UTF-8 JSON) | streams (byte lengths in the header)
 *
 * Streams are zigzag varints: heights and sites are fixed point and delta coded (the bake rounds them to 1 mm / 1 cm);
 * ground cells split into faces per cell, neighbour labels (relative to the cell), vertex counts and vertex ids.
 * The ground is most of a map, so two things are not stored in full:
 * - a face between two cells is written once: the second cell's count is 0 and it takes the first's, reversed;
 * - a vertex id the cell has used before is written as its place in the cell's list (a small number);
 * - a vertex is where three of its cell's faces meet, so it is computed from the cells' sites and only the difference
 *   from the bake's rounded position is written (nearly always 0).
 * Structure meshes are raw float32 / uint32, one array each with every piece pointing at its slice.
 * Decoding gives exactly the floats the bake's rounded numbers convert to.
 */
import type { BakedGround, BakedPiece, GroundDef } from "./world";
import type { BoxDef, SpawnDef } from "./maps";

const MAGIC = 0x50414d52; // "RMAP" little-endian
const VERSION = 3;
/** fixed-point scales: the bake rounds heights to r3 and cell vertices to r2 */
const H_SCALE = 1000;
const V_SCALE = 100;

/** what the bake hands to `encodeMap` */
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

/** a piece as read back: its mesh, if any, as views into the shared arrays */
export type FilePiece = Omit<BakedPiece, "mesh"> & { mesh?: { pos: Float32Array; idx: Uint32Array } };

/** what `decodeMap` gives `world.ts` */
export interface FileMap extends Omit<BakedMap, "pieces" | "ground"> {
  pieces: FilePiece[];
  ground: GroundDef;
}

const STREAMS = ["h", "outerH", "sites", "vres", "ids", "faces", "labels", "counts", "verts", "meshPos", "meshIdx"] as const;
type Stream = (typeof STREAMS)[number];

// ---------------------------------------------------------------- byte streams

class Writer {
  bytes: number[] = [];
  uint(v: number) {
    while (v > 127) {
      this.bytes.push((v & 127) | 128);
      v = Math.floor(v / 128);
    }
    this.bytes.push(v);
  }
  int(v: number) {
    this.uint(v < 0 ? -2 * v - 1 : 2 * v);
  }
  /** delta-coded fixed point; `stride` deltas each component against the previous of the same component */
  fixed(vals: ArrayLike<number>, scale: number, stride = 1) {
    const prev = new Array(stride).fill(0);
    for (let i = 0; i < vals.length; i++) {
      const q = Math.round(vals[i] * scale);
      if (q / scale !== vals[i]) throw new Error(`mapfile: ${vals[i]} is not on the 1/${scale} grid`);
      this.int(q - prev[i % stride]);
      prev[i % stride] = q;
    }
  }
  delta(vals: ArrayLike<number>) {
    let prev = 0;
    for (let i = 0; i < vals.length; i++) {
      this.int(vals[i] - prev);
      prev = vals[i];
    }
  }
}

class Reader {
  o = 0;
  constructor(private b: Uint8Array) {}
  uint(): number {
    let v = 0;
    let m = 1;
    for (;;) {
      const x = this.b[this.o++];
      v += (x & 127) * m;
      if (x < 128) return v;
      m *= 128;
    }
  }
  int(): number {
    const u = this.uint();
    return u % 2 ? -(u + 1) / 2 : u / 2;
  }
  fixed(n: number, scale: number, stride = 1): Float32Array {
    const out = new Float32Array(n);
    const prev = new Array(stride).fill(0);
    for (let i = 0; i < n; i++) {
      const q = prev[i % stride] + this.int();
      prev[i % stride] = q;
      out[i] = q / scale;
    }
    return out;
  }
  /** like `fixed`, at the precision the encoder had: for numbers that are computed with */
  fixed64(n: number, scale: number, stride = 1): Float64Array {
    const out = new Float64Array(n);
    const prev = new Array(stride).fill(0);
    for (let i = 0; i < n; i++) out[i] = (prev[i % stride] += this.int()) / scale;
    return out;
  }
  delta(n: number): Int32Array {
    const out = new Int32Array(n);
    let prev = 0;
    for (let i = 0; i < n; i++) out[i] = prev += this.int();
    return out;
  }
}

// ---------------------------------------------------------------- shared by both directions

/** a mirrored face: the same ring seen from the other side (both start at the same vertex) */
const mirrored = (ring: ArrayLike<number>, at: number, n: number): number[] => Array.from({ length: n }, (_, j) => ring[at + ((n - j) % n)]);

/** where cell `c` has its face toward `label`, as [start of the vertex ids, count] */
function faceToward(cell: ArrayLike<number>, from: number, to: number, label: number): [number, number] | null {
  for (let k = from; k < to; k += 2 + cell[k + 1]) if (cell[k] === label) return [k + 2, cell[k + 1]];
  return null;
}

/**
 * Each vertex as the meeting point of three faces of the first cell that uses it, rounded to the vertex grid, in the
 * order of `v` (x, z, depth). Only + - * /, so every engine gets the same numbers. `sites` are x, depth, z per cell.
 */
function predictVertices(cells: ArrayLike<number>[], sites: ArrayLike<number>, half: number, shell: number, nv: number): Int32Array {
  const owner = new Int32Array(nv).fill(-1);
  const labels = new Int32Array(nv * 3);
  const found = new Uint8Array(nv);
  cells.forEach((cell, c) => {
    for (let k = 0; k < cell.length; k += 2 + cell[k + 1])
      for (let j = k + 2; j < k + 2 + cell[k + 1]; j++) {
        const id = cell[j];
        if (owner[id] < 0) owner[id] = c;
        if (owner[id] === c && found[id] < 3) labels[id * 3 + found[id]++] = cell[k];
      }
  });
  const out = new Int32Array(nv * 3);
  const p = new Float64Array(12); // three planes n·x = d
  for (let id = 0; id < nv; id++) {
    if (found[id] < 3) continue;
    const a = owner[id] * 3;
    const ax = sites[a], ay = sites[a + 1], az = sites[a + 2];
    let edges = 0;
    for (let i = 0; i < 3; i++) {
      const l = labels[id * 3 + i];
      let nx = 0, ny = 0, nz = 0, d = 0;
      if (l >= 0) {
        const bx = sites[l * 3], by = sites[l * 3 + 1], bz = sites[l * 3 + 2];
        nx = bx - ax;
        ny = by - ay;
        nz = bz - az;
        d = (bx * bx + by * by + bz * bz - (ax * ax + ay * ay + az * az)) / 2;
      } else if (l === -1) ny = 1;
      else if (l === -2) {
        ny = -1;
        d = shell;
      } else {
        // the arena edge: the side nearest the site, then (a corner cell) the other one
        const alongX = Math.abs(ax) > Math.abs(az) === (edges++ === 0);
        if (alongX) nx = ax < 0 ? -1 : 1;
        else nz = az < 0 ? -1 : 1;
        d = half;
      }
      p.set([nx, ny, nz, d], i * 4);
    }
    const c0 = p[5] * p[10] - p[6] * p[9], c1 = p[6] * p[8] - p[4] * p[10], c2 = p[4] * p[9] - p[5] * p[8];
    const det = p[0] * c0 + p[1] * c1 + p[2] * c2;
    if (Math.abs(det) < 1e-9) continue;
    const x = (p[3] * c0 + p[1] * (p[6] * p[11] - p[7] * p[10]) + p[2] * (p[7] * p[9] - p[5] * p[11])) / det;
    const y = (p[0] * (p[7] * p[10] - p[6] * p[11]) + p[3] * c1 + p[2] * (p[4] * p[11] - p[7] * p[8])) / det;
    const z = (p[0] * (p[5] * p[11] - p[7] * p[9]) + p[1] * (p[7] * p[8] - p[4] * p[11]) + p[3] * c2) / det;
    out[id * 3] = Math.round(x * V_SCALE);
    out[id * 3 + 1] = Math.round(z * V_SCALE);
    out[id * 3 + 2] = Math.round(y * V_SCALE);
  }
  return out;
}

// ---------------------------------------------------------------- encode / decode

export function encodeMap(m: BakedMap): Uint8Array {
  const g = m.ground;
  const w = Object.fromEntries(STREAMS.map((k) => [k, new Writer()])) as Record<Stream, Writer>;
  w.h.fixed(g.h, H_SCALE);
  w.outerH.fixed(g.outer.h, H_SCALE);
  w.sites.fixed(g.sites, V_SCALE, 3);
  w.ids.delta(g.ids);
  // cells: faces per cell, then per face its neighbour (relative to the cell: neighbours sit close by), count and vertices
  let nverts = 0; // vertex ids written
  let next = 0; // the id a vertex seen for the first time is expected to have
  g.cells.forEach((cell, c) => {
    let faces = 0;
    const seen: number[] = []; // the cell's vertex ids so far
    for (let k = 0; k < cell.length; k += 2 + cell[k + 1]) {
      faces++;
      const l = cell[k];
      const n = cell[k + 1];
      w.labels.uint(l < 0 ? -l - 1 : 3 + (l - c < 0 ? -2 * (l - c) - 1 : 2 * (l - c)));
      const twin = l >= 0 && l < c ? faceToward(g.cells[l], 0, g.cells[l].length, c) : null;
      if (twin && twin[1] === n && mirrored(g.cells[l], twin[0], n).every((id, j) => id === cell[k + 2 + j])) {
        w.counts.uint(0);
        for (let j = k + 2; j < k + 2 + n; j++) if (!seen.includes(cell[j])) seen.push(cell[j]);
        continue;
      }
      w.counts.uint(n);
      for (let j = k + 2; j < k + 2 + n; j++) {
        const local = seen.indexOf(cell[j]);
        // even: the cell's own list; odd: back from the next new id
        if (local >= 0) w.verts.uint(2 * local);
        else {
          const back = next - cell[j];
          w.verts.uint(2 * (back < 0 ? -2 * back - 1 : 2 * back) + 1);
          next = Math.max(next, cell[j] + 1);
          seen.push(cell[j]);
        }
        nverts++;
      }
    }
    w.faces.uint(faces);
  });
  const nv = g.v.length / 3;
  const guess = predictVertices(g.cells, g.sites, m.half, g.shell, nv);
  for (let i = 0; i < g.v.length; i++) {
    const q = Math.round(g.v[i] * V_SCALE);
    if (q / V_SCALE !== g.v[i]) throw new Error(`mapfile: ${g.v[i]} is not on the 1/${V_SCALE} grid`);
    w.vres.int(q - guess[i]);
  }
  // a piece's mesh becomes [pos start, pos length, idx start, idx length] into the shared arrays
  const meshPos: number[] = [];
  const meshIdx: number[] = [];
  const pieces = m.pieces.map(({ mesh, ...p }) => {
    if (!mesh) return p;
    const ref = [meshPos.length, mesh.pos.length, meshIdx.length, mesh.idx.length];
    for (const x of mesh.pos) meshPos.push(x);
    for (const x of mesh.idx) meshIdx.push(x);
    return { ...p, mesh: ref };
  });
  const raw = (a: Float32Array | Uint32Array) => Array.from(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
  w.meshPos.bytes = raw(Float32Array.from(meshPos));
  w.meshIdx.bytes = raw(Uint32Array.from(meshIdx));

  const { h: _h, v: _v, sites: _sites, ids: _ids, cells: _cells, outer, ...groundRest } = g;
  const header = {
    ...m,
    pieces,
    ground: { ...groundRest, outer: { cell: outer.cell, n: outer.n, x0: outer.x0 } },
    counts: { h: g.h.length, outerH: g.outer.h.length, v: g.v.length, cells: g.cells.length, sites: g.sites.length, verts: nverts, meshPos: meshPos.length, meshIdx: meshIdx.length },
    streams: STREAMS.map((k) => w[k].bytes.length),
  };
  const head = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(12 + head.length + header.streams.reduce((a, b) => a + b, 0));
  const dv = new DataView(out.buffer);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, VERSION, true);
  dv.setUint32(8, head.length, true);
  out.set(head, 12);
  let o = 12 + head.length;
  for (const k of STREAMS) {
    out.set(w[k].bytes, o);
    o += w[k].bytes.length;
  }
  return out;
}

/** the buffers behind a decoded map, for posting it from a worker without copying */
export function mapBuffers(m: FileMap): ArrayBuffer[] {
  const g = m.ground;
  const set = new Set<ArrayBufferLike>([g.h.buffer, g.v.buffer, g.ids.buffer, g.outer.h.buffer]);
  if (g.cells[0]) set.add(g.cells[0].buffer);
  for (const p of m.pieces) if (p.mesh) set.add(p.mesh.pos.buffer).add(p.mesh.idx.buffer);
  return [...set] as ArrayBuffer[];
}

export function decodeMap(buf: ArrayBuffer): FileMap {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== MAGIC || dv.getUint32(4, true) !== VERSION) throw new Error("map file is from another bake: re-bake");
  const hl = dv.getUint32(8, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 12, hl)));
  const n = header.counts as Record<string, number>;
  let o = 12 + hl;
  const s = {} as Record<Stream, Uint8Array>;
  STREAMS.forEach((k, i) => {
    s[k] = new Uint8Array(buf, o, header.streams[i]);
    o += header.streams[i];
  });
  const r = (k: Stream) => new Reader(s[k]);

  const h = r("h").fixed(n.h, H_SCALE);
  const outerH = r("outerH").fixed(n.outerH, H_SCALE);
  const sites = r("sites").fixed64(n.sites, V_SCALE, 3);
  const ids = r("ids").delta(n.cells);
  const vids = r("verts");
  const faces = r("faces");
  const labels = r("labels");
  const counts = r("counts");
  // every cell is a view into one flat array, so the whole map moves between threads as a few buffers
  const flat: number[] = [];
  const starts = new Int32Array(n.cells + 1);
  let next = 0;
  for (let c = 0; c < n.cells; c++) {
    starts[c] = flat.length;
    const nf = faces.uint();
    const seen: number[] = [];
    for (let f = 0; f < nf; f++) {
      const code = labels.uint();
      const rel = code - 3;
      const l = code < 3 ? -code - 1 : c + (rel % 2 ? -(rel + 1) / 2 : rel / 2);
      const cnt = counts.uint();
      if (cnt === 0) {
        const [at, len] = faceToward(flat, starts[l], starts[l + 1], c)!;
        const ring = mirrored(flat, at, len);
        for (const id of ring) if (!seen.includes(id)) seen.push(id);
        flat.push(l, len, ...ring);
        continue;
      }
      flat.push(l, cnt);
      for (let j = 0; j < cnt; j++) {
        const code = vids.uint();
        if (code % 2 === 0) flat.push(seen[code / 2]);
        else {
          const z = (code - 1) / 2;
          const id = next - (z % 2 ? -(z + 1) / 2 : z / 2);
          next = Math.max(next, id + 1);
          seen.push(id);
          flat.push(id);
        }
      }
    }
    starts[c + 1] = flat.length;
  }
  starts[n.cells] = flat.length;
  const all = Int32Array.from(flat);
  const cells: Int32Array[] = [];
  for (let c = 0; c < n.cells; c++) cells.push(all.subarray(starts[c], starts[c + 1]));
  const guess = predictVertices(cells, sites, header.half, header.ground.shell, n.v / 3);
  const res = r("vres");
  const v = new Float32Array(n.v);
  for (let i = 0; i < n.v; i++) v[i] = (guess[i] + res.int()) / V_SCALE;
  // raw arrays: copied out, the stream offsets are not 4-aligned
  const meshPos = new Float32Array(s.meshPos.slice().buffer, 0, n.meshPos);
  const meshIdx = new Uint32Array(s.meshIdx.slice().buffer, 0, n.meshIdx);
  const pieces: FilePiece[] = header.pieces.map((p: Omit<BakedPiece, "mesh"> & { mesh?: number[] }) => {
    if (!p.mesh) return p;
    const [ps, pn, is, ni] = p.mesh;
    return { ...p, mesh: { pos: meshPos.subarray(ps, ps + pn), idx: meshIdx.subarray(is, is + ni) } };
  });
  const { counts: _c, streams: _s, ...rest } = header;
  return {
    ...rest,
    pieces,
    ground: { ...header.ground, h, v, ids, cells, outer: { ...header.ground.outer, h: outerH } },
  };
}
