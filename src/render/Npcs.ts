import * as THREE from "three";
import { NPCS, npcRig, type NpcDef } from "../content/npcs";
import type { WeaponDef } from "../content/weapons";
import { botHip, botLeg, chuteModel, npcGun, npcHull, npcTurret } from "../models/npcs";
import { remnantModel, repairModel } from "../models/pickups";
import { Parts } from "../models/kit";
import type { SnapNpc, SnapPick } from "../net/protocol";
import { GROUPS_NPC, GROUPS_NPC_PART, Q_STATIC, RAPIER } from "../sim/physics";
import { lerpAngle, wrapAngle, type HitBox } from "../sim/kinematics";
import { boxQuat, npcBoxes } from "../sim/npcBoxes";
import { meshes, Palette, type Built } from "./MechModel";
import { Tag } from "../game/Tag";

const geoCache = new Map<string, { tank: Built; turret: Built | null; gun: Built | null; chute: Built; legs: Built[] }>();

/** a walker's legs: front-left, front-right, back-left, back-right (diagonal pairs swing together) */
const LEGS: [number, number][] = [[1, 1], [-1, 1], [1, -1], [-1, -1]];

function geo(n: NpcDef) {
  let g = geoCache.get(n.id);
  if (!g) {
    const make = (f: (p: Parts, n: NpcDef) => void) => {
      const p = new Parts();
      f(p, n);
      return p.build();
    };
    const armed = !!npcRig(n);
    g = { tank: make(npcHull), turret: armed ? make(npcTurret) : null, gun: armed ? make(npcGun) : null, chute: make(chuteModel),
      legs: n.model === "bot" ? LEGS.map(([sx, sz]) => make((p, d) => botLeg(p, d, sx, sz))) : [],
    };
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
  g.legs.forEach((b, i) => {
    const leg = new THREE.Group();
    leg.position.set(...botHip(def, LEGS[i][0], LEGS[i][1]));
    meshes(leg, b, pal);
    body.add(leg);
    body.userData.legs = [...(body.userData.legs ?? []), leg];
  });
  if (!g.turret || !g.gun) return null;
  const rig = npcRig(def)!;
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
  /** one collider per hit box (hull, turret, barrel), so aim and shots meet what is drawn */
  colliders: RAPIER.Collider[];
  /** smoothed ground velocity, for the lean of a hover vehicle or flyer */
  vel: { x: number; z: number; lx: number; lz: number };
  tag: Tag;
  hp: number;
  /** walker gait phase */
  phase: number;
  to: { x: number; y: number; z: number; yaw: number };
  fresh: boolean;
  /** its pose at the render tick (interpolated between snapshots, like the mechs); null: not in those snapshots yet */
  at: SnapNpc | null;
  /** turret and gun, tanks only */
  arm?: Arm | null;
}

/** the NPC tanks: smoothed towards the latest snapshot, with a collider so aim and shots can see them */
export class NpcRender {
  private views = new Map<number, View>();
  private buf: HitBox[] = [];
  private t = 0;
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
        const colliders = npcBoxes(def, { x, y, z, yaw, aim, pitch }, []).map((b, i) => {
          // the hull blocks the predicted mech like on the host; turret and barrel only catch aim rays
          const c = this.world.createCollider(RAPIER.ColliderDesc.cuboid(b.h[0], b.h[1], b.h[2]).setCollisionGroups(i ? GROUPS_NPC_PART : GROUPS_NPC));
          this.owner.set(c.handle, NpcRender.OWNER + id);
          return c;
        });
        const tag = new Tag(this.tags, def.name, "enemy");
        v = { def, root, body, chute, pal, colliders, vel: { x: 0, z: 0, lx: x, lz: z }, tag, hp, phase: 0, at: null, to: { x, y, z, yaw }, fresh: true };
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

  /**
   * Place the NPCs on the render timeline (the same delayed, interpolated one as the other mechs): the two snapshots
   * around the render tick and how far between them. A pilot aims at what is drawn, and the host rewinds the NPCs to
   * that same tick for its shots (docs/netcode.md#lag-compensation).
   */
  place(a: SnapNpc[] | undefined, b: SnapNpc[] | undefined, t: number) {
    for (const v of this.views.values()) v.at = null;
    if (!a) return;
    for (const na of a) {
      const v = this.views.get(na[0]);
      if (!v) continue;
      const nb = b?.find((n) => n[0] === na[0]);
      if (!nb) {
        v.at = na;
        continue;
      }
      const l = (i: number) => na[i] + (nb[i] - na[i]) * t;
      v.at = [na[0], na[1], l(2), l(3), l(4), lerpAngle(na[5], nb[5], t), na[6], na[7], lerpAngle(na[8], nb[8], t), l(9)];
    }
  }

  private remove(id: number, v: View) {
    for (const c of v.colliders) {
      this.owner.delete(c.handle);
      this.world.removeCollider(c, false);
    }
    v.root.removeFromParent();
    v.pal.dispose();
    v.tag.remove();
    this.views.delete(id);
  }

  update(dt: number, camera: THREE.Camera, w: number, h: number) {
    this.t += dt;
    const k = Math.min(1, dt * 14);
    const p = new THREE.Vector3();
    for (const v of this.views.values()) {
      const r = v.root;
      const a = v.arm;
      if (v.at) {
        // on the render timeline: drawn exactly there, so the hit boxes match the host's rewind
        r.position.set(v.at[2], v.at[3], v.at[4]);
        r.rotation.y = v.at[5];
        if (a) {
          a.toAim = a.aim = v.at[8];
          a.toPitch = a.pitch = v.at[9];
        }
      } else {
        // not in the snapshots around the render tick yet: ease towards the latest one
        r.position.x += (v.to.x - r.position.x) * k;
        r.position.y += (v.to.y - r.position.y) * k;
        r.position.z += (v.to.z - r.position.z) * k;
        r.rotation.y = lerpAngle(r.rotation.y, v.to.yaw, k);
      }
      const half = v.def.half;
      const legs = v.body.userData.legs as THREE.Group[] | undefined;
      if (legs) {
        // walk cycle from the ground speed: diagonal pairs swing together, the planted leg drags back, the lifted one rises
        const sp = Math.hypot(r.position.x - v.vel.lx, r.position.z - v.vel.lz) / Math.max(dt, 1e-3);
        v.vel.lx = r.position.x;
        v.vel.lz = r.position.z;
        v.vel.x += (sp - v.vel.x) * Math.min(1, dt * 8);
        v.phase += dt * Math.min(14, v.vel.x * 0.9);
        const amp = Math.min(1, v.vel.x / 8) * 0.55;
        legs.forEach((leg, i) => {
          const ph = v.phase + (i === 0 || i === 3 ? 0 : Math.PI);
          leg.rotation.x = Math.sin(ph) * amp;
          leg.position.y = botHip(v.def, 1, 1)[1] + Math.max(0, Math.cos(ph)) * amp * half[1] * 0.35;
        });
      }
      if (!v.chute.visible) {
        if (v.def.move === "ground") this.tilt(v, k);
        else this.hover(v, dt, k);
      }
      if (a) {
        // the turret holds its world heading while the hull turns under it
        a.aim = lerpAngle(a.aim, a.toAim, k);
        a.pitch += (a.toPitch - a.pitch) * k;
        a.kick = Math.max(0, a.kick - dt * 4);
        a.turret.rotation.y = wrapAngle(a.aim - r.rotation.y);
        a.gun.rotation.x = -a.pitch;
        a.barrel.position.z = -a.kick * a.recoil;
      }
      // the hit boxes follow what is drawn: hull, turret and barrel
      const boxes = npcBoxes(v.def, { x: r.position.x, y: r.position.y, z: r.position.z, yaw: r.rotation.y, aim: a ? a.aim : r.rotation.y, pitch: a ? a.pitch : 0 }, this.buf);
      boxes.forEach((b, i) => {
        const c = v.colliders[i];
        if (!c) return;
        c.setTranslation({ x: b.cx, y: b.cy, z: b.cz });
        c.setRotation(boxQuat(b.yaw, b.pitch));
      });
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

  /**
   * A hover vehicle or flyer: it bobs a little on its cushion and leans into its movement (forward and sideways, with
   * its smoothed ground speed), instead of following the ground. Render only.
   */
  private hover(v: View, dt: number, k: number) {
    const r = v.root;
    const vx = (r.position.x - v.vel.lx) / Math.max(dt, 1e-3);
    const vz = (r.position.z - v.vel.lz) / Math.max(dt, 1e-3);
    v.vel.lx = r.position.x;
    v.vel.lz = r.position.z;
    v.vel.x += (vx - v.vel.x) * Math.min(1, dt * 4);
    v.vel.z += (vz - v.vel.z) * Math.min(1, dt * 4);
    const yaw = r.rotation.y;
    const fwd = v.vel.x * Math.sin(yaw) + v.vel.z * Math.cos(yaw);
    const side = v.vel.x * Math.cos(yaw) - v.vel.z * Math.sin(yaw);
    const fly = v.def.move === "fly";
    const lean = fly ? 0.012 : 0.006;
    const lim = fly ? 0.45 : 0.2;
    v.body.rotation.x += (Math.max(-lim, Math.min(lim, fwd * lean)) - v.body.rotation.x) * k;
    v.body.rotation.z += (Math.max(-lim, Math.min(lim, -side * lean)) - v.body.rotation.z) * k;
    v.body.position.y = Math.sin(this.t * (fly ? 3 : 2) + r.position.x) * (fly ? 0.35 : 0.12);
  }

  /** the gun of an NPC (with its overrides), for drawing its shots */
  gunOf(id: number): WeaponDef | null {
    return this.views.get(id)?.def.def ?? null;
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

/** the pickup kinds (SnapPick kind): 0 a repair pack, green with lit white crosses; 1 a pilot's remnant, steel with a lit band */
const PICKUPS = [
  { model: repairModel, body: 0x4fbf6a, accent: 0xffffff, glow: 0xeafff0 },
  { model: remnantModel, body: 0x8fa9c0, accent: 0x4fb8ff, glow: 0x3aa8ff },
];

/** a standalone pickup (the model viewer) */
export function pickupGroup(kind: 0 | 1): THREE.Group {
  const k = PICKUPS[kind];
  const g = new THREE.Group();
  meshes(g, buildParts(k.model), new Palette(k.body, k.accent), k.glow);
  return g;
}

/** pickups on the ground: framed crates that turn and bob (src/models/pickups.ts): a repair pack, a pilot's remnant */
export class PickupRender {
  private items = new Map<number, THREE.Group>();
  /** per kind: geometry, palette and the colour of its lit parts */
  private kinds = PICKUPS.map((k) => ({ built: buildParts(k.model), pal: new Palette(k.body, k.accent), glow: k.glow }));
  private t = 0;

  constructor(private scene: THREE.Scene) {}

  sync(list: SnapPick[]) {
    const seen = new Set<number>();
    for (const [id, x, y, z, kind] of list) {
      seen.add(id);
      if (this.items.has(id)) continue;
      const k = this.kinds[kind ? 1 : 0];
      const g = new THREE.Group();
      meshes(g, k.built, k.pal, k.glow);
      g.position.set(x, y, z);
      g.rotation.y = id * 1.3;
      g.userData.y = y;
      this.scene.add(g);
      this.items.set(id, g);
    }
    for (const [id, g] of this.items)
      if (!seen.has(id)) {
        g.removeFromParent();
        this.items.delete(id);
      }
  }

  update(dt: number) {
    this.t += dt;
    for (const g of this.items.values()) {
      g.rotation.y += dt * 0.9;
      g.position.y = g.userData.y + Math.sin(this.t * 2 + g.position.x) * 0.4 + 1.4;
    }
  }

  dispose() {
    for (const g of this.items.values()) g.removeFromParent();
    this.items.clear();
    for (const k of this.kinds) k.pal.dispose();
  }
}

function buildParts(f: (p: Parts) => void): Built {
  const p = new Parts();
  f(p);
  return p.build();
}
