/**
 * Mech and weapon rendering: rig, animation and materials. The shapes themselves are
 * code in src/models/ (spec: docs/models.md); geometry is built once per chassis / weapon and shared.
 */
import * as THREE from "three";
import { BARREL, type ChassisDef, type MountDef } from "../content/mechs";
import { weaponOrNull, type WeaponDef } from "../content/weapons";
import type { Loadout } from "../content/loadout";
import type { Pose } from "../sim/kinematics";
import { Parts, type Mat } from "../models/kit";
import { legLengths, MECH_MODELS, type MechSpec } from "../models/mechs";
import { CLASS_SCALE, WEAPON_MODELS } from "../models/weapons";

type Built = [Mat, THREE.BufferGeometry][];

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

function chassisGeo(c: ChassisDef): ChassisGeo {
  let g = chassisCache.get(c.id);
  if (g) return g;
  const spec = MECH_MODELS[c.id] ?? MECH_MODELS.bastion;
  const [thighLen, shinLen] = legLengths(c, spec.leg);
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
  };
  chassisCache.set(c.id, g);
  return g;
}

const weaponCache = new Map<string, Built>();

function weaponGeo(def: WeaponDef): Built {
  const key = `${def.model}:${def.cls}`;
  let g = weaponCache.get(key);
  if (!g) {
    g = make((p) => WEAPON_MODELS[def.model](p, BARREL[def.cls], CLASS_SCALE[def.cls])).build();
    weaponCache.set(key, g);
  }
  return g;
}

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------

class Palette {
  body: THREE.MeshStandardMaterial;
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
  private glows = new Map<number, THREE.MeshStandardMaterial>();

  constructor(body: number, accent: number) {
    this.body = new THREE.MeshStandardMaterial({ color: body, metalness: 0.25, roughness: 0.65, flatShading: true });
    this.accent = new THREE.MeshStandardMaterial({
      color: accent,
      emissive: accent,
      emissiveIntensity: 0.08,
      roughness: 0.6,
      flatShading: true,
    });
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
    return [this.body, this.dark, this.metal, this.accent, this.glass, ...this.glows.values()];
  }

  setOpacity(a: number) {
    for (const m of this.all()) {
      m.transparent = a < 1;
      m.opacity = a;
      m.depthWrite = a >= 1;
    }
  }

  dispose() {
    for (const m of this.all()) m.dispose();
  }
}

function meshes(into: THREE.Object3D, built: Built, pal: Palette, glow = 0xffffff) {
  for (const [mat, geo] of built) {
    const m = new THREE.Mesh(geo, pal.get(mat, glow));
    m.castShadow = true;
    m.receiveShadow = true;
    into.add(m);
  }
}

// ---------------------------------------------------------------------------
// Mech
// ---------------------------------------------------------------------------

interface Leg {
  thigh: THREE.Group;
  shin: THREE.Group;
  foot: THREE.Group;
}

export class MechModel {
  root = new THREE.Group();
  private hips = new THREE.Group();
  private torso = new THREE.Group();
  private arms: THREE.Group[] = [];
  private legs: Leg[] = [];
  private mountNodes: THREE.Group[] = [];
  private pal: Palette;
  private spec: MechSpec;
  private phase = 0;
  private deadT = 0;
  private airT = 0;
  private dead = false;
  private c: ChassisDef;

  constructor(c: ChassisDef, loadout: Loadout, accent: number) {
    this.c = c;
    const d = c.dims;
    const g = chassisGeo(c);
    this.spec = g.spec;
    const pal = (this.pal = new Palette(c.color, accent));

    // ---- legs (index 0 = left, +X)
    this.hips.position.y = d.legH;
    this.root.add(this.hips);
    meshes(this.hips, g.hips, pal);
    [1, -1].forEach((side, i) => {
      const thigh = new THREE.Group();
      thigh.position.set(side * d.legX, 0, 0);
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
      this.legs.push({ thigh, shin, foot });
    });

    // ---- torso; each arm pivots at its hardpoint so the weapon pitches exactly like the sim's muzzle
    this.torso.position.y = d.torsoY;
    this.root.add(this.torso);
    meshes(this.torso, g.torso, pal);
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

    // ---- weapons
    c.mounts.forEach((mount, i) => {
      const node = new THREE.Group();
      const def = weaponOrNull(loadout.weapons[i]);
      if (def) meshes(node, weaponGeo(def), pal, def.color);
      if (mount.comp === "torso") {
        node.position.set(...mount.offset);
        this.torso.add(node);
      } else {
        const arm = this.arms[mount.comp === "larm" ? 0 : 1];
        node.position.set(mount.offset[0] - arm.position.x, mount.offset[1] - arm.position.y, mount.offset[2] - arm.position.z);
        arm.add(node);
      }
      this.mountNodes.push(node);
    });
  }

  update(pose: Pose, speed: number, dt: number, airborne = false) {
    this.root.position.set(pose.x, pose.y, pose.z);
    this.root.rotation.y = pose.legYaw;
    this.torso.rotation.y = pose.torsoYaw - pose.legYaw;
    const pitch = Math.max(-0.6, Math.min(0.8, pose.pitch));
    for (const a of this.arms) a.rotation.x = -pitch;
    this.c.mounts.forEach((mount, i) => {
      if (mount.comp === "torso") this.mountNodes[i].rotation.x = -pitch;
    });

    const rig = this.spec.leg;
    const k = rig.knee;
    // walk cycle on top of the rest pose
    const amp = Math.min(1, Math.abs(speed) / (this.c.speed * 0.6));
    const stride = this.c.dims.legH * 1.1;
    this.phase += (speed * dt * Math.PI) / stride;
    const dir = speed < 0 ? -1 : 1;
    this.airT += ((airborne ? 1 : 0) - this.airT) * Math.min(1, dt * 10);
    this.deadT += ((this.dead ? 1 : 0) - this.deadT) * Math.min(1, dt * 4);
    const air = this.airT > 0.01 ? this.airT : 0;
    const dead = this.deadT > 0.001 ? this.deadT : 0;
    this.legs.forEach((l, i) => {
      const ph = this.phase + i * Math.PI;
      let th = rig.thigh + Math.sin(ph) * 0.5 * amp * dir;
      let sh = rig.shin + k * Math.max(0, Math.sin(ph + Math.PI / 2)) * 0.7 * amp;
      // tuck while airborne
      th += (rig.thigh - k * (0.5 + i * 0.25) - th) * air;
      sh += (rig.shin + k * 0.9 - sh) * air;
      // kneel when dead
      th += (-k * 1.1 - th) * dead;
      sh += (k * 1.9 - sh) * dead;
      l.thigh.rotation.x = th;
      l.thigh.rotation.z = (i ? 1 : -1) * dead * 0.5;
      l.shin.rotation.x = sh;
      l.foot.rotation.x = -(th + sh);
    });

    const bob = Math.abs(Math.sin(this.phase)) * 0.18 * amp * (1 - air);
    const slump = dead * this.c.dims.legH * 0.55;
    this.hips.position.y = this.c.dims.legH - bob - slump;
    this.torso.position.y = this.c.dims.torsoY - bob - slump;
    this.torso.rotation.x = dead * 0.5;
  }

  /** `offline`: bitmask of destroyed weapons (bit = mount index); their models disappear */
  setState(alive: boolean, offline = 0) {
    this.dead = !alive;
    this.mountNodes.forEach((n, i) => (n.visible = !alive || !((offline >> i) & 1)));
    this.pal.body.color.setHex(this.c.color).multiplyScalar(alive ? 1 : 0.25);
    this.pal.accent.emissiveIntensity = alive ? 0.08 : 0;
    this.pal.glass.emissiveIntensity = alive ? 0.25 : 0;
  }

  /** fade the whole model (used for carousel neighbours) */
  setOpacity(a: number) {
    this.pal.setOpacity(a);
  }

  isAlive() {
    return !this.dead;
  }

  dispose() {
    this.root.removeFromParent();
    this.pal.dispose();
  }
}

export const PLAYER_COLORS = [0xc8813a, 0x5d86b8, 0x8fb35a, 0xa86a8a, 0xd9b23c, 0x8a7bb8, 0x5fa89a, 0xb8584d];
export const TEAM_COLORS = [0x5d86b8, 0xb8584d];

/** Standalone weapon model with its own materials (hangar carousel). */
export class WeaponModel {
  root = new THREE.Group();
  private pal = new Palette(0x8a8f86, 0xc8813a);

  constructor(def: WeaponDef) {
    const g = new THREE.Group();
    meshes(g, weaponGeo(def), this.pal, def.color);
    // centre the model on its length
    g.position.z = -BARREL[def.cls] / 2;
    this.root.add(g);
  }

  setOpacity(a: number) {
    this.pal.setOpacity(a);
  }

  dispose() {
    this.root.removeFromParent();
    this.pal.dispose();
  }
}
