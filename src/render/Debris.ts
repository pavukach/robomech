/**
 * Client-only fragments of shards. Each client spawns its own (they are not synced). They are not physics bodies:
 * each is thrown out by the break like a small explosion, flies under gravity, spinning, falls through the ground
 * (they collide with nothing) and is gone once fully under it. Rules: docs/destruction.md.
 *
 * All fragments are one mesh (one draw call): a preallocated buffer whose positions are rewritten each frame from
 * every fragment's position and spin; colours and indices are rewritten only when fragments come or go.
 */
import * as THREE from "three";
import { DESTRUCTION, GAME } from "../content/data";
import type { ColoredShard } from "./MapRender";
import { MECH_SCALE as K, type V3 } from "../content/mechs";
import { Q_STATIC, RAPIER } from "../sim/physics";
import { Q } from "../core/quality";

const CFG = DESTRUCTION.debris;
/** fragment cap: the data's, lowered on the low render tier */
const MAX = Math.min(CFG.max, Q.debris);
/** buffer budget: when a new fragment would not fit, the oldest go first */
const MAX_VERTS = MAX * 128;
const MAX_IDX = MAX_VERTS * 4;
/** a falling fragment re-reads the ground under it every this many frames (staggered across fragments) */
const PROBE_EVERY = 6;

interface Frag {
  /** vertices relative to its centre, their colours, and its triangles (local vertex numbers) */
  rel: Float32Array;
  col: Float32Array;
  idx: Uint32Array;
  p: THREE.Vector3;
  q: THREE.Quaternion;
  v: THREE.Vector3;
  /** spin axis * rad/s */
  w: THREE.Vector3;
  /** ground surface under it (last probe), and how far its farthest corner sits from its centre */
  floor: number;
  size: number;
  /** seconds left at most */
  life: number;
}

const _q = new THREE.Quaternion();
const _a = new THREE.Vector3();

export class Debris {
  /** one ray reused for every floor lookup (made here, not at module load: the physics engine loads later) */
  private ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  private frags: Frag[] = [];
  private frame = 0;
  private verts = 0;
  private tris = 0;
  /** fragments came or went: colours and indices need rewriting */
  private dirty = false;
  private mat = new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true, vertexColors: true });
  private posAttr = new THREE.BufferAttribute(new Float32Array(MAX_VERTS * 3), 3).setUsage(THREE.DynamicDrawUsage);
  private colAttr = new THREE.BufferAttribute(new Float32Array(MAX_VERTS * 3), 3).setUsage(THREE.DynamicDrawUsage);
  private idxAttr = new THREE.BufferAttribute(new Uint32Array(MAX_IDX), 1).setUsage(THREE.DynamicDrawUsage);
  private geo = new THREE.BufferGeometry();
  private mesh: THREE.Mesh;

  constructor(
    scene: THREE.Scene,
    private world: RAPIER.World,
  ) {
    this.geo.setAttribute("position", this.posAttr);
    this.geo.setAttribute("color", this.colAttr);
    this.geo.setIndex(this.idxAttr);
    this.geo.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    // spread over the map and moving every frame: no bounds to cull by
    this.mesh.frustumCulled = false;
    // no shadows cast: the shadow pass would redraw them all
    this.mesh.receiveShadow = true;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** the top surface under a point, read from well above it (so a fragment already inside the ground still finds it) */
  private floorAt(x: number, y: number, z: number): number {
    const top = y + 60;
    this.ray.origin.x = x;
    this.ray.origin.y = top;
    this.ray.origin.z = z;
    const hit = this.world.castRay(this.ray, 400, true, undefined, Q_STATIC);
    return hit ? top - hit.timeOfImpact : -Infinity;
  }

  /** a break: every piece starts exactly where it stood and is thrown out from `origin` like a small explosion */
  shards(list: ColoredShard[], origin: V3) {
    for (let s = 0; s < list.length && s < MAX; s++) {
      const { geo, col } = list[s];
      const n = geo.pos.length / 3;
      if (!n || n > MAX_VERTS || geo.idx.length > MAX_IDX) continue;
      while (this.verts + n > MAX_VERTS || this.tris + geo.idx.length > MAX_IDX) this.remove(0);
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (let i = 0; i < n; i++) {
        cx += geo.pos[i * 3];
        cy += geo.pos[i * 3 + 1];
        cz += geo.pos[i * 3 + 2];
      }
      cx /= n;
      cy /= n;
      cz /= n;
      const rel = new Float32Array(geo.pos.length);
      let size = 0;
      for (let i = 0; i < n; i++) {
        rel[i * 3] = geo.pos[i * 3] - cx;
        rel[i * 3 + 1] = geo.pos[i * 3 + 1] - cy;
        rel[i * 3 + 2] = geo.pos[i * 3 + 2] - cz;
        size = Math.max(size, Math.hypot(rel[i * 3], rel[i * 3 + 1], rel[i * 3 + 2]));
      }
      // away from the hit, mostly up, harder the closer it was
      let dx = cx - origin[0];
      let dy = cy - origin[1];
      let dz = cz - origin[2];
      const dl = Math.hypot(dx, dy, dz) || 1;
      dx /= dl;
      dy /= dl;
      dz /= dl;
      const k = (CFG.speed * (0.6 + Math.random() * 0.8)) / (1 + (dl * 0.15) / K);
      const kick = CFG.kick * (0.5 + Math.random() * 0.8);
      const v = new THREE.Vector3(
        dx * (k + kick) + (Math.random() - 0.5) * 4 * K,
        Math.max(0, dy) * k + kick + (2 + Math.random() * 4) * K,
        dz * (k + kick) + (Math.random() - 0.5) * 4 * K,
      );
      const w = new THREE.Vector3(Math.random() * 8 - 4, Math.random() * 8 - 4, Math.random() * 8 - 4);
      this.frags.push({
        rel,
        col,
        idx: geo.idx,
        p: new THREE.Vector3(cx, cy, cz),
        q: new THREE.Quaternion(),
        v,
        w,
        floor: this.floorAt(cx, cy, cz),
        size,
        life: CFG.life,
      });
      this.verts += n;
      this.tris += geo.idx.length;
      this.dirty = true;
    }
    while (this.frags.length > MAX) this.remove(0);
    this.write();
  }

  /** throw fragments away from an explosion */
  push(at: V3, radius: number) {
    const r = Math.max(2 * K, radius * 2);
    for (const f of this.frags) {
      const p = f.p;
      const dx = p.x - at[0];
      const dy = p.y - at[1];
      const dz = p.z - at[2];
      const d = Math.hypot(dx, dy, dz);
      if (d >= r) continue;
      const k = (CFG.push * (1 - d / r)) / (d || 1);
      f.v.x += dx * k;
      f.v.y += Math.abs(dy) * k + CFG.push * 0.5 * (1 - d / r);
      f.v.z += dz * k;
    }
  }

  /** fly, spin, fall straight through the ground (nothing stops them) and go once fully under it */
  update(dt: number) {
    this.frame++;
    const gdt = GAME.gravity * dt;
    for (let i = this.frags.length - 1; i >= 0; i--) {
      const f = this.frags[i];
      const p = f.p;
      f.v.y -= gdt;
      p.addScaledVector(f.v, dt);
      const spin = f.w.length();
      if (spin > 1e-3) f.q.premultiply(_q.setFromAxisAngle(_a.copy(f.w).divideScalar(spin), spin * dt));
      if ((this.frame + i) % PROBE_EVERY === 0) f.floor = this.floorAt(p.x, p.y, p.z);
      f.life -= dt;
      if (f.life <= 0 || (f.v.y < 0 && p.y + f.size < f.floor)) this.remove(i);
    }
    this.write();
  }

  /** pack every fragment into the shared buffer: positions always, colours and indices when the set changed */
  private write() {
    const frags = this.frags;
    this.mesh.visible = frags.length > 0;
    if (!frags.length) {
      this.dirty = false;
      return;
    }
    const pos = this.posAttr.array as Float32Array;
    let o = 0;
    for (const f of frags) {
      const { x, y, z, w } = f.q;
      // rotation matrix of the quaternion
      const x2 = x + x, y2 = y + y, z2 = z + z;
      const xx = x * x2, xy = x * y2, xz = x * z2;
      const yy = y * y2, yz = y * z2, zz = z * z2;
      const wx = w * x2, wy = w * y2, wz = w * z2;
      const m00 = 1 - (yy + zz), m01 = xy - wz, m02 = xz + wy;
      const m10 = xy + wz, m11 = 1 - (xx + zz), m12 = yz - wx;
      const m20 = xz - wy, m21 = yz + wx, m22 = 1 - (xx + yy);
      const px = f.p.x, py = f.p.y, pz = f.p.z;
      const rel = f.rel;
      for (let i = 0; i < rel.length; i += 3) {
        const rx = rel[i], ry = rel[i + 1], rz = rel[i + 2];
        pos[o++] = m00 * rx + m01 * ry + m02 * rz + px;
        pos[o++] = m10 * rx + m11 * ry + m12 * rz + py;
        pos[o++] = m20 * rx + m21 * ry + m22 * rz + pz;
      }
    }
    this.posAttr.clearUpdateRanges();
    this.posAttr.addUpdateRange(0, o);
    this.posAttr.needsUpdate = true;
    if (!this.dirty) return;
    this.dirty = false;
    const col = this.colAttr.array as Float32Array;
    const idx = this.idxAttr.array as Uint32Array;
    let base = 0;
    let t = 0;
    for (const f of frags) {
      col.set(f.col, base * 3);
      for (let i = 0; i < f.idx.length; i++) idx[t++] = f.idx[i] + base;
      base += f.rel.length / 3;
    }
    this.colAttr.clearUpdateRanges();
    this.colAttr.addUpdateRange(0, base * 3);
    this.colAttr.needsUpdate = true;
    this.idxAttr.clearUpdateRanges();
    this.idxAttr.addUpdateRange(0, t);
    this.idxAttr.needsUpdate = true;
    this.geo.setDrawRange(0, t);
  }

  private remove(i: number) {
    const f = this.frags[i];
    this.verts -= f.rel.length / 3;
    this.tris -= f.idx.length;
    this.frags.splice(i, 1);
    this.dirty = true;
  }

  dispose() {
    this.frags.length = 0;
    this.mesh.removeFromParent();
    this.geo.dispose();
    this.mat.dispose();
  }
}
