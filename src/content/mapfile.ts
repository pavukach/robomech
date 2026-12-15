/**
 * The baked map file (`src/generated/maps/<id>.rmap`), written by the bake and read by `world.ts`.
 * A small JSON header for names, layout and scalars, then the big arrays as packed byte streams, the whole file
 * gzipped. Reading decodes integers instead of parsing megabytes of number text.
 *
 *   "RMAP" | u32 version | u32 header bytes | header (UTF-8 JSON) | streams (byte lengths in the header)
 *
 * Streams are zigzag varints, most of them delta coded: heights and vertices are fixed point (the bake rounds them
 * to 1 mm / 1 cm), ground cells split into faces per cell, neighbour labels (relative to the cell), vertex counts
 * and vertex ids. Structure meshes are raw float32 / uint32, one array each with every piece pointing at its slice.
 * Decoding gives exactly the floats the bake's rounded numbers convert to.
 */
import type { BakedGround, BakedPiece, GroundDef } from "./world";
import type { BoxDef, SpawnDef } from "./maps";

const MAGIC = 0x50414d52; // "RMAP" little-endian
const VERSION = 2;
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

const STREAMS = ["h", "outerH", "v", "ids", "faces", "labels", "counts", "verts", "meshPos", "meshIdx"] as const;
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
  delta(n: number): Int32Array {
    const out = new Int32Array(n);
    let prev = 0;
    for (let i = 0; i < n; i++) out[i] = prev += this.int();
    return out;
  }
}

// ---------------------------------------------------------------- encode / decode

export function encodeMap(m: BakedMap): Uint8Array {
  const g = m.ground;
  const w = Object.fromEntries(STREAMS.map((k) => [k, new Writer()])) as Record<Stream, Writer>;
  w.h.fixed(g.h, H_SCALE);
  w.outerH.fixed(g.outer.h, H_SCALE);
  w.v.fixed(g.v, V_SCALE, 3);
  w.ids.delta(g.ids);
  // cells: faces per cell, then per face its neighbour (relative to the cell: neighbours sit close by), count and vertices
  const verts: number[] = [];
  g.cells.forEach((cell, c) => {
    let faces = 0;
    for (let k = 0; k < cell.length; k += 2 + cell[k + 1]) {
      faces++;
      const l = cell[k];
      w.labels.uint(l < 0 ? -l - 1 : 3 + (l - c < 0 ? -2 * (l - c) - 1 : 2 * (l - c)));
      w.counts.uint(cell[k + 1]);
      for (let j = 0; j < cell[k + 1]; j++) verts.push(cell[k + 2 + j]);
    }
    w.faces.uint(faces);
  });
  w.verts.delta(verts);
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

  const { h: _h, v: _v, ids: _ids, cells: _cells, outer, ...groundRest } = g;
  const header = {
    ...m,
    pieces,
    ground: { ...groundRest, outer: { cell: outer.cell, n: outer.n, x0: outer.x0 } },
    counts: { h: g.h.length, outerH: g.outer.h.length, v: g.v.length, cells: g.cells.length, verts: verts.length, meshPos: meshPos.length, meshIdx: meshIdx.length },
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
  const v = r("v").fixed(n.v, V_SCALE, 3);
  const ids = r("ids").delta(n.cells);
  const vids = r("verts").delta(n.verts);
  const faces = r("faces");
  const labels = r("labels");
  const counts = r("counts");
  // every cell is a view into one flat array, so the whole map moves between threads as a few buffers
  const flat: number[] = [];
  const starts = new Int32Array(n.cells + 1);
  let vi = 0;
  for (let c = 0; c < n.cells; c++) {
    starts[c] = flat.length;
    const nf = faces.uint();
    for (let f = 0; f < nf; f++) {
      const code = labels.uint();
      const rel = code - 3;
      flat.push(code < 3 ? -code - 1 : c + (rel % 2 ? -(rel + 1) / 2 : rel / 2));
      const cnt = counts.uint();
      flat.push(cnt);
      for (let j = 0; j < cnt; j++) flat.push(vids[vi++]);
    }
  }
  starts[n.cells] = flat.length;
  const all = Int32Array.from(flat);
  const cells: Int32Array[] = [];
  for (let c = 0; c < n.cells; c++) cells.push(all.subarray(starts[c], starts[c + 1]));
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
