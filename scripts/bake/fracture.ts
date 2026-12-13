/** Convex Voronoi cells clipped to an architectural part or a faceted prop. */
import { rng } from "../../src/core/rng";

type V = [number, number, number];
/** convex polyhedron as faces; each face a polygon wound counter-clockwise seen from outside */
type Poly = V[][];

const EPS = 1e-7;

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function cube(): Poly {
  const h = 0.5;
  const p = (x: number, y: number, z: number): V => [x * h, y * h, z * h];
  return [
    [p(1, -1, -1), p(1, 1, -1), p(1, 1, 1), p(1, -1, 1)], // +x
    [p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1)], // -x
    [p(-1, 1, -1), p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1)], // +y
    [p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1)], // -y
    [p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)], // +z
    [p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1), p(1, -1, -1)], // -z
  ];
}

/** keep the part with dot(n, x) <= d */
function clip(poly: Poly, n: V, d: number): Poly {
  const out: Poly = [];
  const cap: V[] = [];
  for (const face of poly) {
    const res: V[] = [];
    for (let i = 0; i < face.length; i++) {
      const a = face[i];
      const b = face[(i + 1) % face.length];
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
    if (res.length >= 3) out.push(res);
  }
  // cap face on the cutting plane
  const uniq: V[] = [];
  for (const p of cap) if (!uniq.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 1e-6)) uniq.push(p);
  if (uniq.length >= 3) {
    const c: V = [0, 0, 0];
    for (const p of uniq) for (let i = 0; i < 3; i++) c[i] += p[i] / uniq.length;
    const u0 = sub(uniq[0], c);
    const ul = Math.hypot(...u0);
    const u: V = [u0[0] / ul, u0[1] / ul, u0[2] / ul];
    const v = cross(n, u);
    uniq.sort((a, b) => Math.atan2(dot(sub(a, c), v), dot(sub(a, c), u)) - Math.atan2(dot(sub(b, c), v), dot(sub(b, c), u)));
    // counter-clockwise around +n seen from outside (n points out of the kept part)
    out.push(uniq);
  }
  return out;
}

export function fracture(size: V, spacing: number, seed: number, shape: "rock" | "wood" | "wall"): Poly[] {
  const r = rng(seed);
  let solid = cube().map(face => face.map(v => v.map((a, i) => a * size[i]) as V));
  if (shape !== "wall") {
    // Bevel corners; foliage tapers more sharply than stems or stone.
    const taper = shape === "wood" && size[0] > size[1] * 0.55 ? 0.85 : 0.18;
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      const n: V = [Math.cos(a) / size[0], taper / size[1], Math.sin(a) / size[2]];
      solid = clip(solid, n, 0.5 + r() * 0.07);
      if (shape === "rock") solid = clip(solid, [n[0], -0.5 / size[1], n[2]], 0.6);
    }
  }
  const counts = size.map(s => Math.max(1, Math.ceil(s / spacing)));
  if (counts.every(n => n === 1)) counts[size.indexOf(Math.max(...size))] = 2;
  const sites: V[] = [];
  for (let x = 0; x < counts[0]; x++)
    for (let y = 0; y < counts[1]; y++)
      for (let z = 0; z < counts[2]; z++)
        sites.push([x, y, z].map((k, i) => ((k + 0.15 + r() * 0.7) / counts[i] - 0.5) * size[i]) as V);
  return sites.map(a => {
    let cell = solid;
    for (const b of sites) {
      if (a === b) continue;
      cell = clip(cell, sub(b, a), (dot(b, b) - dot(a, a)) / 2);
      if (!cell.length) break;
    }
    return cell;
  }).filter(cell => cell.length >= 4);
}
