/**
 * Client-only fragments of shards. Each client spawns its own (they are not synced). They are not physics bodies:
 * each is thrown out by the break like a small explosion, flies under gravity, spinning, falls through the ground
 * (they collide with nothing) and is gone once fully under it. Hundreds cost next to nothing. Rules: docs/destruction.md.
 */
import * as THREE from "three";
import { DESTRUCTION, GAME } from "../content/data";
import type { ColoredShard } from "./MapRender";
import { MECH_SCALE as K, type V3 } from "../content/mechs";
import { Q_STATIC, RAPIER } from "../sim/physics";

const CFG = DESTRUCTION.debris;
/** a falling fragment re-reads the ground under it every this many frames (staggered across fragments) */
const PROBE_EVERY = 6;

interface Frag {
  mesh: THREE.Mesh;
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
  private frags: Frag[] = [];
  private frame = 0;
  private mat = new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true, vertexColors: true });
  constructor(
    private scene: THREE.Scene,
    private world: RAPIER.World,
  ) {}

  /** the top surface under a point, read from well above it (so a fragment already inside the ground still finds it) */
  private floorAt(x: number, y: number, z: number): number {
    const top = y + 60;
    const hit = this.world.castRay(new RAPIER.Ray({ x, y: top, z }, { x: 0, y: -1, z: 0 }), 400, true, undefined, Q_STATIC);
    return hit ? top - hit.timeOfImpact : -Infinity;
  }

  /** a break: every piece starts exactly where it stood and is thrown out from `origin` like a small explosion */
  shards(list: ColoredShard[], origin: V3) {
    for (const { geo, col } of list.slice(0, CFG.max)) {
      const n = geo.pos.length / 3;
      if (!n) continue;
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
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(rel, 3));
      g.setAttribute("color", new THREE.BufferAttribute(col, 3));
      g.setIndex(new THREE.BufferAttribute(geo.idx, 1));
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, this.mat);
      mesh.position.set(cx, cy, cz);
      // no shadows: every caster costs a draw in the shadow pass, and hundreds of small ones add up
      mesh.receiveShadow = true;
      this.scene.add(mesh);
      this.frags.push({ mesh, v, w, floor: this.floorAt(cx, cy, cz), size, life: CFG.life });
    }
    while (this.frags.length > CFG.max) this.remove(0);
  }

  /** throw fragments away from an explosion */
  push(at: V3, radius: number) {
    const r = Math.max(2 * K, radius * 2);
    for (const f of this.frags) {
      const p = f.mesh.position;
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
      const p = f.mesh.position;
      f.v.y -= gdt;
      p.addScaledVector(f.v, dt);
      const spin = f.w.length();
      if (spin > 1e-3) f.mesh.quaternion.premultiply(_q.setFromAxisAngle(_a.copy(f.w).divideScalar(spin), spin * dt));
      if ((this.frame + i) % PROBE_EVERY === 0) f.floor = this.floorAt(p.x, p.y, p.z);
      f.life -= dt;
      if (f.life <= 0 || (f.v.y < 0 && p.y + f.size < f.floor)) this.remove(i);
    }
  }

  private remove(i: number) {
    const f = this.frags[i];
    f.mesh.removeFromParent();
    f.mesh.geometry.dispose();
    this.frags.splice(i, 1);
  }

  dispose() {
    while (this.frags.length) this.remove(this.frags.length - 1);
    this.mat.dispose();
  }
}
