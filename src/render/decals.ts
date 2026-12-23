/**
 * Decals (docs/cosmetics.md): drawn by code on a small canvas, laid on the model at fixed places. The spot is found on
 * the body geometry by rays from outside, so it follows the model when that changes.
 */
import * as THREE from "three";
import { DecalGeometry } from "three/examples/jsm/geometries/DecalGeometry.js";
import type { Decal, DecalPlace, DecalShape } from "../content/cosmetics";

const S = 128;
type Ctx = CanvasRenderingContext2D;

const poly = (g: Ctx, pts: [number, number][]) => {
  g.beginPath();
  pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  g.fill();
};
const disc = (g: Ctx, x: number, y: number, r: number) => {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
};
const ring = (g: Ctx, r: number, w: number) => {
  g.lineWidth = w;
  g.beginPath();
  g.arc(64, 64, r, 0, Math.PI * 2);
  g.stroke();
};
/** cut a hole in what is drawn so far */
const cut = (g: Ctx, fn: () => void) => {
  g.globalCompositeOperation = "destination-out";
  fn();
  g.globalCompositeOperation = "source-over";
};
const star = (r: number): [number, number][] =>
  Array.from({ length: 10 }, (_, i) => {
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    const k = i % 2 ? r * 0.4 : r;
    return [64 + Math.cos(a) * k, 66 + Math.sin(a) * k];
  });

const SHAPES: Record<DecalShape, (g: Ctx) => void> = {
  star: (g) => poly(g, star(58)),
  roundel: (g) => {
    ring(g, 50, 12);
    disc(g, 64, 64, 24);
  },
  chevrons: (g) => {
    for (const y of [14, 46, 78]) poly(g, [[14, y + 28], [64, y], [114, y + 28], [114, y + 44], [64, y + 16], [14, y + 44]]);
  },
  bolt: (g) => poly(g, [[76, 4], [26, 74], [58, 74], [46, 124], [102, 50], [68, 50]]),
  ace: (g) => {
    poly(g, [[64, 6], [106, 62], [22, 62]]);
    disc(g, 42, 74, 25);
    disc(g, 86, 74, 25);
    poly(g, [[64, 70], [84, 122], [44, 122]]);
  },
  seven: (g) => {
    g.font = "bold 92px monospace";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText("07", 64, 68, 120);
  },
  target: (g) => {
    ring(g, 44, 8);
    disc(g, 64, 64, 9);
    for (const [x, y, w, h] of [[60, 2, 8, 34], [60, 92, 8, 34], [2, 60, 34, 8], [92, 60, 34, 8]]) g.fillRect(x, y, w, h);
  },
  skull: (g) => {
    disc(g, 64, 52, 44);
    g.fillRect(40, 80, 48, 36);
    cut(g, () => {
      disc(g, 46, 56, 12);
      disc(g, 82, 56, 12);
      poly(g, [[64, 68], [72, 84], [56, 84]]);
      for (const x of [50, 62, 74]) g.fillRect(x, 98, 4, 18);
    });
  },
};

const textures = new Map<DecalShape, THREE.CanvasTexture>();

function texture(shape: DecalShape): THREE.CanvasTexture {
  let t = textures.get(shape);
  if (t) return t;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const g = c.getContext("2d")!;
  g.fillStyle = g.strokeStyle = "#fff";
  SHAPES[shape](g);
  t = new THREE.CanvasTexture(c);
  t.anisotropy = 4;
  textures.set(shape, t);
  return t;
}

export function decalMaterial(d: Decal): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: d.color,
    map: texture(d.shape),
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    roughness: 0.7,
    metalness: 0.1,
  });
}

/** the side of the part a place looks at */
const FACING: Record<DecalPlace, THREE.Vector3> = {
  chest: new THREE.Vector3(0, 0, 1),
  back: new THREE.Vector3(0, 0, -1),
  larm: new THREE.Vector3(1, 0, 0),
  rarm: new THREE.Vector3(-1, 0, 0),
};
const UP = new THREE.Vector3(0, 1, 0);

/** decal sizes to try, as shares of the part's smaller half extent: the largest that has a clear spot wins */
const SIZES = [0.95, 0.75, 0.6, 0.45, 0.35];
/** points of the decal (half sizes) that must land on the same surface */
const EDGE = [-0.45, 0, 0.45].flatMap((a) => [-0.45, 0, 0.45].map((b) => [a, b])).filter(([a, b]) => a || b);

/**
 * The decal's shape on a part: `solid` is everything it can lie on (whatever material: a back is mostly dark packs),
 * `glass` what it must keep off. Rays from the side it faces look for the flattest clear spot near the middle. The
 * chest prefers its left, clear of visors and chest guns.
 */
export function decalGeometry(solid: THREE.BufferGeometry, glass: THREE.BufferGeometry | null, place: DecalPlace): THREE.BufferGeometry | null {
  const mat = new THREE.MeshBasicMaterial();
  const mesh = new THREE.Mesh(solid, mat);
  const targets = glass ? [mesh, new THREE.Mesh(glass, mat)] : [mesh];
  solid.computeBoundingBox();
  const box = solid.boundingBox!;
  const c = box.getCenter(new THREE.Vector3());
  const half = box.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  const dir = FACING[place];
  const back = dir.clone().negate();
  const across = new THREE.Vector3().crossVectors(UP, dir); // the viewer's right
  const hw = Math.abs(across.x) * half.x + Math.abs(across.z) * half.z;
  const ray = new THREE.Raycaster();
  const from = new THREE.Vector3();
  const cast = (u: number, v: number) => {
    from.copy(c).addScaledVector(across, u).addScaledVector(UP, v).addScaledVector(dir, 50);
    ray.set(from, back);
    const hit = ray.intersectObjects(targets, false)[0];
    return hit?.object === mesh && hit.face ? hit : null;
  };
  let best = null as { at: THREE.Vector3; n: THREE.Vector3; size: number; score: number } | null;
  const N = 5;
  for (const k of SIZES) {
    const size = Math.min(hw, half.y) * k;
    for (let i = -N; i <= N; i++)
      for (let j = -N; j <= N; j++) {
        const u = (i / N) * hw * 0.85;
        const v = (j / N) * half.y * 0.85;
        const hit = cast(u, v);
        if (!hit) continue;
        const n = hit.face!.normal;
        const facing = n.dot(dir);
        if (facing < 0.5) continue;
        // how much of the decal lies in the plane of the spot
        let room = 0;
        for (const [a, b] of EDGE) {
          const h = cast(u + a * size, v + b * size);
          if (h && h.face!.normal.dot(n) > 0.98 && Math.abs(n.dot(h.point.sub(hit.point))) < size * 0.06) room++;
        }
        const want = place === "chest" ? 0.35 : 0;
        const score = room * 2 + facing - Math.abs(u / hw - want) - Math.abs(v / half.y - 0.1);
        if (!best || score > best.score) best = { at: hit.point.clone(), n: n.clone(), size, score };
      }
    if (best && best.score >= EDGE.length * 2 - 2) break; // all of it fits
  }
  mat.dispose();
  if (!best) return null;
  const turn = new THREE.Euler().setFromRotationMatrix(new THREE.Matrix4().lookAt(best.n, new THREE.Vector3(), UP));
  const g = new DecalGeometry(mesh, best.at, turn, new THREE.Vector3(best.size, best.size, best.size * 0.3));
  return g.attributes.position?.count ? g : null;
}
