import * as THREE from "three";
import { MECH_SCALE as S, type V3 } from "../content/mechs";
import { falloff, type WeaponDef, type WeaponModel } from "../content/weapons";
import { flightLimit, steer, type Missile } from "../sim/lock";

const CYL = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.5);
const SPHERE = new THREE.SphereGeometry(1, 16, 12);
/** a tracer that ran out to max range: full for the first half, fading to nothing at its end (vertex colours, additive) */
const CYL_FADE = (() => {
  const g = new THREE.CylinderGeometry(1, 1, 1, 6, 4, true).rotateX(Math.PI / 2).translate(0, 0, 0.5);
  const pos = g.getAttribute("position");
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) col.fill(Math.min(1, (1 - pos.getZ(i)) * 2), i * 3, i * 3 + 3);
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return g;
})();

/** impact size and brightness from the damage multiplier at that distance: full damage reads big and bright */
/** weapons whose hitscan shots draw as beams (the laser family and EZ-D's drain beam) */
const BEAMS = new Set<WeaponModel>(["laser", "laserMx", "laserHx", "laserHy", "leech"]);
const impactSize = (mul: number) => 0.35 + 0.65 * mul;
const impactBright = (mul: number) => 0.3 + 0.7 * mul;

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
  /** seconds it is behind where it really is (drawn late, from a gun on the delayed timeline): it flies faster until caught up */
  behind: number;
  /** lock-on missile: who it homes on (key, see sim/lock.ts) and its guidance state; flies like the host's */
  target?: number;
  missile?: Missile;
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

  /** spent effect materials, reused so heavy fire does not allocate (and later collect) one per tracer and flash; by kind */
  private free: Record<"add" | "fade" | "dust", THREE.MeshBasicMaterial[]> = { add: [], fade: [], dust: [] };
  private kinds = new WeakMap<THREE.MeshBasicMaterial, "add" | "fade" | "dust">();

  private take(kind: "add" | "fade" | "dust", color: number, opacity: number) {
    let m = this.free[kind].pop();
    if (!m) {
      m =
        kind === "dust"
          ? new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false })
          : new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, vertexColors: kind === "fade" });
      this.kinds.set(m, kind);
    }
    m.color.setHex(color);
    m.opacity = opacity;
    return m;
  }

  private release(m: THREE.MeshBasicMaterial) {
    const k = this.kinds.get(m);
    if (k && this.free[k].length < 256) this.free[k].push(m);
    else m.dispose();
  }

  private basic(color: number, opacity = 1) {
    return this.take("add", color, opacity);
  }

  /**
   * `hit`: the damage multiplier where the shot landed (`falloff` at that distance), which scales the impact;
   * null when it ran out to max range in mid-air: then there is no impact and the tracer fades out towards its end.
   */
  tracer(from: V3, to: V3, def: WeaponDef, hit: number | null) {
    const len = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
    if (len < 0.01) return;
    // lasers get a thicker, longer-lived beam as the class grows; seer beams are hair-thin
    // (a rapid-fire laser, Laser-HY, is a stream of thin short beams instead)
    const laser = BEAMS.has(def.model);
    const rapid = def.fireRate >= 8;
    const thick = S * (laser ? (rapid ? 0.05 : { light: 0.07, medium: 0.11, heavy: 0.2 }[def.cls]) : def.model === "seer" || def.model === "seerM" ? 0.03 : 0.05);
    const life = laser && !rapid ? 0.12 + (def.cls === "heavy" ? 0.12 : 0) : 0.07;
    const mat = this.take(hit === null ? "fade" : "add", def.color, 0.9);
    const m = new THREE.Mesh(hit === null ? CYL_FADE : CYL, mat);
    m.position.set(from[0], from[1], from[2]);
    m.lookAt(to[0], to[1], to[2]);
    m.scale.set(thick, thick, len);
    this.scene.add(m);
    this.fading.push({ obj: m, mat, life, max: life, op: 0.9 });
    this.flash(from, def.color, 0.35 * S + thick * 2, 0.06);
    if (hit !== null) this.flash(to, laser ? def.color : 0xffd9a0, 0.4 * S * impactSize(hit), laser ? 0.14 : 0.1, impactBright(hit));
  }

  flash(p: V3, color: number, size: number, life: number, opacity = 1) {
    const mat = this.basic(color, opacity);
    const m = new THREE.Mesh(SPHERE, mat);
    m.position.set(p[0], p[1], p[2]);
    m.scale.setScalar(size);
    this.scene.add(m);
    this.fading.push({ obj: m, mat, life, max: life, op: opacity });
  }

  /** a break's mini-explosion: a short bright pop and a puff of dust in the broken material's colour, swelling out */
  burst(p: V3, radius: number, color: number) {
    this.flash(p, 0xffd9a0, radius * 0.35, 0.1, 0.8);
    const mat = this.take("dust", color, 0.55);
    const m = new THREE.Mesh(SPHERE, mat);
    m.position.set(p[0], p[1], p[2]);
    m.scale.setScalar(radius * 0.3);
    this.scene.add(m);
    this.fading.push({ obj: m, mat, life: 0.55, max: 0.55, grow: radius, base: radius * 0.3, op: 0.55 });
  }

  /** `mul`: a projectile impact's damage multiplier, scaling how big and bright it reads (1 for NPC and kill explosions); debris still gets the full radius */
  explosion(p: V3, radius: number, color: number, mul = 1) {
    this.onExplosion?.(p, radius);
    const r = radius * impactSize(mul);
    const op = 0.7 * impactBright(mul);
    const mat = this.basic(color, op);
    const m = new THREE.Mesh(SPHERE, mat);
    m.position.set(p[0], p[1], p[2]);
    m.scale.setScalar(r * 0.3);
    this.scene.add(m);
    this.fading.push({ obj: m, mat, life: 0.4, max: 0.4, grow: r, base: r * 0.3, op });
    this.flash(p, 0xffffff, r * 0.4, 0.12, impactBright(mul));
  }

  /** where a missile's target is now (pilot id, or -1 - NPC id); null when it is gone */
  targetPos: ((key: number) => V3 | null) | null = null;

  /** `lock`: a lock-on missile's target key and the height it climbs to */
  spawnProjectile(id: string, origin: V3, dir: V3, def: WeaponDef, own: boolean, behind = 0, lock?: { target: number; climbTo: number }) {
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
      behind,
      target: lock?.target,
      missile: lock && def.lock ? { climbTo: lock.climbTo, diving: false } : undefined,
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
        this.release(f.mat);
        this.fading.splice(i, 1);
      }
    }
    for (const [id, p] of this.projs) {
      // catching up: up to 2.5× its time for a moment (the same path, only sooner)
      const extra = Math.min(p.behind, dt * 1.5);
      p.behind -= extra;
      const pdt = dt + extra;
      p.vel.y -= p.gravity * pdt;
      if (p.missile && p.target !== undefined && p.def.lock) {
        const t = this.targetPos?.(p.target);
        if (t) {
          const v: V3 = [p.vel.x, p.vel.y, p.vel.z];
          steer(p.missile, [p.pos.x, p.pos.y, p.pos.z], v, t, p.def.lock, pdt);
          p.vel.set(v[0], v[1], v[2]);
        }
      }
      const step = this.tmp.copy(p.vel).multiplyScalar(pdt);
      const len = step.length();
      const dir: V3 = [step.x / len, step.y / len, step.z / len];
      const hit = ray([p.pos.x, p.pos.y, p.pos.z], dir, len, p.own);
      if (hit !== null) {
        const at: V3 = [p.pos.x + dir[0] * hit, p.pos.y + dir[1] * hit, p.pos.z + dir[2] * hit];
        this.explosion(at, p.def.splash ?? 1.2 * S, p.def.color, falloff(p.def, p.travelled + hit));
        this.removeProj(id);
        continue;
      }
      p.pos.add(step);
      p.travelled += len;
      p.mesh.position.copy(p.pos);
      p.mesh.lookAt(this.tmp.copy(p.pos).add(p.vel));
      if (p.travelled > (p.missile ? flightLimit(p.def) : p.def.range)) this.removeProj(id);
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
    for (const list of Object.values(this.free)) for (const m of list.splice(0)) m.dispose();
    this.fading = [];
  }
}
