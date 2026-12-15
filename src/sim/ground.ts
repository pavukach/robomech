/**
 * Ground geometry, shared by physics (trimesh colliders) and rendering (merged meshes), so what you see is
 * exactly what you walk on. The ground is a shell of 3D Voronoi cells over bedrock, following one continuous
 * surface (heights on a raster, sampled smoothly). Rules: docs/destruction.md#terrain.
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

/**
 * World height of a cell vertex at depth `d` (0 at the surface, -shell at the bottom of the shell's own space): the
 * depth is stretched to reach the flat bedrock floor, so the ground is thicker under hills and thinner in ravines.
 */
export function cellY(g: Pick<GroundDef, "cell" | "n" | "x0" | "z0" | "h" | "shell" | "floor">, x: number, z: number, d: number): number {
  const s = heightAt(g as GroundDef, x, z);
  return s + (d / g.shell) * (s - g.floor);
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

/** across a face: another cell (>= 0), or the surface, the bedrock under the shell, the arena edge */
const TOP = -1, BOTTOM = -2, EDGE = -3;

interface Face {
  l: number;
  v: number[];
}

function topology(g: GroundDef) {
  const cells: Face[][] = g.cells.map((packed) => {
    const faces: Face[] = [];
    for (let k = 0; k < packed.length; k += 2 + packed[k + 1]) faces.push({ l: packed[k], v: Array.from(packed.subarray(k + 2, k + 2 + packed[k + 1])) });
    return faces;
  });
  const cellOf = new Map<number, number>();
  g.ids.forEach((id, c) => id >= 0 && cellOf.set(id, c));
  return { cells, cellOf };
}

const cache = new WeakMap<GroundDef, ReturnType<typeof topology>>();

/**
 * The ground shell: 3D Voronoi cells (convex in terrain-following space, mapped onto the relief here). A broken
 * cell is gone; its standing neighbours then show the faces it covered, so pits, caves and overhangs are real.
 * A face between two standing cells is never built, so the mesh is about as light as a surface.
 * Topology is shared by worlds; what is gone is private to each match and replica.
 */
export class Terrain {
  private mesh: ReturnType<typeof topology>;
  private gone = new Set<number>();

  constructor(private g: GroundDef, destroyed: Iterable<number> = []) {
    this.mesh = cache.get(g) ?? topology(g);
    cache.set(g, this.mesh);
    for (const id of destroyed) {
      const c = this.mesh.cellOf.get(id);
      if (c !== undefined) this.gone.add(c);
    }
  }

  private standing(c: number) {
    return this.g.ids[c] < 0 || !this.gone.has(c);
  }

  /** break ground cells; returns the ground pieces whose shape changed: the broken ones and their standing neighbours */
  remove(ids: Iterable<number>): Set<number> {
    const dirty = new Set<number>();
    for (const id of ids) {
      const c = this.mesh.cellOf.get(id);
      if (c === undefined || this.gone.has(c)) continue;
      this.gone.add(c);
      dirty.add(id);
      for (const f of this.mesh.cells[c]) if (f.l >= 0 && this.g.ids[f.l] >= 0 && !this.gone.has(f.l)) dirty.add(this.g.ids[f.l]);
    }
    return dirty;
  }

  private point(v: number) {
    const x = this.g.v[v * 3], z = this.g.v[v * 3 + 1];
    return [x, cellY(this.g, x, z, this.g.v[v * 3 + 2]), z];
  }

  /** faces of cell `c`, fanned around their centre (which follows the relief), wound to face along `out` */
  private faces(b: GeoBuilder, c: number, pick: (f: Face) => boolean, floor = false) {
    const all = this.mesh.cells[c];
    let mx = 0, my = 0, mz = 0, mn = 0;
    for (const f of all)
      for (const v of f.v) {
        const p = this.point(v);
        mx += p[0];
        my += p[1];
        mz += p[2];
        mn++;
      }
    mx /= mn;
    my /= mn;
    mz /= mn;
    for (const f of all) {
      if (!pick(f)) continue;
      const pts = f.v.map((v) => this.point(v));
      let cx = 0, cz = 0, cd = 0;
      for (const v of f.v) {
        cx += this.g.v[v * 3];
        cz += this.g.v[v * 3 + 1];
        cd += this.g.v[v * 3 + 2];
      }
      cx /= f.v.length;
      cz /= f.v.length;
      cd /= f.v.length;
      const centre = [cx, cellY(this.g, cx, cz, cd), cz];
      const kind = f.l === TOP ? 0 : floor ? 2 : 1;
      const want: [number, number, number] = f.l === TOP || floor ? [0, 1, 0] : f.l === BOTTOM ? [0, -1, 0] : [centre[0] - mx, centre[1] - my, centre[2] - mz];
      // fanned round the centre, which follows the relief: the face is bent over the hills, and this extra sample is
      // what keeps it on them (a fan from a corner cut long slivers across the bend: stretched shards, uneven bedrock)
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], d = pts[(i + 1) % pts.length];
        const ux = a[0] - centre[0], uy = a[1] - centre[1], uz = a[2] - centre[2];
        const vx = d[0] - centre[0], vy = d[1] - centre[1], vz = d[2] - centre[2];
        const slope = Math.hypot(uy * vz - uz * vy, ux * vy - uy * vx) / Math.max(1e-6, Math.abs(uz * vx - ux * vz));
        b.tri([centre, a, d], kind, want, slope);
      }
    }
  }

  /**
   * What is built for a piece: a standing cell's exposed faces, or, once it is gone, the bedrock floor it rested on
   * (if any). No id: the fixed perimeter cells.
   */
  geometry(id?: number) {
    const b = new GeoBuilder();
    if (id === undefined) {
      this.g.ids.forEach((pid, c) => {
        if (pid < 0) this.faces(b, c, (f) => f.l !== BOTTOM && (f.l < 0 || this.g.ids[f.l] >= 0));
      });
      return b.build();
    }
    const c = this.mesh.cellOf.get(id)!;
    if (this.gone.has(c)) this.faces(b, c, (f) => f.l === BOTTOM, true);
    else this.faces(b, c, (f) => f.l === TOP || f.l === EDGE || (f.l >= 0 && !this.standing(f.l)));
    return b.build();
  }

  /** the whole closed cell, as it stood: the chunk a break throws (cosmetic) */
  solid(id: number): GroundGeo {
    const b = new GeoBuilder();
    this.faces(b, this.mesh.cellOf.get(id)!, () => true);
    return b.build();
  }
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
