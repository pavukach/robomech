import * as THREE from "three";
import { NPCS, npcRig, type NpcDef } from "../content/npcs";
import { chuteModel, haulerModel, tankGun, tankHull, tankTurret } from "../models/npcs";
import { Parts } from "../models/kit";
import type { SnapNpc, SnapPick } from "../net/protocol";
import { GROUPS_NPC, Q_STATIC, RAPIER } from "../sim/physics";
import { lerpAngle, wrapAngle } from "../sim/kinematics";
import { meshes, Palette, type Built } from "./MechModel";
import { Tag } from "../game/Tag";

const geoCache = new Map<string, { tank: Built; turret: Built | null; gun: Built | null; chute: Built }>();

function geo(n: NpcDef) {
  let g = geoCache.get(n.id);
  if (!g) {
    const make = (f: (p: Parts, n: NpcDef) => void) => {
      const p = new Parts();
      f(p, n);
      return p.build();
    };
    const tank = n.model !== "hauler";
    g = { tank: make(tank ? tankHull : haulerModel), turret: tank ? make(tankTurret) : null, gun: tank ? make(tankGun) : null, chute: make(chuteModel) };
    geoCache.set(n.id, g);
  }
  return g;
}

/** the turret's moving parts: hull → turret (yaw about its ring) → gun (pitch about its trunnion) → barrel (recoil) */
interface Arm {
  turret: THREE.Group;
  gun: THREE.Group;
  barrel: THREE.Group;
  recoil: number;
  /** smoothed world turret yaw and gun pitch, and the latest snapshot values */
  aim: number;
  pitch: number;
  toAim: number;
  toPitch: number;
  /** 1 on a shot, decays to 0 */
  kick: number;
}

/** hull meshes into `body`, plus the nested turret and gun for a tank */
function build(body: THREE.Group, def: NpcDef, pal: Palette): Arm | null {
  const g = geo(def);
  meshes(body, g.tank, pal);
  if (!g.turret || !g.gun) return null;
  const rig = npcRig(def);
  const turret = new THREE.Group();
  turret.position.set(...rig.ring);
  meshes(turret, g.turret, pal);
  const gun = new THREE.Group();
  gun.position.set(...rig.trunnion);
  const barrel = new THREE.Group();
  meshes(barrel, g.gun, pal);
  gun.add(barrel);
  turret.add(gun);
  body.add(turret);
  return { turret, gun, barrel, recoil: def.half[2] * 0.12, aim: 0, pitch: 0, toAim: 0, toPitch: 0, kick: 0 };
}

/** a standalone NPC model (the model viewer), its turret turned by `aim` (hull-relative) and the gun raised by `pitch` */
export function npcGroup(def: NpcDef, withChute: boolean, aim = 0, pitch = 0): THREE.Group {
  const g = geo(def);
  const pal = new Palette(def.color, 0xc8813a);
  const root = new THREE.Group();
  const arm = build(root, def, pal);
  if (arm) {
    arm.turret.rotation.y = aim;
    arm.gun.rotation.x = -pitch;
  }
  if (withChute) meshes(root, g.chute, pal);
  return root;
}

interface View {
  def: NpcDef;
  root: THREE.Group;
  /** the vehicle itself, tilted to the ground under it (the chute stays upright) */
  body: THREE.Group;
  chute: THREE.Group;
  pal: Palette;
  collider: RAPIER.Collider;
  tag: Tag;
  hp: number;
  to: { x: number; y: number; z: number; yaw: number };
  fresh: boolean;
  /** turret and gun, tanks only */
  arm?: Arm | null;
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
    for (const [id, type, x, y, z, yaw, hp, flags, aim, pitch] of list) {
      seen.add(id);
      const def = NPCS[type];
      if (!def) continue;
      let v = this.views.get(id);
      if (!v) {
        const root = new THREE.Group();
        const pal = new Palette(def.color, 0xc8813a);
        const g = geo(def);
        const body = new THREE.Group();
        const arm = build(body, def, pal);
        const chute = new THREE.Group();
        meshes(chute, g.chute, pal);
        root.add(body, chute);
        this.scene.add(root);
        const collider = this.world.createCollider(RAPIER.ColliderDesc.cuboid(def.half[0], def.half[1], def.half[2]).setCollisionGroups(GROUPS_NPC));
        this.owner.set(collider.handle, NpcRender.OWNER + id);
        const tag = new Tag(this.tags, def.name, "enemy");
        v = { def, root, body, chute, pal, collider, tag, hp, to: { x, y, z, yaw }, fresh: true };
        root.position.set(x, y, z);
        root.rotation.y = yaw;
        if (arm) {
          arm.aim = aim;
          arm.pitch = pitch;
        }
        v.arm = arm;
        this.views.set(id, v);
      }
      v.to = { x, y, z, yaw };
      if (v.arm) {
        v.arm.toAim = aim;
        v.arm.toPitch = pitch;
      }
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
      if (!v.chute.visible) this.tilt(v, k);
      const a = v.arm;
      if (a) {
        // the turret holds its world heading while the hull turns under it
        a.aim = lerpAngle(a.aim, a.toAim, k);
        a.pitch += (a.toPitch - a.pitch) * k;
        a.kick = Math.max(0, a.kick - dt * 4);
        a.turret.rotation.y = wrapAngle(a.aim - r.rotation.y);
        a.gun.rotation.x = -a.pitch;
        a.barrel.position.z = -a.kick * a.recoil;
      }
      // tag: name and health, its chevron just over the hull
      v.tag.set(v.hp, v.def.hp);
      v.tag.place(p.set(r.position.x, r.position.y + half[1] * 2.6, r.position.z), camera, w, h, v.hp > 0);
    }
  }

  /** ground height under (x, z), looking down from `y`; null over nothing */
  private ground(x: number, y: number, z: number): number | null {
    const hit = this.world.castRay(new RAPIER.Ray({ x, y, z }, { x: 0, y: -1, z: 0 }), 60, true, undefined, Q_STATIC);
    return hit ? y - hit.timeOfImpact : null;
  }

  /**
   * Tilt the hull to the ground under its four corners: pitch from front to back, roll from side to side. The hull
   * rests on its highest supports, so a corner over a hole (well below the plane through the other three) takes
   * that plane's height instead: it bridges a small hole rather than dipping into it. Render only.
   */
  private tilt(v: View, k: number) {
    const r = v.root.position;
    const [hx, hy, hz] = v.def.half;
    const yaw = v.root.rotation.y;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const top = r.y + hy * 2;
    // front-left, front-right, back-left, back-right (+x is left)
    const h = [[1, 1], [-1, 1], [1, -1], [-1, -1]].map(([sx, sz]) => {
      const lx = sx * hx * 0.9;
      const lz = sz * hz * 0.9;
      return this.ground(r.x + c * lx + s * lz, top, r.z - s * lx + c * lz) ?? r.y;
    });
    // each corner against the plane through the other three (corner = its two neighbours − the opposite one)
    const opp = [3, 2, 1, 0];
    const adj = [[1, 2], [0, 3], [0, 3], [1, 2]];
    let worst = -1;
    let gap = hy * 0.25;
    h.forEach((y, i) => {
      const d = h[adj[i][0]] + h[adj[i][1]] - h[opp[i]] - y;
      if (d > gap) (gap = d), (worst = i);
    });
    if (worst >= 0) h[worst] = h[adj[worst][0]] + h[adj[worst][1]] - h[opp[worst]];
    const pitch = Math.atan2((h[2] + h[3] - h[0] - h[1]) / 2, hz * 1.8);
    const roll = Math.atan2((h[0] + h[2] - h[1] - h[3]) / 2, hx * 1.8);
    const lim = 0.6;
    v.body.rotation.x += (Math.max(-lim, Math.min(lim, pitch)) - v.body.rotation.x) * k;
    v.body.rotation.z += (Math.max(-lim, Math.min(lim, roll)) - v.body.rotation.z) * k;
  }

  /** an NPC shot (fx "n"): kick its gun back */
  fired(id: number) {
    const a = this.views.get(id)?.arm;
    if (a) a.kick = 1;
  }

  dispose() {
    for (const [id, v] of [...this.views]) this.remove(id, v);
  }
}

/** pickups on the ground: small spinning crystals, green for a repair pack and steel blue for a pilot's remnant */
export class PickupRender {
  private meshes = new Map<number, THREE.Mesh>();
  private geo = new THREE.OctahedronGeometry(1.6, 0);
  private mats = [new THREE.MeshBasicMaterial({ color: 0x5fd07a }), new THREE.MeshBasicMaterial({ color: 0x7f9bb3 })];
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
