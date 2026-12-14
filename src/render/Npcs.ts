import * as THREE from "three";
import { NPCS, type NpcDef } from "../content/npcs";
import { chuteModel, tankModel } from "../models/npcs";
import { Parts } from "../models/kit";
import type { SnapNpc, SnapPick } from "../net/protocol";
import { GROUPS_NPC, RAPIER } from "../sim/physics";
import { lerpAngle } from "../sim/kinematics";
import { meshes, Palette, type Built } from "./MechModel";

const geoCache = new Map<string, { tank: Built; chute: Built }>();

function geo(n: NpcDef) {
  let g = geoCache.get(n.id);
  if (!g) {
    const make = (f: (p: Parts, n: NpcDef) => void) => {
      const p = new Parts();
      f(p, n);
      return p.build();
    };
    g = { tank: make(tankModel), chute: make(chuteModel) };
    geoCache.set(n.id, g);
  }
  return g;
}

/** a standalone NPC model (the model viewer) */
export function npcGroup(def: NpcDef, withChute: boolean): THREE.Group {
  const g = geo(def);
  const pal = new Palette(def.color, 0xc8813a);
  const root = new THREE.Group();
  meshes(root, g.tank, pal);
  if (withChute) meshes(root, g.chute, pal);
  return root;
}

interface View {
  def: NpcDef;
  root: THREE.Group;
  chute: THREE.Group;
  pal: Palette;
  collider: RAPIER.Collider;
  tag: HTMLElement;
  hp: number;
  to: { x: number; y: number; z: number; yaw: number };
  fresh: boolean;
}

/** the NPC tanks: smoothed towards the latest snapshot, with a collider so aim and shots can see them */
export class NpcRender {
  private views = new Map<number, View>();
  /** npc ids are offset in the collider owner map so they never match a pilot id */
  static readonly OWNER = 100000;

  constructor(
    private scene: THREE.Scene,
    private world: RAPIER.World,
    private owner: Map<number, number>,
    private tags: HTMLElement,
  ) {}

  sync(list: SnapNpc[]) {
    const seen = new Set<number>();
    for (const [id, type, x, y, z, yaw, hp, flags] of list) {
      seen.add(id);
      const def = NPCS[type];
      if (!def) continue;
      let v = this.views.get(id);
      if (!v) {
        const root = new THREE.Group();
        const pal = new Palette(def.color, 0xc8813a);
        const g = geo(def);
        const body = new THREE.Group();
        meshes(body, g.tank, pal);
        const chute = new THREE.Group();
        meshes(chute, g.chute, pal);
        root.add(body, chute);
        this.scene.add(root);
        const collider = this.world.createCollider(RAPIER.ColliderDesc.cuboid(def.half[0], def.half[1], def.half[2]).setCollisionGroups(GROUPS_NPC));
        this.owner.set(collider.handle, NpcRender.OWNER + id);
        const tag = document.createElement("div");
        tag.className = "tag enemy npc";
        this.tags.append(tag);
        v = { def, root, chute, pal, collider, tag, hp, to: { x, y, z, yaw }, fresh: true };
        root.position.set(x, y, z);
        root.rotation.y = yaw;
        this.views.set(id, v);
      }
      v.to = { x, y, z, yaw };
      v.hp = hp;
      v.chute.visible = !!(flags & 1);
    }
    for (const [id, v] of this.views) if (!seen.has(id)) this.remove(id, v);
  }

  private remove(id: number, v: View) {
    this.owner.delete(v.collider.handle);
    this.world.removeCollider(v.collider, false);
    v.root.removeFromParent();
    v.pal.dispose();
    v.tag.remove();
    this.views.delete(id);
  }

  update(dt: number, camera: THREE.Camera, w: number, h: number) {
    const k = Math.min(1, dt * 14);
    const p = new THREE.Vector3();
    for (const v of this.views.values()) {
      const r = v.root;
      r.position.x += (v.to.x - r.position.x) * k;
      r.position.y += (v.to.y - r.position.y) * k;
      r.position.z += (v.to.z - r.position.z) * k;
      r.rotation.y = lerpAngle(r.rotation.y, v.to.yaw, k);
      const half = v.def.half;
      v.collider.setTranslation({ x: r.position.x, y: r.position.y + half[1], z: r.position.z });
      const s = Math.sin(r.rotation.y / 2);
      v.collider.setRotation({ x: 0, y: s, z: 0, w: Math.cos(r.rotation.y / 2) });
      // tag: name and health, over the hull
      p.set(r.position.x, r.position.y + half[1] * 3.2, r.position.z).project(camera);
      const dist = camera.position.distanceTo(r.position);
      if (p.z > 1 || dist > 450) v.tag.style.display = "none";
      else {
        v.tag.style.display = "";
        const txt = `${v.def.name} ${v.hp}`;
        if (v.tag.textContent !== txt) v.tag.textContent = txt;
        v.tag.style.transform = `translate(-50%,-100%) translate(${((p.x + 1) / 2) * w}px, ${((1 - p.y) / 2) * h}px)`;
      }
    }
  }

  dispose() {
    for (const [id, v] of [...this.views]) this.remove(id, v);
  }
}

/** scrap on the ground: small spinning crystals, amber for scrap and steel blue for a pilot's remnant */
export class PickupRender {
  private meshes = new Map<number, THREE.Mesh>();
  private geo = new THREE.OctahedronGeometry(1.6, 0);
  private mats = [new THREE.MeshBasicMaterial({ color: 0xe3a33b }), new THREE.MeshBasicMaterial({ color: 0x7f9bb3 })];
  private t = 0;

  constructor(private scene: THREE.Scene) {}

  sync(list: SnapPick[]) {
    const seen = new Set<number>();
    for (const [id, x, y, z, kind] of list) {
      seen.add(id);
      let m = this.meshes.get(id);
      if (!m) {
        m = new THREE.Mesh(this.geo, this.mats[kind]);
        if (kind) m.scale.setScalar(1.8);
        m.position.set(x, y, z);
        m.userData.y = y;
        this.scene.add(m);
        this.meshes.set(id, m);
      }
    }
    for (const [id, m] of this.meshes)
      if (!seen.has(id)) {
        m.removeFromParent();
        this.meshes.delete(id);
      }
  }

  update(dt: number) {
    this.t += dt;
    for (const m of this.meshes.values()) {
      m.rotation.y += dt * 1.8;
      m.position.y = m.userData.y + Math.sin(this.t * 2 + m.position.x) * 0.5 + 1;
    }
  }

  dispose() {
    for (const m of this.meshes.values()) m.removeFromParent();
    this.meshes.clear();
    this.geo.dispose();
    this.mats.forEach((m) => m.dispose());
  }
}
