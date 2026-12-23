/**
 * Mech and weapon rendering: rig, animation and materials. The shapes themselves are
 * code in src/models/ (spec: docs/models.md); geometry is built once per chassis / weapon and shared.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { BARREL, designChassis, mountActive, MECH_SCALE, type ChassisDef, type MountDef } from "../content/mechs";
import { weaponOrNull, type WeaponDef } from "../content/weapons";
import { GAME } from "../content/data";
import { decal, decalPlace, DECAL_PLACES, gunPlace, paint, type DecalPlace, type Paint } from "../content/cosmetics";
import type { Loadout } from "../content/loadout";
import { coverFrontZ, weaponPlace, type Cover, type Pose } from "../sim/kinematics";
import { Parts, type Mat } from "../models/kit";
import { hipJoints, legLengths, MECH_MODELS, type Jet, type MechSpec } from "../models/mechs";
import type { V3 } from "../models/kit";
import { modelScale, SHIELD_CENTRE, WEAPON_MODELS } from "../models/weapons";
import { decalGeometry, decalMaterial } from "./decals";
import { RepairDrones } from "./Drones";
import { makeCoat, type Coat } from "./paint";

export type Built = [Mat, THREE.BufferGeometry][];

// ---------------------------------------------------------------------------
// Geometry (cached, never disposed: a small fixed set)
// ---------------------------------------------------------------------------

interface ChassisGeo {
  spec: MechSpec;
  thighLen: number;
  shinLen: number;
  hips: Built;
  torso: Built;
  /** [left, right] */
  thigh: [Built, Built];
  shin: [Built, Built];
  foot: [Built, Built];
  arm: [Built, Built] | null;
  base: Built | null;
  jets: Jet[];
  deploy: { built: Built; dir: V3; low: number }[];
  /** decal shapes, made when first worn; null: no spot for one */
  decals: Partial<Record<DecalPlace, THREE.BufferGeometry | null>>;
}

const chassisCache = new Map<string, ChassisGeo>();

function make(fn: (p: Parts) => void): Parts {
  const p = new Parts();
  fn(p);
  return p;
}

function sides(p: Parts): [Built, Built] {
  return [p.build(), p.build(true)];
}

/** `c` is the design-space chassis (see designChassis) */
function chassisGeo(c: ChassisDef): ChassisGeo {
  let g = chassisCache.get(c.id);
  if (g) return g;
  const spec = MECH_MODELS[c.id] ?? MECH_MODELS.bastion;
  const [thighLen, shinLen] = legLengths(c, spec.leg, hipJoints(spec, c)[0].y);
  const larm = c.mounts.find((m) => m.comp === "larm");
  g = {
    spec,
    thighLen,
    shinLen,
    hips: make((p) => spec.hips(p, c)).build(),
    torso: make((p) => spec.torso(p, c)).build(),
    thigh: sides(make((p) => spec.thigh(p, thighLen, c))),
    shin: sides(make((p) => spec.shin(p, shinLen, c))),
    foot: sides(make((p) => spec.foot(p, c))),
    arm: larm ? sides(make((p) => spec.arm(p, c, larm))) : null,
    base: spec.base ? make((p) => spec.base!(p, c)).build() : null,
    jets: spec.jets?.(c) ?? [],
    deploy: (spec.deploy?.(c) ?? []).map((d) => ({ built: make((p) => d.build(p)).build(), dir: d.dir, low: d.low })),
    decals: {},
  };
  chassisCache.set(c.id, g);
  return g;
}

/** the decal's geometry in the space of its part: the torso, or the arm (the torso's side on a chassis without arms) */
function decalOn(g: ChassisGeo, place: DecalPlace): THREE.BufferGeometry | null {
  if (g.decals[place] === undefined) {
    const arm = place === "larm" ? g.arm?.[0] : place === "rarm" ? g.arm?.[1] : null;
    const part = arm ?? g.torso;
    const solid = mergeGeometries(part.filter(([m]) => m !== "glass" && m !== "glow").map(([, geo]) => geo));
    g.decals[place] = solid ? decalGeometry(solid, part.find(([m]) => m === "glass")?.[1] ?? null, place) : null;
    solid?.dispose();
  }
  return g.decals[place]!;
}

const weaponCache = new Map<string, Built>();

function weaponGeo(def: WeaponDef): Built {
  const key = `${def.model}:${def.cls}`;
  let g = weaponCache.get(key);
  if (!g) {
    g = make((p) => WEAPON_MODELS[def.model](p, BARREL[def.cls] / MECH_SCALE, modelScale(def.model, def.cls))).build();
    weaponCache.set(key, g);
  }
  return g;
}

/** seconds a swapped weapon takes to move between out and stowed */
const STOW_TIME = 0.4;

/** a flame: a cone from the nozzle mouth (wide, z = 0) to its tip (z = 1); drawn additive, inner core inside */
const FLAME = new THREE.CylinderGeometry(0.15, 1, 1, 8, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.5);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
/** cold → hot nozzle glow */
const HEAT_LOW = new THREE.Color(0x7a1400);
const HEAT_HIGH = new THREE.Color(0xffa040);
/** IC-S slow: a frosty tint on the body */
const FROST = 0x4f9cff;

/** ability and status effects a model shows besides its pose (see MechModel.setFx) */
export interface MechFx {
  /** the ability is at work (abilityBurst): turbo switching, dashing, jump takeoff */
  burst: boolean;
  /** self-repair: 0 off, 1 charging, 2 repairing */
  repair: number;
  slow: boolean;
}

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------

export class Palette {
  /** every painted material: the mech's first, then the weapons painted on their own */
  coats: Coat[] = [];
  /** decals, darkened with the coats */
  decals: Coat[] = [];
  dark = new THREE.MeshStandardMaterial({ color: 0x2b2e34, metalness: 0.4, roughness: 0.7, flatShading: true });
  metal = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.5, roughness: 0.45, flatShading: true });
  accent: THREE.MeshStandardMaterial;
  glass = new THREE.MeshStandardMaterial({
    color: 0x1c2226,
    emissive: 0xe3a33b,
    emissiveIntensity: 0.25,
    metalness: 0.8,
    roughness: 0.25,
    flatShading: true,
  });
  /** nozzle mouths: black when cold; MechModel heats them (emissive) with the ability */
  jet = new THREE.MeshStandardMaterial({ color: 0x141518, emissive: 0xffa040, emissiveIntensity: 0, metalness: 0.6, roughness: 0.4, flatShading: true });
  private glows = new Map<number, THREE.MeshStandardMaterial>();

  constructor(body: number, accent: number, coat: Paint | null = null) {
    this.coats.push(makeCoat(body, coat));
    this.accent = new THREE.MeshStandardMaterial({
      color: accent,
      emissive: accent,
      emissiveIntensity: 0.08,
      roughness: 0.6,
      flatShading: true,
    });
  }

  get body() {
    return this.coats[0].mat;
  }

  /** a body material of its own, for a weapon with its own paint */
  coat(p: Paint): THREE.MeshStandardMaterial {
    const c = makeCoat(0xffffff, p);
    this.coats.push(c);
    return c.mat;
  }

  get(mat: Mat, glow: number): THREE.MeshStandardMaterial {
    if (mat !== "glow") return this[mat];
    let m = this.glows.get(glow);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color: glow, emissive: glow, emissiveIntensity: 1.5, flatShading: true });
      this.glows.set(glow, m);
    }
    return m;
  }

  all() {
    return [...this.coats.map((c) => c.mat), ...this.decals.map((c) => c.mat), this.dark, this.metal, this.accent, this.glass, this.jet, ...this.glows.values()];
  }

  dispose() {
    for (const m of this.all()) m.dispose();
  }
}

export function meshes(into: THREE.Object3D, built: Built, pal: Palette, glow = 0xffffff, body = pal.body) {
  for (const [mat, geo] of built) {
    const m = new THREE.Mesh(geo, mat === "body" ? body : pal.get(mat, glow));
    m.castShadow = true;
    m.receiveShadow = true;
    into.add(m);
  }
}

// ---------------------------------------------------------------------------
// Mech
// ---------------------------------------------------------------------------

interface Leg {
  /** +1 left, -1 right */
  side: number;
  /** hip joint in the hip bone's space, design units, and the yaw of the leg's plane (outward is + on the left) */
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** gait phase offset: diagonal legs move together */
  gait: number;
  /** gait group (0 / 1): a group steps together, and never while the other group is stepping */
  group: number;
  thigh: THREE.Group;
  shin: THREE.Group;
  foot: THREE.Group;
  // ---- stepping on real ground (world units); see MechModel.step
  /** where the sole touches the ground: the planted spot, or where it is mid-step */
  pos: THREE.Vector3;
  /** ground normal under the foot */
  n: THREE.Vector3;
  from: THREE.Vector3;
  to: THREE.Vector3;
  nFrom: THREE.Vector3;
  nTo: THREE.Vector3;
  /** step progress 0..1, or -1 while planted */
  t: number;
  /** step duration, s */
  dur: number;
  /** arc height above the higher end of the step */
  lift: number;
  /** the ground under the planted foot changed (destruction): step again */
  force: boolean;
  /** ankle target relative to the hip joint, design units (y relative to the root) */
  ik: THREE.Vector3;
}

// Stepping tunables (animation only, so they stay in code). Lengths are in leg heights.
/** half a step: how far ahead of its rest spot a foot lands while walking */
const STEP_HALF = 0.42;
/** step duration limits, s: the floor keeps a fast mech's legs from blurring (it takes longer steps instead) */
const SWING_MIN = 0.2;
const SWING_MAX = 0.3;
/** standing still, a foot re-steps once it is this far from its rest spot */
const STEP_IDLE = 0.15;
/** longest step a fast mech takes: a foot lands at most about this far ahead of its hip */
const STEP_REACH = 0.65;
/** most the hips may sink so a low foot can still be reached */
const MAX_DROP = 0.25;
/** a landing spot further above or below the mech than this is retried under the hip */
const MAX_REACH_Y = 0.6;

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const _n = new THREE.Vector3();
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

/** foot ground probe: ground height at (x, z), looking down from about `y`; fills `normal` if given */
export type GroundFn = (x: number, z: number, y: number, normal?: THREE.Vector3) => number;

export class MechModel {
  root = new THREE.Group();
  private hips = new THREE.Group();
  private torso = new THREE.Group();
  /** the torso's own shape: the ball spins in it while the weapons stay put */
  private shell = new THREE.Group();
  /** the part of the torso's shape that keeps the legs' heading (MechSpec.base) */
  private base = new THREE.Group();
  private arms: THREE.Group[] = [];
  private legs: Leg[] = [];
  private mountNodes: THREE.Group[] = [];
  private pal: Palette;
  private spec: MechSpec;
  private phase = 0;
  private deadT = 0;
  private airT = 0;
  private dead = false;
  /** barrier bubble (SH-HD), shown while it is up */
  private bubble: THREE.Mesh;
  /** bitmask of destroyed weapons (bit = mount index) */
  private offline = 0;
  /** roll chassis: 0 = standing, 1 = balled up, eased */
  private rollT = 0;
  /** roll chassis: the ball's orientation in the world while rolled, spun by its velocity */
  private ballQ = new THREE.Quaternion();
  /** -1 for a weapon model mirrored onto the right side (shields), per mount */
  private flip: number[] = [];
  /** swap chassis: per mount, whether its weapon moves to a stow pose, and how far it is (0 = out .. 1 = stowed) */
  private stows: boolean[] = [];
  private stowT: number[] = [];
  /** shield chassis: per mount, the shield plate's cover (it swings to the front with the ability mode), else null */
  private turns: (Cover | null)[] = [];
  private turnT: number[] = [];
  /** the first update puts the weapons straight where they belong, no animation */
  private posed = false;
  /** real chassis (speed, stride) and its design-space twin (everything drawn) */
  private c: ChassisDef;
  private dc: ChassisDef;
  private thighLen = 0;
  private shinLen = 0;
  /** z of the foot under the hip at rest, design units */
  private restFz = 0;
  /** feet are planted on real ground (false: menus, airborne, rolled; re-planted when it can) */
  private planted = false;
  /** world velocity, smoothed from the poses */
  private vx = 0;
  private vz = 0;
  private lastX = NaN;
  private lastZ = NaN;
  /** hips + torso sink (design units, <= 0) so the lowest foot can be reached */
  private bodyDy = 0;
  private lastGroup = 1;
  /** round robin: which planted foot re-checks its ground this frame */
  private check = 0;
  // ---- ability and status effects (docs/models.md#ability-animation)
  private fx: MechFx = { burst: false, repair: 0, slow: false };
  /** flames at the jets (torso bone), unit size: scaled by the nozzle radius and the flame length */
  private flames: { node: THREE.Group; r: number }[] = [];
  private flameMat = new THREE.MeshBasicMaterial({ color: 0xff5a14, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  private coreMat = new THREE.MeshBasicMaterial({ color: 0xffc070, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  /** nozzle heat 0..1 and flame strength 0..1 */
  private heat = 0;
  private thrust = 0;
  /** parts that deploy with the ability mode (hip bone) and how far deployed they are, 0..1 */
  private deploys: { node: THREE.Group; dir: V3; low: number }[] = [];
  private deployT = 0;
  private drones: RepairDrones | null = null;

  constructor(realChassis: ChassisDef, loadout: Loadout, accent: number) {
    this.c = realChassis;
    const c = (this.dc = designChassis(realChassis));
    this.root.scale.setScalar(MECH_SCALE);
    const d = c.dims;
    const g = chassisGeo(c);
    this.spec = g.spec;
    this.thighLen = g.thighLen;
    this.shinLen = g.shinLen;
    const skin = loadout.skin ?? {};
    const pal = (this.pal = new Palette(c.color, accent, paint(skin.body)));

    // ---- legs (index 0 = left, +X)
    this.hips.position.y = d.legH;
    this.root.add(this.hips);
    meshes(this.hips, g.hips, pal);
    const rig = g.spec.leg;
    this.restFz = -(g.thighLen * Math.sin(rig.thigh) + g.shinLen * Math.sin(rig.thigh + rig.shin));
    hipJoints(g.spec, c).flatMap((j, r) => [1, -1].map((side, i) => ({ j, side, i, r }))).forEach(({ j, side, i, r }) => {
      const thigh = new THREE.Group();
      // the leg's plane is turned outward (yaw) first; within it the whole (planar) leg leans sideways to reach a foot off its plane
      thigh.rotation.order = "YZX";
      thigh.position.set(side * j.x, j.y, j.z);
      thigh.rotation.y = side * j.yaw;
      this.hips.add(thigh);
      meshes(thigh, g.thigh[i], pal);
      const shin = new THREE.Group();
      shin.position.y = -g.thighLen;
      thigh.add(shin);
      meshes(shin, g.shin[i], pal);
      const foot = new THREE.Group();
      foot.position.y = -g.shinLen;
      shin.add(foot);
      meshes(foot, g.foot[i], pal);
      const v = () => new THREE.Vector3();
      this.legs.push({
        side, x: side * j.x, y: j.y, z: j.z, yaw: side * j.yaw, gait: (i + r) * Math.PI, group: (i + r) % 2, thigh, shin, foot,
        pos: v(), n: v().set(0, 1, 0), from: v(), to: v(), nFrom: v(), nTo: v(), t: -1, dur: 1, lift: 0, force: false, ik: v(),
      });
    });

    // ---- torso; each arm pivots at its hardpoint so the weapon pitches exactly like the sim's muzzle
    this.torso.position.y = d.torsoY;
    this.root.add(this.torso);
    this.torso.add(this.shell);
    meshes(this.shell, g.torso, pal);
    this.torso.add(this.base);
    if (g.base) meshes(this.base, g.base, pal);
    const armMount = (comp: MountDef["comp"]) => c.mounts.find((m) => m.comp === comp);
    (["larm", "rarm"] as const).forEach((comp, i) => {
      const arm = new THREE.Group();
      const m = armMount(comp);
      if (m) arm.position.set(...m.offset);
      else arm.position.set((i ? -1 : 1) * d.armX, d.armY, 0);
      this.torso.add(arm);
      if (g.arm) meshes(arm, g.arm[i], pal);
      this.arms.push(arm);
    });

    // ---- decals
    for (const place of DECAL_PLACES) {
      const d = decal(skin[decalPlace(place)]);
      const geo = d && decalOn(g, place);
      if (!d || !geo) continue;
      const mat = decalMaterial(d);
      pal.decals.push({ mat, base: mat.color.clone() });
      const m = new THREE.Mesh(geo, mat);
      m.receiveShadow = true;
      const onArm = g.arm && (place === "larm" || place === "rarm");
      (onArm ? this.arms[place === "larm" ? 0 : 1] : this.shell).add(m);
    }

    // ---- barrier bubble: a faceted sphere around the whole mech
    this.bubble = new THREE.Mesh(
      new THREE.IcosahedronGeometry(d.height * 0.62, 1),
      new THREE.MeshBasicMaterial({ color: 0x7fb4d8, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.bubble.position.y = d.height * 0.48;
    this.bubble.visible = false;
    this.root.add(this.bubble);

    // ---- jet flames, and parts that deploy with the ability
    for (const j of g.jets) {
      const node = new THREE.Group();
      node.position.set(...j.at);
      node.quaternion.setFromUnitVectors(Z_AXIS, _v.set(...j.dir));
      const core = new THREE.Mesh(FLAME, this.coreMat);
      core.scale.set(0.45, 0.45, 0.55);
      node.add(new THREE.Mesh(FLAME, this.flameMat), core);
      node.visible = false;
      this.torso.add(node);
      this.flames.push({ node, r: j.r });
    }
    for (const d of g.deploy) {
      const node = new THREE.Group();
      meshes(node, d.built, pal);
      this.hips.add(node);
      this.deploys.push({ node, dir: d.dir, low: d.low });
    }

    // ---- weapons
    c.mounts.forEach((mount, i) => {
      const node = new THREE.Group();
      const def = weaponOrNull(loadout.weapons[i]);
      const own = paint(skin[gunPlace(mount.id)]);
      if (def) meshes(node, weaponGeo(def), pal, def.color, own ? pal.coat(own) : pal.body);
      // shields are modelled for the left arm; the right arm gets the mirror image
      this.flip.push(def?.model === "shield" && mount.offset[0] < 0 ? -1 : 1);
      node.scale.x = this.flip[i];
      // shield chassis: the plate hangs on the torso, so it doesn't pitch with the arm and can swing round to the front
      this.turns.push(c.ability?.id === "shield" && def?.kind === "shield" && def.cover ? def.cover : null);
      if (mount.comp === "torso" || this.turns[i]) {
        node.position.set(...mount.offset);
        this.torso.add(node);
      } else {
        const arm = this.arms[mount.comp === "larm" ? 0 : 1];
        node.position.set(mount.offset[0] - arm.position.x, mount.offset[1] - arm.position.y, mount.offset[2] - arm.position.z);
        arm.add(node);
      }
      this.mountNodes.push(node);
      // a shield plate has nothing to stow: it stays beside its arm
      this.stows.push(c.ability?.id === "swap" && !!mount.stow && def?.kind !== "shield");
      this.stowT.push(0);
      this.turnT.push(0);
    });
  }

  setShield(on: boolean) {
    this.bubble.visible = on;
  }

  /** ability and status effects, applied in `update` */
  setFx(fx: MechFx) {
    this.fx = fx;
  }

  /**
   * Cosmetic ability and status effects (docs/models.md#ability-animation): jets heat up and blow flames (turbo,
   * jump, dash), deploying parts slide out (siege), repair drones, a frosty tint while slowed.
   */
  private effects(pose: Pose, speed: number, dt: number) {
    const ab = this.c.ability;
    const on = (pose.mode ?? 0) === 1 && !this.dead;
    const burst = this.fx.burst && !this.dead;
    let heatTo = 0;
    let thrustTo = 0;
    let heatRate = 1.2;
    if (ab?.id === "turbo") {
      // the windup heats the nozzles from black over the whole switch (it is the cooldown), the switch-off cools them
      heatTo = burst ? (on ? 0 : 1) : on ? 1 : 0;
      heatRate = 1 / Math.max(0.1, ab.cooldown);
      // sputtering as they get hot, then a steady burn that roars with speed
      thrustTo = burst ? Math.max(0, (this.heat - 0.6) / 0.4) * 0.35 : on ? 0.45 + 0.55 * Math.min(1, Math.abs(speed) / (this.c.speed * (ab.speedMul ?? 1))) : 0;
    } else if (ab?.id === "jump" || ab?.id === "dash") {
      thrustTo = burst ? 1 : 0;
      heatTo = thrustTo;
      heatRate = burst ? 6 : 0.7;
    }
    if (this.dead) heatRate = 2;
    this.heat += Math.sign(heatTo - this.heat) * Math.min(Math.abs(heatTo - this.heat), heatRate * dt);
    this.thrust += (thrustTo - this.thrust) * Math.min(1, dt * (thrustTo > this.thrust ? 14 : 5));
    this.pal.jet.emissiveIntensity = this.heat * 2.2;
    this.pal.jet.emissive.copy(HEAT_LOW).lerp(HEAT_HIGH, this.heat);
    const show = this.thrust > 0.02;
    this.flameMat.opacity = Math.min(1, this.thrust * 1.6) * (0.45 + Math.random() * 0.2);
    this.coreMat.opacity = Math.min(1, this.thrust * 1.6) * 0.7;
    const size = ab?.id === "turbo" ? GAME.turboFlame : 1;
    for (const f of this.flames) {
      f.node.visible = show;
      if (!show) continue;
      const len = f.r * (1.5 + 4.5 * this.thrust) * (0.85 + Math.random() * 0.3) * size;
      f.node.scale.set(f.r * 0.9 * size, f.r * 0.9 * size, len);
    }

    // siege: the jacks slide out until their pads reach the ground under the hips
    if (this.deploys.length) {
      const want = ab?.id === "siege" && on ? 1 : 0;
      this.deployT = this.posed ? clamp(this.deployT + Math.sign(want - this.deployT) * (dt / (STOW_TIME * 1.5)), 0, 1) : want;
      const k = this.deployT * this.deployT * (3 - 2 * this.deployT);
      for (const d of this.deploys) {
        const slide = k * Math.max(0, (d.low + this.hips.position.y) / Math.max(0.2, -d.dir[1]));
        d.node.position.set(d.dir[0] * slide, d.dir[1] * slide, d.dir[2] * slide);
      }
    }

    // self-repair drones live in the world, beside the mech
    const rep = this.dead ? 0 : this.fx.repair;
    if (rep && !this.drones) this.drones = new RepairDrones(this.c);
    if (this.drones) {
      if (this.root.parent && this.drones.group.parent !== this.root.parent) this.root.parent.add(this.drones.group);
      this.drones.update(dt, this.root.visible ? rep : 0, pose.x, pose.y, pose.z);
    }

    for (const { mat } of this.pal.coats) {
      mat.emissive.setHex(this.fx.slow && !this.dead ? FROST : 0);
      mat.emissiveIntensity = 0.3;
    }
  }

  // ---- stepping on real ground (spec: docs/models.md#animation)

  /** world xz of leg `l`'s rest spot (under its hip), `ahead` seconds along the velocity, into `out` */
  private restSpot(l: Leg, pose: Pose, ahead: number, out: THREE.Vector3) {
    const cy = Math.cos(pose.legYaw);
    const sy = Math.sin(pose.legYaw);
    const lx = (l.x + this.restFz * Math.sin(l.yaw)) * MECH_SCALE;
    const lz = (l.z + this.restFz * Math.cos(l.yaw)) * MECH_SCALE;
    out.x = pose.x + cy * lx + sy * lz + this.vx * ahead;
    out.z = pose.z - sy * lx + cy * lz + this.vz * ahead;
    return out;
  }

  /** ground under `p` (sets p.y) and its normal */
  private probe(p: THREE.Vector3, n: THREE.Vector3, pose: Pose, ground: GroundFn) {
    n.set(0, 1, 0);
    p.y = ground(p.x, p.z, pose.y, n);
    if (!(n.y > 0.2)) n.set(0, 1, 0);
  }

  /** where a step that lands in `ahead` seconds should land (l.to, l.nTo) */
  private landing(l: Leg, pose: Pose, ahead: number, ground: GroundFn) {
    this.probe(this.restSpot(l, pose, ahead, l.to), l.nTo, pose, ground);
    if (Math.abs(l.to.y - pose.y) <= MAX_REACH_Y * this.c.dims.legH) return;
    // a wall or a drop there: try right under the hip
    this.probe(this.restSpot(l, pose, 0, _v), _n, pose, ground);
    if (Math.abs(_v.y - pose.y) < Math.abs(l.to.y - pose.y)) {
      l.to.copy(_v);
      l.nTo.copy(_n);
    }
  }

  /** every foot down under its hip */
  private plant(pose: Pose, ground: GroundFn) {
    for (const l of this.legs) {
      this.probe(this.restSpot(l, pose, 0, l.pos), l.n, pose, ground);
      l.t = -1;
      l.force = false;
    }
    this.planted = true;
  }

  /** how far a planted foot is from where it should be now */
  private drift(l: Leg, pose: Pose, lead: number, D: number) {
    this.restSpot(l, pose, lead, _v);
    const e = Math.hypot(l.pos.x - _v.x, l.pos.z - _v.z);
    return l.force ? Math.max(e, 2 * D) : e;
  }

  /**
   * Planted feet stay pinned. A foot steps once it drifts more than `D` from its ideal spot (the rest spot led by the
   * velocity); a gait group lifts only while no foot is in the air, alternating, unless a foot is very far off.
   * Steady walking: each group swings for `T` while the other stands, and lands half a step ahead of its rest spot.
   */
  private step(pose: Pose, dt: number, ground: GroundFn) {
    const legH = this.c.dims.legH;
    const v = Math.hypot(this.vx, this.vz);
    // a foot lands about v·T/2 ahead of its hip: as fast as the legs may swing, but no further than they reach
    const vv = Math.max(v, 0.01);
    const T = Math.min(clamp((STEP_HALF * legH) / vv, SWING_MIN, SWING_MAX), (2 * STEP_REACH * legH) / vv);
    const D = Math.max(STEP_IDLE * legH, v * T);
    const lead = T * 0.5;
    // feet in the air follow their arc; the landing is re-aimed while the step is young
    for (const l of this.legs) {
      if (l.t < 0) continue;
      l.t = Math.min(1, l.t + dt / l.dur);
      if (l.t < 0.7) this.landing(l, pose, (1 - l.t) * l.dur + lead, ground);
      this.arc(l);
      if (l.t >= 1) l.t = -1;
    }
    // one planted foot a frame re-checks its ground (it may have been blown away)
    const c = this.legs[(this.check = (this.check + 1) % this.legs.length)];
    if (c.t < 0 && Math.abs(ground(c.pos.x, c.pos.z, pose.y) - c.pos.y) > 0.1 * legH) c.force = true;

    const err = [0, 0];
    let busy = false;
    for (const l of this.legs) {
      if (l.t >= 0) busy = true;
      else err[l.group] = Math.max(err[l.group], this.drift(l, pose, lead, D));
    }
    let g = -1;
    if (!busy) for (const i of [0, 1]) if (err[i] > D && (g < 0 || err[i] > err[g] || (err[i] === err[g] && i !== this.lastGroup))) g = i;
    if (g >= 0) this.lastGroup = g;
    for (const l of this.legs) {
      if (l.t >= 0) continue;
      const e = this.drift(l, pose, lead, D);
      // way off (a sudden start or turn): step out of turn
      if ((l.group === g && e > D * 0.3) || e > Math.max(D * 2.5, legH * 0.6)) this.lift(l, pose, T, lead, ground);
    }
  }

  private lift(l: Leg, pose: Pose, T: number, lead: number, ground: GroundFn) {
    l.from.copy(l.pos);
    l.nFrom.copy(l.n);
    l.t = 0;
    l.dur = T;
    l.force = false;
    this.landing(l, pose, T + lead, ground);
    const legH = this.c.dims.legH;
    l.lift = clamp(Math.hypot(l.to.x - l.from.x, l.to.z - l.from.z) * 0.35, 0.04 * legH, 0.25 * legH);
  }

  /** a foot mid-step: up, across and down, clearing the higher end of the step (a ledge) by `lift` */
  private arc(l: Leg) {
    const t = l.t;
    // stepping up: rise a little before moving across
    const delay = clamp((l.to.y - l.from.y) / this.c.dims.legH, 0, 0.5) * 0.5;
    const u = clamp((t - delay) / (1 - delay), 0, 1);
    const s = u * u * (3 - 2 * u);
    const top = Math.max(l.from.y, l.to.y) + l.lift;
    l.pos.x = l.from.x + (l.to.x - l.from.x) * s;
    l.pos.z = l.from.z + (l.to.z - l.from.z) * s;
    l.pos.y = t < 0.5 ? l.from.y + (top - l.from.y) * Math.sin(t * Math.PI) : top + (l.to.y - top) * (1 - Math.cos((t - 0.5) * Math.PI));
    l.n.lerpVectors(l.nFrom, l.nTo, s).normalize();
  }

  /** two-bone IK to an ankle target relative to the hip joint (design units): [thigh, shin, sideways lean] */
  private ik(dx: number, dy: number, dz: number, k: number): [number, number, number] {
    const L1 = this.thighLen;
    const L2 = this.shinLen;
    // lean the leg's plane towards the target, then solve in the plane
    const lean = clamp(Math.atan2(dx, -dy), -0.5, 0.5);
    const ty = dy * Math.cos(lean) - dx * Math.sin(lean);
    const len = Math.hypot(dz, ty) || 1e-6;
    const d = clamp(len, Math.abs(L1 - L2) + 0.02, L1 + L2 - 0.02);
    const alpha = Math.acos(clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1));
    const th = Math.atan2(-dz, -ty) - k * alpha;
    const kz = -L1 * Math.sin(th);
    const ky = -L1 * Math.cos(th);
    const sh = Math.atan2(-((d / len) * dz - kz), -((d / len) * ty - ky)) - th;
    return [th, Math.atan2(Math.sin(sh), Math.cos(sh)), lean];
  }

  /**
   * `ground`: ground probe (see GroundFn) for planting the feet on real ground. Without it the legs just
   * play a walk cycle on a level floor (menus, the hangar).
   */
  update(pose: Pose, speed: number, dt: number, airborne = false, ground?: GroundFn) {
    this.root.position.set(pose.x, pose.y, pose.z);
    this.root.rotation.y = pose.legYaw;
    this.torso.rotation.y = pose.torsoYaw - pose.legYaw;
    const pitch = Math.max(-0.6, Math.min(0.8, pose.pitch));
    for (const a of this.arms) a.rotation.x = -pitch;
    const mode = pose.mode ?? 0;
    const rolls = this.c.ability?.id === "roll";
    this.rollT += ((rolls && mode === 1 && !this.dead ? 1 : 0) - this.rollT) * Math.min(1, dt * 8);
    const rt = this.rollT > 0.01 ? this.rollT : 0;
    this.c.mounts.forEach((mount, i) => {
      const node = this.mountNodes[i];
      // swap: the inactive set moves to its stow pose (top weapons fold onto the back, arm weapons slide back
      // along the forearm), eased over STOW_TIME; the hit boxes use the same pose (weaponPlace)
      const want = this.stows[i] && !mountActive(this.c, i, mode) ? 1 : 0;
      const t = (this.stowT[i] = this.posed ? Math.max(0, Math.min(1, this.stowT[i] + Math.sign(want - this.stowT[i]) * (dt / STOW_TIME))) : want);
      const k = t * t * (3 - 2 * t);
      // an arm weapon's node sits in the arm, which already pitches with the aim
      const arm = mount.comp === "torso" ? null : this.arms[mount.comp === "larm" ? 0 : 1];
      const pl = weaponPlace(this.dc, i, arm ? 0 : pitch, k); // design space, like the node
      if (arm) node.position.set(pl.at[0] - arm.position.x, pl.at[1] - arm.position.y, pl.at[2] - arm.position.z);
      else node.position.set(...pl.at);
      node.rotation.set(-pl.pitch, pl.turn, 0);
      const cv = this.turns[i];
      if (cv) {
        // guard: the plate swings from beside the arm to the front (same place as the hit box, coverFrontZ)
        const tt = (this.turnT[i] = this.posed ? Math.max(0, Math.min(1, this.turnT[i] + Math.sign(mode - this.turnT[i]) * (dt / STOW_TIME))) : mode);
        const kt = tt * tt * (3 - 2 * tt);
        const f = this.flip[i];
        const th = -f * kt * (Math.PI / 2);
        const [cx, , cz] = SHIELD_CENTRE;
        // the plate's centre after the turn (the node is mirrored first on the right arm), and where it should end up
        const rx = f * cx * Math.cos(th) + cz * Math.sin(th);
        const rz = -f * cx * Math.sin(th) + cz * Math.cos(th);
        const wz = coverFrontZ(this.dc, { out: cv.out / MECH_SCALE, half: [cv.half[0] / MECH_SCALE, cv.half[1] / MECH_SCALE, cv.half[2] / MECH_SCALE] });
        const o = this.dc.mounts[i].offset;
        node.position.set(o[0] * (1 - kt) - rx * kt, o[1], o[2] * (1 - kt) + (wz - rz) * kt);
        node.rotation.set(0, th, 0);
      }
      // roll: the weapons retract into the ball, shrinking as they sink towards its centre
      if (rt) {
        node.position.multiplyScalar(1 - rt);
        if (arm) node.position.add(_v.copy(arm.position).multiplyScalar(-rt));
      }
      const s = 1 - 0.8 * rt;
      node.scale.set(this.flip[i] * s, s, s);
      // destroyed weapons disappear
      node.visible = (this.dead || !((this.offline >> i) & 1)) && rt < 0.98;
    });
    this.posed = true;

    const rig = this.spec.leg;
    const k = rig.knee;
    const S = MECH_SCALE;
    const legH = this.dc.dims.legH;
    this.airT += ((airborne ? 1 : 0) - this.airT) * Math.min(1, dt * 10);
    this.deadT += ((this.dead ? 1 : 0) - this.deadT) * Math.min(1, dt * 4);
    const air = this.airT > 0.01 ? this.airT : 0;
    const dead = this.deadT > 0.001 ? this.deadT : 0;
    // walk cycle on top of the rest pose, for a level floor (no ground to plant on)
    let amp = Math.min(1, Math.abs(speed) / (this.c.speed * 0.6));
    // fast mechs take longer strides rather than faster ones (the same floor as SWING_MIN on real ground)
    const stride = Math.max(this.c.dims.legH * 1.1, Math.abs(speed) * SWING_MIN * 2);
    this.phase += (speed * dt * Math.PI) / stride;
    let bob = Math.abs(Math.sin(this.phase)) * 0.18 * amp;

    // on real ground the feet are planted and step (see step())
    if (ground) {
      const moved = Math.hypot(pose.x - this.lastX, pose.z - this.lastZ);
      if (!(moved < 20)) {
        // first frame, or a teleport (respawn)
        this.vx = this.vz = 0;
        this.planted = false;
      } else if (dt > 0) {
        const kv = Math.min(1, dt * 8);
        this.vx += ((pose.x - this.lastX) / dt - this.vx) * kv;
        this.vz += ((pose.z - this.lastZ) / dt - this.vz) * kv;
      }
      this.lastX = pose.x;
      this.lastZ = pose.z;
    }
    if (!ground || air > 0.5 || rt) this.planted = false;
    else if (!this.planted) this.plant(pose, ground);
    else if (!this.dead) this.step(pose, dt, ground);
    if (this.planted) {
      amp = Math.min(1, Math.hypot(this.vx, this.vz) / (this.c.speed * 0.6));
      // the body dips while a foot is in the air
      bob = 0;
      for (const l of this.legs) if (l.t >= 0) bob = Math.max(bob, Math.sin(l.t * Math.PI) * 0.12 * amp);
      // ankle targets in root space
      const cy = Math.cos(pose.legYaw);
      const sy = Math.sin(pose.legYaw);
      const a = rig.ankle * S;
      for (const l of this.legs) {
        const wx = l.pos.x + l.n.x * a - pose.x;
        const wz = l.pos.z + l.n.z * a - pose.z;
        l.ik.set((cy * wx - sy * wz) / S, (l.pos.y + l.n.y * a - pose.y) / S, (sy * wx + cy * wz) / S);
      }
      // sink the hips (fast) so the lowest foot can still be reached
      const reach = 0.98 * (this.thighLen + this.shinLen);
      let want = 0;
      for (const l of this.legs) {
        const hx = l.ik.x - l.x;
        const hz = l.ik.z - l.z;
        want = Math.min(want, l.ik.y + Math.sqrt(Math.max(0, reach * reach - hx * hx - hz * hz)) - l.y - legH);
      }
      want = Math.max(-MAX_DROP * legH, want) * (1 - dead);
      this.bodyDy += (want - this.bodyDy) * Math.min(1, dt * (want < this.bodyDy ? 25 : 6));
    } else {
      this.bodyDy *= 1 - Math.min(1, dt * 6);
    }
    bob *= 1 - air;
    const slump = dead * legH * 0.55;
    // rolled up: the ball sits on the ground (its radius is the torso's half height) and the legs are tucked inside;
    // the hips keep their place against the torso, so legs mounted on the ball stay on it
    const ball = this.dc.dims.torso[1];
    const sink = this.bodyDy - bob - slump;
    this.hips.position.y = (legH + sink) * (1 - rt) + (ball - this.dc.dims.torsoY + legH) * rt;
    this.torso.position.y = (this.dc.dims.torsoY + sink) * (1 - rt) + ball * rt;

    this.legs.forEach((l) => {
      let th = rig.thigh;
      let sh = rig.shin;
      let yaw = l.yaw;
      /** sideways lean of the leg, and the sole's pitch and roll to lie on the ground */
      let lean = 0;
      let fp = 0;
      let fr = 0;
      // the leg plane's forward, in the root's frame (world, for the ground normal)
      const fx = Math.sin(pose.legYaw + l.yaw);
      const fz = Math.cos(pose.legYaw + l.yaw);
      if (this.planted) {
        // relative to the hip joint, turned into the leg's plane
        const rx = l.ik.x - l.x;
        const ry = l.ik.y - this.hips.position.y - l.y;
        const rz = l.ik.z - l.z;
        const c = Math.cos(l.yaw);
        const s = Math.sin(l.yaw);
        [th, sh, lean] = this.ik(rx * c - rz * s, ry, rx * s + rz * c, k);
        fp = clamp(Math.atan2(l.n.x * fx + l.n.z * fz, l.n.y), -0.6, 0.6);
        fr = clamp(Math.atan2(l.n.z * fx - l.n.x * fz, l.n.y), -0.6, 0.6);
      } else if (!ground) {
        // phase runs backwards when walking backwards, so the swing reverses by itself.
        // The knee folds during the swing half (foot returning), for either direction.
        const ph = this.phase + l.gait;
        if (l.yaw) {
          // a splayed leg swings about the vertical and lifts while it returns
          yaw += l.side * Math.sin(ph) * 0.35 * amp;
          th -= k * Math.max(0, -Math.cos(ph)) * 0.3 * amp;
        } else {
          th += Math.sin(ph) * 0.5 * amp;
          sh += k * Math.max(0, -Math.cos(ph)) * 0.7 * amp;
        }
      }
      const live = (1 - air) * (1 - dead);
      // tuck while airborne
      th += (rig.thigh - k * (0.5 + (l.side < 0 ? 0.25 : 0)) - th) * air;
      sh += (rig.shin + k * 0.9 - sh) * air;
      // kneel (or curl up) when dead
      const [dth, dsh] = rig.dead ?? [-k * 1.1, k * 1.9];
      th += (dth - th) * dead;
      sh += (dsh - sh) * dead;
      l.thigh.scale.setScalar(1 - 0.98 * rt);
      l.thigh.visible = rt < 0.98;
      l.thigh.rotation.y = yaw;
      l.thigh.rotation.x = th;
      l.thigh.rotation.z = lean * live - (l.yaw ? 0 : l.side * dead * 0.5);
      l.shin.rotation.x = sh;
      l.foot.rotation.x = fp * live - (th + sh);
      l.foot.rotation.z = (fr - lean) * live;
    });

    this.torso.rotation.x = dead * 0.5;
    if (rolls) {
      // the ball spins with how it actually moves (about the axis across its velocity, by distance / radius) while
      // the torso and its weapons keep aiming; standing, it is upright and turns with the torso
      if (rt) {
        let mx = this.vx;
        let mz = this.vz;
        if (!ground) (mx = Math.sin(pose.legYaw) * speed), (mz = Math.cos(pose.legYaw) * speed);
        const v = Math.hypot(mx, mz);
        if (v > 1e-3) this.ballQ.premultiply(_q.setFromAxisAngle(_v.set(mz / v, 0, -mx / v), (v * dt) / this.c.dims.torso[1]));
      } else this.ballQ.setFromAxisAngle(Y_AXIS, pose.torsoYaw);
      _q.setFromAxisAngle(Y_AXIS, -pose.torsoYaw).multiply(this.ballQ);
      this.shell.quaternion.identity().slerp(_q, rt);
    }
    // standing, the base cancels the torso's turn; rolled, it spins with the rest of the ball
    _q2.setFromAxisAngle(Y_AXIS, -this.torso.rotation.y);
    this.base.quaternion.copy(rolls ? _q2.slerp(this.shell.quaternion, rt) : _q2);
    this.effects(pose, speed, dt);
  }

  /** `offline`: bitmask of destroyed weapons (bit = mount index); their models disappear (applied in `update`) */
  setState(alive: boolean, offline = 0) {
    this.dead = !alive;
    this.offline = offline;
    for (const c of [...this.pal.coats, ...this.pal.decals]) c.mat.color.copy(c.base).multiplyScalar(alive ? 1 : 0.25);
    this.pal.accent.emissiveIntensity = alive ? 0.08 : 0;
    this.pal.glass.emissiveIntensity = alive ? 0.25 : 0;
  }

  isAlive() {
    return !this.dead;
  }

  dispose() {
    this.root.removeFromParent();
    this.pal.dispose();
    this.bubble.geometry.dispose();
    (this.bubble.material as THREE.Material).dispose();
    this.flameMat.dispose();
    this.coreMat.dispose();
    this.drones?.dispose();
  }
}

export const PLAYER_COLORS = [0xc8813a, 0x5d86b8, 0x8fb35a, 0xa86a8a, 0xd9b23c, 0x8a7bb8, 0x5fa89a, 0xb8584d];
export const TEAM_COLORS = [0x5d86b8, 0xb8584d];

/** Standalone weapon model with its own materials (hangar carousel). */
export class WeaponModel {
  root = new THREE.Group();
  private pal: Palette;

  constructor(def: WeaponDef, coat: Paint | null = null) {
    this.pal = new Palette(0x8a8f86, 0xc8813a, coat);
    const g = new THREE.Group();
    meshes(g, weaponGeo(def), this.pal, def.color);
    // spin about the model's own centre (its bounds seen from above), not the hardpoint
    const c = new THREE.Box3().setFromObject(g).getCenter(new THREE.Vector3());
    g.position.set(-c.x, 0, -c.z);
    this.root.add(g);
  }

  dispose() {
    this.root.removeFromParent();
    this.pal.dispose();
  }
}
