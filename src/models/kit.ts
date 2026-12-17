/**
 * Low-poly modelling kit. Models are code: a model is a function that calls these
 * primitives, and the result is merged into one flat-shaded geometry per material.
 * Spec and style rules: docs/models.md.
 */
import * as THREE from "three";
import { ConvexGeometry } from "three/examples/jsm/geometries/ConvexGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export type V3 = [number, number, number];

/** Material slots. The model picks a slot; the renderer decides the actual colour. */
export type Mat =
  | "body" // chassis paint
  | "dark" // frame, joints, recesses
  | "metal" // bare metal: barrels, pistons
  | "accent" // player / team colour
  | "glass" // cockpit glass
  | "jet" // nozzle mouths: dark when cold, glowing as the ability heats them
  | "glow"; // weapon colour, emissive

export interface Place {
  /** centre (block, hull origin) */
  at?: V3;
  /** Euler XYZ rotation in radians, applied around `at` */
  rot?: V3;
  /** also add a copy mirrored across x = 0 */
  mirror?: boolean;
}

export interface BlockOpts extends Place {
  /** top face scale: one number, or [x, z] */
  taper?: number | [number, number];
  /** top face offset [x, z] */
  shift?: [number, number];
  /** chamfer size on every edge */
  bevel?: number;
}

export interface RodOpts {
  /** number of sides (default 6) */
  sides?: number;
  /** radius at the `b` end (default: same as `r`), 0 makes a cone */
  r2?: number;
  /** rotation around the rod axis in radians (default: a flat face on top) */
  spin?: number;
  mirror?: boolean;
}

const Y_UP = new THREE.Vector3(0, 1, 0);

export class Parts {
  private geos = new Map<Mat, THREE.BufferGeometry[]>();

  /** Box of full size [w, h, d], optionally tapered and chamfered. */
  block(mat: Mat, size: V3, o: BlockOpts = {}): this {
    const [w, h, d] = [size[0] / 2, size[1] / 2, size[2] / 2];
    const t = o.taper ?? 1;
    const [tx, tz] = typeof t === "number" ? [t, t] : t;
    const [sx, sz] = o.shift ?? [0, 0];
    const b = Math.min(o.bevel ?? 0, w * 0.9, h * 0.9, d * 0.9);
    const pts: V3[] = [];
    for (const y of [-1, 1]) {
      const top = y > 0;
      const kx = top ? tx : 1;
      const kz = top ? tz : 1;
      const ox = top ? sx : 0;
      const oz = top ? sz : 0;
      for (const x of [-1, 1])
        for (const z of [-1, 1]) {
          const px = (v: number) => x * v * kx + ox;
          const pz = (v: number) => z * v * kz + oz;
          if (b <= 0) pts.push([px(w), y * h, pz(d)]);
          else {
            pts.push([px(w), y * (h - b), pz(d - b)]);
            pts.push([px(w - b), y * h, pz(d - b)]);
            pts.push([px(w - b), y * (h - b), pz(d)]);
          }
        }
    }
    return this.hull(mat, pts, o);
  }

  /**
   * Stripe around a block made with the same `size` and `o`: the slice from height
   * fraction `f0` to `f1` (0 = bottom, 1 = top), grown outwards by `grow`.
   */
  band(mat: Mat, size: V3, o: BlockOpts, f0: number, f1: number, grow: number): this {
    const t = o.taper ?? 1;
    const [tx, tz] = typeof t === "number" ? [t, t] : t;
    const [sx, sz] = o.shift ?? [0, 0];
    const wAt = (f: number) => size[0] * (1 + (tx - 1) * f) + grow * 2;
    const dAt = (f: number) => size[2] * (1 + (tz - 1) * f) + grow * 2;
    const h = (f1 - f0) * size[1];
    const off = new THREE.Vector3(sx * f0, -size[1] / 2 + size[1] * f0 + h / 2, sz * f0);
    if (o.rot) off.applyEuler(new THREE.Euler(...o.rot));
    const at = o.at ?? [0, 0, 0];
    return this.block(mat, [wAt(f0), h, dAt(f0)], {
      at: [at[0] + off.x, at[1] + off.y, at[2] + off.z],
      rot: o.rot,
      mirror: o.mirror,
      taper: [wAt(f1) / wAt(f0), dAt(f1) / dAt(f0)],
      shift: [sx * (f1 - f0), sz * (f1 - f0)],
      bevel: o.bevel,
    });
  }

  /** Convex hull of points (local to `at` / `rot`). The most general shape. */
  hull(mat: Mat, pts: V3[], o: Place = {}): this {
    const g = new ConvexGeometry(pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
    return this.put(mat, place(g, o), o.mirror);
  }

  /** Prism from point a to point b (barrels, pistons, joints, antennae). */
  rod(mat: Mat, r: number, a: V3, b: V3, o: RodOpts = {}): this {
    const sides = o.sides ?? 6;
    const va = new THREE.Vector3(...a);
    const dir = new THREE.Vector3(...b).sub(va);
    const len = dir.length();
    if (len < 1e-6) return this;
    const g = new THREE.CylinderGeometry(o.r2 ?? r, r, len, sides, 1, false);
    g.rotateY(o.spin ?? Math.PI / sides);
    g.translate(0, len / 2, 0);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y_UP, dir.normalize()));
    g.translate(va.x, va.y, va.z);
    return this.put(mat, g, o.mirror);
  }

  /** Flat plate through four points (in order around the quad), `t` thick, centred on them. */
  panel(mat: Mat, quad: [V3, V3, V3, V3], t: number, o: Place & { inset?: number } = {}): this {
    const v = quad.map((p) => new THREE.Vector3(...p));
    const c = v.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(0.25);
    const k = 1 - (o.inset ?? 0);
    const n = new THREE.Vector3()
      .subVectors(v[1], v[0])
      .cross(new THREE.Vector3().subVectors(v[3], v[0]))
      .normalize()
      .multiplyScalar(t / 2);
    const pts: V3[] = [];
    for (const p of v) {
      const q = p.clone().sub(c).multiplyScalar(k).add(c);
      for (const s of [1, -1]) pts.push([q.x + n.x * s, q.y + n.y * s, q.z + n.z * s]);
    }
    return this.hull(mat, pts, o);
  }

  /** Add everything from another Parts, moved by `o`. */
  include(other: Parts, o: Place = {}): this {
    for (const [mat, list] of other.geos) for (const g of list) this.put(mat, place(g.clone(), o), o.mirror);
    return this;
  }

  /** One merged geometry per material. */
  build(mirrored = false): [Mat, THREE.BufferGeometry][] {
    const out: [Mat, THREE.BufferGeometry][] = [];
    for (const [mat, list] of this.geos) {
      const g = mergeGeometries(list.map((x) => (mirrored ? mirrorX(x) : x)));
      if (g) out.push([mat, g]);
    }
    return out;
  }

  private put(mat: Mat, g: THREE.BufferGeometry, mirror?: boolean): this {
    const flat = clean(g);
    let list = this.geos.get(mat);
    if (!list) this.geos.set(mat, (list = []));
    list.push(flat);
    if (mirror) list.push(mirrorX(flat));
    return this;
  }
}

function place(g: THREE.BufferGeometry, o: Place): THREE.BufferGeometry {
  if (o.rot) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...o.rot)));
  if (o.at) g.translate(...o.at);
  return g;
}

/** non-indexed, position + flat normal only (so every part merges with every other) */
function clean(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const n = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(n.attributes)) if (k !== "position") n.deleteAttribute(k);
  n.computeVertexNormals();
  return n;
}

/** copy mirrored across x = 0, with the triangle winding fixed */
function mirrorX(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const m = g.clone();
  const p = m.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i += 3) {
    const ax = p.getX(i + 1), ay = p.getY(i + 1), az = p.getZ(i + 1);
    p.setXYZ(i + 1, -p.getX(i + 2), p.getY(i + 2), p.getZ(i + 2));
    p.setXYZ(i + 2, -ax, ay, az);
    p.setX(i, -p.getX(i));
  }
  m.computeVertexNormals();
  return m;
}
