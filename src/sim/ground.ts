/**
 * Ground geometry, shared by physics (trimesh colliders) and rendering (merged meshes), so what you see is
 * exactly what you walk on. The ground is ONE continuous surface (heights on a raster, sampled smoothly)
 * partitioned into SHARDS: convex Voronoi polygons with edges at any angle, never squares. Crater edges share vertices.
 */
import type { GroundDef } from "../content/world";

export interface PieceGeo {
  pos: Float32Array;
  idx: Uint32Array;
}

export interface GroundGeo extends PieceGeo {
  /** per vertex: 0 = surface, 1 = exposed earth, 2 = bedrock */
  kind: Uint8Array;
  /** per vertex: steepness of the surface (rise per metre) for kind 0 */
  slope: Float32Array;
}

/** smooth surface height at any point (bilinear on the raster) */
export function heightAt(g: GroundDef, x: number, z: number): number {
  const fx = Math.min(g.n - 1e-6, Math.max(0, (x - g.x0) / g.cell));
  const fz = Math.min(g.n - 1e-6, Math.max(0, (z - g.z0) / g.cell));
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const u = fx - ix;
  const v = fz - iz;
  const w = g.n + 1;
  const a = g.h[iz * w + ix];
  const b = g.h[iz * w + ix + 1];
  const c = g.h[(iz + 1) * w + ix];
  const d = g.h[(iz + 1) * w + ix + 1];
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

class GeoBuilder {
  pos: number[] = [];
  idx: number[] = [];
  kind: number[] = [];
  slope: number[] = [];

  /** a triangle whose face normal points along `want` (any winding in; fixed here) */
  tri(p: number[][], k: number, want: [number, number, number], slope = 0) {
    const e1 = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
    const e2 = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
    const nx = e1[1] * e2[2] - e1[2] * e2[1];
    const ny = e1[2] * e2[0] - e1[0] * e2[2];
    const nz = e1[0] * e2[1] - e1[1] * e2[0];
    if (nx * nx + ny * ny + nz * nz < 1e-12) return; // degenerate
    const flip = nx * want[0] + ny * want[1] + nz * want[2] < 0;
    const v0 = this.pos.length / 3;
    for (const q of p) {
      this.pos.push(q[0], q[1], q[2]);
      this.kind.push(k);
      this.slope.push(slope);
    }
    if (flip) this.idx.push(v0, v0 + 2, v0 + 1);
    else this.idx.push(v0, v0 + 1, v0 + 2);
  }

  quad(p: number[][], k: number, want: [number, number, number]) {
    this.tri([p[0], p[1], p[2]], k, want);
    this.tri([p[0], p[2], p[3]], k, want);
  }

  build(): GroundGeo {
    return { pos: new Float32Array(this.pos), idx: new Uint32Array(this.idx), kind: new Uint8Array(this.kind), slope: new Float32Array(this.slope) };
  }
}

interface Vertex {
  x: number;
  y: number;
  z: number;
  owners: number[];
  fixed: boolean;
}

/** A fan starts with its centre, followed by its rim. Rim vertices belong to every incident fan. */
function topology(g: GroundDef) {
  const vertices: Vertex[] = [];
  const corners = new Map<string, number>();
  const fans = new Map<number, number[]>();
  const perimeter: number[][] = [];
  function vertex(x: number, z: number) {
    return vertices.push({ x, z, y: heightAt(g, x, z), owners: [], fixed: false }) - 1;
  }
  g.polys.forEach((poly, i) => {
    const id = g.ids[i];
    const rim: number[] = [];
    let cx = 0, cz = 0;
    for (let k = 0; k < poly.length; k += 2) {
      const x = poly[k], z = poly[k + 1];
      cx += x;
      cz += z;
      const key = `${x},${z}`;
      let v = corners.get(key);
      if (v === undefined) corners.set(key, v = vertex(x, z));
      rim.push(v);
    }
    const fan = [vertex(cx / rim.length, cz / rim.length), ...rim];
    if (id < 0) perimeter.push(fan);
    else fans.set(id, fan);
    for (const v of fan) {
      if (id < 0) vertices[v].fixed = true;
      else vertices[v].owners.push(id);
    }
  });
  return { vertices, fans, perimeter };
}

const cache = new WeakMap<GroundDef, ReturnType<typeof topology>>();

/** Topology is shared by worlds; excavation is private to each match and replica. */
export class Terrain {
  private mesh: ReturnType<typeof topology>;
  readonly cuts: Map<number, number>;

  constructor(private g: GroundDef, cuts: [number, number][] = []) {
    this.mesh = cache.get(g) ?? topology(g);
    cache.set(g, this.mesh);
    this.cuts = new Map(cuts);
  }

  excavated(id: number) {
    const fan = this.mesh.fans.get(id);
    return fan && this.cuts.has(fan[0]);
  }

  /** Accumulate a single impact before moving vertices. Overlapping shards never multiply the cut. */
  carve(id: number, x: number, z: number, strength: number, pending: Map<number, number>) {
    const { crater, bedrock } = this.g;
    const depth = Math.min(crater.maxDepth, crater.depth * Math.sqrt(strength));
    const radius = crater.radius * Math.sqrt(depth / crater.depth);
    let changed = false;
    for (const v of this.mesh.fans.get(id)!) {
      const p = this.mesh.vertices[v];
      if (p.fixed) continue;
      const d = Math.hypot(p.x - x, p.z - z) / radius;
      const old = this.cuts.get(v) ?? 0;
      const next = Math.min(Math.ceil((p.y - bedrock) * 100), old + Math.round(100 * depth / (1 + d * d)));
      if (next <= old) continue;
      changed = true;
      pending.set(v, Math.max(next, pending.get(v) ?? 0));
    }
    return changed;
  }

  apply(cuts: [number, number][]) {
    const dirty = new Set<number>();
    for (const [v, depth] of cuts) {
      if (depth <= (this.cuts.get(v) ?? 0)) continue;
      this.cuts.set(v, depth);
      for (const id of this.mesh.vertices[v].owners) dirty.add(id);
    }
    return dirty;
  }

  private fan(b: GeoBuilder, ids: number[]) {
    const points = ids.map(v => {
      const { x, y, z } = this.mesh.vertices[v];
      return [x, Math.max(this.g.bedrock, y - (this.cuts.get(v) ?? 0) / 100), z];
    });
    const c = points[0];
    for (let i = 1; i < ids.length; i++) {
      const j = i + 1 === ids.length ? 1 : i + 1;
      const a = points[i], d = points[j];
      const ux = a[0] - c[0], uy = a[1] - c[1], uz = a[2] - c[2];
      const vx = d[0] - c[0], vy = d[1] - c[1], vz = d[2] - c[2];
      const slope = Math.hypot(uy * vz - uz * vy, ux * vy - uy * vx) / Math.max(1e-6, Math.abs(uz * vx - ux * vz));
      const bare = this.cuts.has(ids[0]) || this.cuts.has(ids[i]) || this.cuts.has(ids[j]);
      const floor = Math.max(c[1], a[1], d[1]) <= this.g.bedrock;
      b.tri([c, a, d], floor ? 2 : bare ? 1 : 0, [0, 1, 0], slope);
    }
  }

  geometry(id?: number) {
    const b = new GeoBuilder();
    if (id === undefined) for (const fan of this.mesh.perimeter) this.fan(b, fan);
    else this.fan(b, this.mesh.fans.get(id)!);
    return b.build();
  }
}

/** Close the volume between matching surface fans. Triangles store centre, corner, next corner. */
export function fragment(before: PieceGeo, after: GroundGeo): PieceGeo {
  const pos = new Float32Array(before.pos.length * 2);
  pos.set(before.pos);
  pos.set(after.pos, before.pos.length);
  const n = before.pos.length / 3;
  const idx = [...before.idx];
  for (let i = 0; i < n; i += 3) {
    const a = before.idx[i + 1], b = before.idx[i + 2];
    idx.push(i + n, b + n, a + n, a, a + n, b, b, a + n, b + n);
  }
  return { pos, idx: Uint32Array.from(idx) };
}

/** the far ground out to the fog line: decorative only (the arena walls keep everyone inside) */
export function outerGeometry(g: GroundDef, half: number): GroundGeo {
  const o = g.outer;
  const b = new GeoBuilder();
  const hAt = (ix: number, iz: number) => o.h[iz * (o.n + 1) + ix];
  const inside = (ix: number, iz: number) => {
    const cx = o.x0 + (ix + 0.5) * o.cell;
    const cz = o.x0 + (iz + 0.5) * o.cell;
    return Math.abs(cx) < half && Math.abs(cz) < half;
  };
  for (let iz = 0; iz < o.n; iz++)
    for (let ix = 0; ix < o.n; ix++) {
      if (inside(ix, iz)) continue;
      const x0 = o.x0 + ix * o.cell;
      const z0 = o.x0 + iz * o.cell;
      const x1 = x0 + o.cell;
      const z1 = z0 + o.cell;
      const ha = hAt(ix, iz);
      const hb = hAt(ix + 1, iz);
      const hc = hAt(ix + 1, iz + 1);
      const hd = hAt(ix, iz + 1);
      b.quad([[x0, ha, z0], [x0, hd, z1], [x1, hc, z1], [x1, hb, z0]], 0, [0, 1, 0]);
      // a cliff on the side facing the arena, so the seam with the finer ground inside is never open
      for (const [dx, dz, pi, pk, qi, qk] of [[-1, 0, 0, 0, 0, 1], [1, 0, 1, 0, 1, 1], [0, -1, 0, 0, 1, 0], [0, 1, 0, 1, 1, 1]] as const) {
        if (ix + dx < 0 || iz + dz < 0 || ix + dx >= o.n || iz + dz >= o.n || !inside(ix + dx, iz + dz)) continue;
        const px = o.x0 + (ix + pi) * o.cell;
        const pz = o.x0 + (iz + pk) * o.cell;
        const qx = o.x0 + (ix + qi) * o.cell;
        const qz = o.x0 + (iz + qk) * o.cell;
        const hp = hAt(ix + pi, iz + pk);
        const hq = hAt(ix + qi, iz + qk);
        b.quad([[px, hp, pz], [qx, hq, qz], [qx, hq - 30, qz], [px, hp - 30, pz]], 1, [dx, 0, dz]);
      }
    }
  return b.build();
}
