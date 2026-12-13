/**
 * Client-only fragments of shards. Each client spawns its own (they are not
 * synced): physics bodies that rest on the world and get pushed by mechs and explosions, but never block
 * mechs or shots, then fade out. Rules: docs/destruction.md.
 */
import * as THREE from "three";
import { DESTRUCTION } from "../content/data";
import type { ColoredShard } from "./MapRender";
import { MECH_SCALE as K, type V3 } from "../content/mechs";
import { GROUPS_DEBRIS, RAPIER } from "../sim/physics";

const CFG = DESTRUCTION.debris;

interface Frag {
  body: RAPIER.RigidBody;
  mesh: THREE.Mesh;
}

interface Group {
  frags: Frag[];
  mat: THREE.MeshStandardMaterial;
  life: number;
}

export class Debris {
  private groups: Group[] = [];
  private count = 0;
  constructor(
    private scene: THREE.Scene,
    private world: RAPIER.World,
  ) {}

  shards(list: ColoredShard[], origin: V3) {
    if (!list.length) return;
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true, vertexColors: true });
    const group: Group = { frags: [], mat, life: CFG.life * (0.8 + Math.random() * 0.4) };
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
      for (let i = 0; i < n; i++) {
        rel[i * 3] = geo.pos[i * 3] - cx;
        rel[i * 3 + 1] = geo.pos[i * 3 + 1] - cy;
        rel[i * 3 + 2] = geo.pos[i * 3 + 2] - cz;
      }
      const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(cx, cy, cz).setLinearDamping(0.1).setAngularDamping(0.3));
      const desc = RAPIER.ColliderDesc.convexHull(rel) ?? RAPIER.ColliderDesc.ball(1);
      this.world.createCollider(desc.setCollisionGroups(GROUPS_DEBRIS).setDensity(1.5).setFriction(0.9), body);
      let dx = cx - origin[0];
      let dy = cy - origin[1];
      let dz = cz - origin[2];
      const dl = Math.hypot(dx, dy, dz) || 1;
      dx /= dl;
      dy /= dl;
      dz /= dl;
      const k = (CFG.speed * (0.6 + Math.random() * 0.8)) / (1 + (dl * 0.25) / K);
      body.setLinvel({ x: dx * k + (Math.random() - 0.5) * 2 * K, y: Math.max(0, dy) * k + (1 + Math.random() * 3) * K, z: dz * k + (Math.random() - 0.5) * 2 * K }, true);
      body.setAngvel({ x: Math.random() * 4 - 2, y: Math.random() * 4 - 2, z: Math.random() * 4 - 2 }, true);
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(rel, 3));
      g.setAttribute("color", new THREE.BufferAttribute(col, 3));
      g.setIndex(new THREE.BufferAttribute(geo.idx, 1));
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, mat);
      mesh.position.set(cx, cy, cz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
      group.frags.push({ body, mesh });
    }
    this.groups.push(group);
    this.count += group.frags.length;
    while (this.count > CFG.max && this.groups.length > 1) this.removeGroup(0);
  }

  /** shove fragments away from an explosion */
  push(at: V3, radius: number) {
    const r = Math.max(2 * K, radius * 2);
    for (const g of this.groups)
      for (const f of g.frags) {
        const p = f.body.translation();
        const dx = p.x - at[0];
        const dy = p.y - at[1];
        const dz = p.z - at[2];
        const d = Math.hypot(dx, dy, dz);
        if (d >= r) continue;
        const k = (CFG.push * (1 - d / r)) / (d || 1);
        const v = f.body.linvel();
        f.body.setLinvel({ x: v.x + dx * k, y: v.y + Math.abs(dy) * k + CFG.push * 0.3 * (1 - d / r), z: v.z + dz * k }, true);
      }
  }

  update(dt: number) {
    for (let i = this.groups.length - 1; i >= 0; i--) {
      const g = this.groups[i];
      g.life -= dt;
      if (g.life <= 0) {
        this.removeGroup(i);
        continue;
      }
      if (g.life < CFG.fade) {
        if (!g.mat.transparent) {
          g.mat.transparent = true;
          g.mat.depthWrite = false;
          g.mat.needsUpdate = true;
          for (const f of g.frags) f.mesh.castShadow = false;
        }
        g.mat.opacity = g.life / CFG.fade;
      }
      for (const f of g.frags) {
        const p = f.body.translation();
        const q = f.body.rotation();
        f.mesh.position.set(p.x, p.y, p.z);
        f.mesh.quaternion.set(q.x, q.y, q.z, q.w);
      }
    }
  }

  private removeGroup(i: number) {
    const g = this.groups[i];
    for (const f of g.frags) {
      this.world.removeRigidBody(f.body);
      f.mesh.removeFromParent();
      f.mesh.geometry.dispose();
    }
    g.mat.dispose();
    this.count -= g.frags.length;
    this.groups.splice(i, 1);
  }

  dispose() {
    while (this.groups.length) this.removeGroup(this.groups.length - 1);
  }
}
