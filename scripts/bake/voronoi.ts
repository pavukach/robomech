/**
 * Ground cells: a 3D Voronoi partition of the ground shell, computed in terrain-following space
 * (x, z, depth below the surface), where every cell is a convex polyhedron. The game maps it onto the relief
 * at load (src/sim/ground.ts). Each face remembers what lies across it. Rules: docs/destruction.md#terrain.
 */
export type V = [number, number, number];

/** across a face: another cell (index >= 0), or the surface, the shell bottom, the arena edge */
export const TOP = -1, BOTTOM = -2, EDGE = -3;

export interface Face {
  v: V[];
  l: number;
}

const EPS = 1e-7;
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** keep the part with dot(n, x) <= d; the new cap face belongs to `label` */
function clip(cell: Face[], n: V, d: number, label: number): Face[] {
  const out: Face[] = [];
  const cap: V[] = [];
  for (const face of cell) {
    const res: V[] = [];
    for (let i = 0; i < face.v.length; i++) {
      const a = face.v[i];
      const b = face.v[(i + 1) % face.v.length];
      const da = dot(n, a) - d;
      const db = dot(n, b) - d;
      if (da <= EPS) res.push(a);
      if ((da < -EPS && db > EPS) || (da > EPS && db < -EPS)) {
        const t = da / (da - db);
        const p: V = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
        res.push(p);
        cap.push(p);
      } else if (Math.abs(da) <= EPS) cap.push(a);
    }
    if (res.length >= 3) out.push({ v: res, l: face.l });
  }
  const uniq: V[] = [];
  for (const p of cap) if (!uniq.some((q) => Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) < 1e-6)) uniq.push(p);
  if (uniq.length >= 3) {
    const c: V = [0, 0, 0];
    for (const p of uniq) for (let i = 0; i < 3; i++) c[i] += p[i] / uniq.length;
    const u = sub(uniq[0], c);
    const v = cross(n, u);
    const ang = (p: V) => Math.atan2(dot(sub(p, c), v), dot(sub(p, c), u));
    uniq.sort((a, b) => ang(a) - ang(b));
    out.push({ v: uniq, l: label });
  }
  return out;
}

/**
 * Cells of `sites` (a jittered grid of `sn` × `sn` columns; column c holds sites colStart[c] .. colStart[c + 1] - 1,
 * columns may hold different numbers of layers) inside the box [-half, half]² × [-shell, 0].
 */
export function shellCells(sites: V[], sn: number, colStart: number[], half: number, shell: number): Face[][] {
  const box = (): Face[] => {
    const p = (x: number, y: number, z: number): V => [x * half, y === 1 ? 0 : -shell, z * half];
    return [
      { l: EDGE, v: [p(1, -1, -1), p(1, 1, -1), p(1, 1, 1), p(1, -1, 1)] },
      { l: EDGE, v: [p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1)] },
      { l: TOP, v: [p(-1, 1, -1), p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1)] },
      { l: BOTTOM, v: [p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1)] },
      { l: EDGE, v: [p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)] },
      { l: EDGE, v: [p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1), p(1, -1, -1)] },
    ];
  };
  const colOf: number[] = [];
  for (let c = 0; c + 1 < colStart.length; c++) for (let i = colStart[c]; i < colStart[c + 1]; i++) colOf[i] = c;
  return sites.map((a, i) => {
    const col = colOf[i];
    const gx = col % sn;
    const gz = Math.floor(col / sn);
    const near: number[] = [];
    for (let dz = -2; dz <= 2; dz++)
      for (let dx = -2; dx <= 2; dx++) {
        const x = gx + dx, z = gz + dz;
        if (x < 0 || z < 0 || x >= sn || z >= sn) continue;
        const c = z * sn + x;
        for (let j = colStart[c]; j < colStart[c + 1]; j++) if (j !== i) near.push(j);
      }
    const d2 = (j: number) => dot(sub(sites[j], a), sub(sites[j], a));
    near.sort((p, q) => d2(p) - d2(q));
    let cell = box();
    for (const j of near) {
      // a site further than twice the cell's reach cannot cut it
      let reach = 0;
      for (const f of cell) for (const v of f.v) reach = Math.max(reach, dot(sub(v, a), sub(v, a)));
      if (d2(j) > 4 * reach + 1e-6) break;
      const b = sites[j];
      cell = clip(cell, sub(b, a), (dot(b, b) - dot(a, a)) / 2, j);
      if (!cell.length) break;
    }
    return cell;
  });
}
