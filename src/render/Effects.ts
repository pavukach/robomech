import * as THREE from "three";
import { MECH_SCALE as S, type V3 } from "../content/mechs";
import type { WeaponDef } from "../content/weapons";

const CYL = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.5);
const SPHERE = new THREE.SphereGeometry(1, 16, 12);

interface Fading {
  obj: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  max: number;
  grow?: number;
  base?: number;
  op?: number;
}

interface Proj {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  gravity: number;
  travelled: number;
  def: WeaponDef;
  own: boolean;
}

export type Raycaster = (o: V3, dir: V3, len: number, own: boolean) => number | null;

export class Effects {
  private fading: Fading[] = [];
  private projs = new Map<string, Proj>();
  private projMats = new Map<number, THREE.MeshBasicMaterial>();
  private tmp = new THREE.Vector3();

  /** called for every explosion (debris uses it to shove fragments) */
  onExplosion: ((p: V3, radius: number) => void) | null = null;

  constructor(private scene: THREE.Scene) {}

  private basic(color: number, opacity = 1) {
    return new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
  }

  tracer(from: V3, to: V3, def: WeaponDef) {
    const len = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
    if (len < 0.01) return;
    // lasers get a thicker, longer-lived beam as the class grows; seer beams are hair-thin
    const laser = def.model === "laser";
    const thick = S * (laser ? { light: 0.07, medium: 0.11, heavy: 0.2 }[def.cls] : def.model === "seer" ? 0.03 : 0.05);
    const life = laser ? 0.12 + (def.cls === "heavy" ? 0.12 : 0) : 0.07;
    const mat = this.basic(def.color, 0.9);
    const m = new THREE.Mesh(CYL, mat);
    m.position.set(from[0], from[1], from[2]);
    m.lookAt(to[0], to[1], to[2]);
    m.scale.set(thick, thick, len);
    this.scene.add(m);
    this.fading.push({ obj: m, mat, life, max: life, op: 0.9 });
    this.flash(from, def.color, 0.35 * S + thick * 2, 0.06);
    if (!laser) this.flash(to, 0xffd9a0, 0.3 * S, 0.1);
  }

  flash(p: V3, color: number, size: number, life: number) {
    const mat = this.basic(color, 1);
    const m = new THREE.Mesh(SPHERE, mat);
    m.position.set(p[0], p[1], p[2]);
    m.scale.setScalar(size);
    this.scene.add(m);
    this.fading.push({ obj: m, mat, life, max: life });
  }

  explosion(p: V3, radius: number, color: number) {
    this.onExplosion?.(p, radius);
    const mat = this.basic(color, 0.7);
    const m = new THREE.Mesh(SPHERE, mat);
    m.position.set(p[0], p[1], p[2]);
    m.scale.setScalar(radius * 0.3);
    this.scene.add(m);
    this.fading.push({ obj: m, mat, life: 0.4, max: 0.4, grow: radius, base: radius * 0.3, op: 0.7 });
    this.flash(p, 0xffffff, radius * 0.4, 0.12);
  }

  spawnProjectile(id: string, origin: V3, dir: V3, def: WeaponDef, own: boolean) {
    if (this.projs.has(id)) return;
    let mat = this.projMats.get(def.color);
    if (!mat) {
      mat = this.basic(def.color, 1);
      this.projMats.set(def.color, mat);
    }
    const mesh = new THREE.Mesh(CYL, mat);
    const r = def.projSize ?? 0.16 * S;
    mesh.scale.set(r, r, (def.model === "plasma" ? 1.2 : 2.2) * S);
    const speed = def.projectileSpeed ?? 100;
    const p: Proj = {
      mesh,
      pos: new THREE.Vector3(...origin),
      vel: new THREE.Vector3(dir[0] * speed, dir[1] * speed, dir[2] * speed),
      gravity: def.gravity ?? 0,
      travelled: 0,
      def,
      own,
    };
    mesh.position.copy(p.pos);
    this.scene.add(mesh);
    this.projs.set(id, p);
    this.flash(origin, def.color, 0.5 * S, 0.06);
  }

  update(dt: number, ray: Raycaster) {
    for (let i = this.fading.length - 1; i >= 0; i--) {
      const f = this.fading[i];
      f.life -= dt;
      const k = Math.max(0, f.life / f.max);
      f.mat.opacity = k * (f.op ?? 1);
      if (f.grow) f.obj.scale.setScalar(f.base! + (f.grow - f.base!) * (1 - k * k));
      if (f.life <= 0) {
        f.obj.removeFromParent();
        f.mat.dispose();
        this.fading.splice(i, 1);
      }
    }
    for (const [id, p] of this.projs) {
      p.vel.y -= p.gravity * dt;
      const step = this.tmp.copy(p.vel).multiplyScalar(dt);
      const len = step.length();
      const dir: V3 = [step.x / len, step.y / len, step.z / len];
      const hit = ray([p.pos.x, p.pos.y, p.pos.z], dir, len, p.own);
      if (hit !== null) {
        const at: V3 = [p.pos.x + dir[0] * hit, p.pos.y + dir[1] * hit, p.pos.z + dir[2] * hit];
        this.explosion(at, p.def.splash ?? 1.2 * S, p.def.color);
        this.removeProj(id);
        continue;
      }
      p.pos.add(step);
      p.travelled += len;
      p.mesh.position.copy(p.pos);
      p.mesh.lookAt(this.tmp.copy(p.pos).add(p.vel));
      if (p.travelled > p.def.range) this.removeProj(id);
    }
  }

  private removeProj(id: string) {
    const p = this.projs.get(id);
    if (!p) return;
    p.mesh.removeFromParent();
    this.projs.delete(id);
  }

  dispose() {
    for (const f of this.fading) {
      f.obj.removeFromParent();
      f.mat.dispose();
    }
    for (const id of [...this.projs.keys()]) this.removeProj(id);
    for (const m of this.projMats.values()) m.dispose();
    this.fading = [];
  }
}
