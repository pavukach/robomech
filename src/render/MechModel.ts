import * as THREE from "three";
import { BARREL, type ChassisDef } from "../content/mechs";
import { weaponOrNull, type WeaponDef } from "../content/weapons";
import type { Loadout } from "../content/loadout";
import type { Pose } from "../sim/kinematics";

const BOX = new THREE.BoxGeometry(1, 1, 1);
const CYL = new THREE.CylinderGeometry(0.5, 0.5, 1, 12).rotateX(Math.PI / 2); // along Z
const CLASS_SCALE = { light: 0.75, medium: 1, heavy: 1.35 };

interface Mats {
  body: THREE.MeshStandardMaterial;
  dark: THREE.MeshStandardMaterial;
  accent: THREE.MeshStandardMaterial;
  glass: THREE.MeshStandardMaterial;
  glow: Map<number, THREE.MeshStandardMaterial>;
}

function box(mat: THREE.Material, w: number, h: number, d: number, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(BOX, mat);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function cyl(mat: THREE.Material, r: number, len: number, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(CYL, mat);
  m.scale.set(r * 2, r * 2, len);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}

function glowMat(mats: Mats, color: number) {
  let m = mats.glow.get(color);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.5 });
    mats.glow.set(color, m);
  }
  return m;
}

/** Weapon mesh built along +Z, muzzle at z = barrel length. */
export function buildWeapon(def: WeaponDef, mats: Mats): THREE.Group {
  const g = new THREE.Group();
  const s = CLASS_SCALE[def.cls];
  const len = BARREL[def.cls];
  const glow = glowMat(mats, def.color);
  switch (def.model) {
    case "smg":
      g.add(box(mats.dark, 0.35 * s, 0.4 * s, 0.9 * s, 0, 0, 0));
      g.add(cyl(mats.body, 0.07 * s, len, 0, 0.05, len / 2));
      g.add(box(mats.body, 0.12 * s, 0.4 * s, 0.25 * s, 0, -0.3 * s, -0.1));
      break;
    case "laser":
      g.add(box(mats.body, 0.4 * s, 0.4 * s, 1.0 * s));
      g.add(cyl(mats.dark, 0.1 * s, len, 0, 0, len / 2));
      g.add(cyl(glow, 0.13 * s, 0.12, 0, 0, len));
      break;
    case "cannon":
      g.add(box(mats.dark, 0.6 * s, 0.6 * s, 1.1 * s));
      g.add(cyl(mats.body, 0.16 * s, len, 0, 0, len / 2));
      g.add(cyl(mats.dark, 0.22 * s, 0.3, 0, 0, len - 0.15));
      break;
    case "pod": {
      g.add(box(mats.body, 0.9 * s, 0.7 * s, len * 0.9, 0, 0, len * 0.4));
      for (let i = 0; i < 4; i++) {
        const x = ((i % 2) - 0.5) * 0.4 * s;
        const y = (Math.floor(i / 2) - 0.5) * 0.3 * s;
        g.add(cyl(glow, 0.1 * s, 0.05, x, y, len * 0.86));
      }
      break;
    }
    case "plasma":
      g.add(cyl(mats.dark, 0.3 * s, 1.0 * s, 0, 0, 0.2));
      g.add(cyl(mats.body, 0.13 * s, len, 0, 0, len / 2));
      for (let i = 0; i < 3; i++) g.add(cyl(glow, 0.2 * s, 0.08, 0, 0, 0.4 + i * 0.35 * s));
      break;
    case "rail":
      g.add(box(mats.dark, 0.6 * s, 0.6 * s, 1.2 * s));
      g.add(box(mats.body, 0.1 * s, 0.14 * s, len, 0.16 * s, 0, len / 2));
      g.add(box(mats.body, 0.1 * s, 0.14 * s, len, -0.16 * s, 0, len / 2));
      g.add(box(glow, 0.06 * s, 0.06 * s, len * 0.95, 0, 0, len / 2));
      break;
    case "salvo": {
      g.add(box(mats.body, 1.1 * s, 0.85 * s, len * 0.9, 0, 0, len * 0.4));
      for (let i = 0; i < 6; i++) {
        const x = ((i % 3) - 1) * 0.32 * s;
        const y = (Math.floor(i / 3) - 0.5) * 0.36 * s;
        g.add(cyl(glow, 0.1 * s, 0.05, x, y, len * 0.86));
      }
      break;
    }
    case "gatling": {
      g.add(box(mats.dark, 0.7 * s, 0.6 * s, 0.9 * s));
      g.add(cyl(mats.body, 0.22 * s, 0.25, 0, 0, 0.55 * s));
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        g.add(cyl(mats.body, 0.06 * s, len, Math.cos(a) * 0.17 * s, Math.sin(a) * 0.17 * s, len / 2));
      }
      g.add(cyl(glow, 0.2 * s, 0.06, 0, 0, len));
      break;
    }
    case "seer":
      g.add(box(mats.dark, 0.3 * s, 0.35 * s, 0.9 * s));
      g.add(cyl(mats.body, 0.045 * s, len * 1.15, 0, 0.02, len * 0.55));
      g.add(cyl(mats.dark, 0.1 * s, 0.35 * s, 0, 0.26 * s, 0.1 * s));
      g.add(cyl(glow, 0.07 * s, 0.05, 0, 0.26 * s, 0.3 * s));
      break;
    case "revolver":
      g.add(box(mats.dark, 0.3 * s, 0.45 * s, 0.7 * s, 0, -0.1 * s, -0.1));
      g.add(cyl(mats.body, 0.24 * s, 0.5 * s, 0, 0.05 * s, 0.25 * s));
      g.add(cyl(mats.body, 0.09 * s, len, 0, 0.12 * s, len / 2));
      g.add(cyl(glow, 0.1 * s, 0.05, 0, 0.12 * s, len));
      break;
    case "twin":
      g.add(box(mats.dark, 0.9 * s, 0.6 * s, 1.1 * s));
      for (const x of [-0.26, 0.26]) {
        g.add(cyl(mats.body, 0.14 * s, len, x * s, 0, len / 2));
        g.add(cyl(mats.dark, 0.2 * s, 0.3, x * s, 0, len - 0.15));
      }
      break;
  }
  return g;
}

export class MechModel {
  root = new THREE.Group();
  private hips = new THREE.Group();
  private torso = new THREE.Group();
  private arms: THREE.Group[] = [];
  private legs: { thigh: THREE.Group; shin: THREE.Group }[] = [];
  private mountNodes: THREE.Group[] = [];
  private mats: Mats;
  private phase = 0;
  private deadT = 0;
  private airT = 0;
  private dead = false;
  private c: ChassisDef;

  constructor(c: ChassisDef, loadout: Loadout, accent: number) {
    this.c = c;
    const d = c.dims;
    this.mats = {
      body: new THREE.MeshStandardMaterial({ color: c.color, metalness: 0.55, roughness: 0.5 }),
      dark: new THREE.MeshStandardMaterial({ color: 0x2b2e34, metalness: 0.6, roughness: 0.6 }),
      accent: new THREE.MeshStandardMaterial({ color: accent, emissive: accent, emissiveIntensity: 0.08, roughness: 0.6 }),
      glass: new THREE.MeshStandardMaterial({ color: 0x1c2226, emissive: 0xe3a33b, emissiveIntensity: 0.25, metalness: 0.8, roughness: 0.25 }),
      glow: new Map(),
    };
    const m = this.mats;

    // ---- legs
    this.hips.position.y = d.legH;
    this.root.add(this.hips);
    this.hips.add(box(m.dark, d.legX * 2 + 0.4, 0.6, d.legBox[2] * 1.1));
    const thighLen = d.legH * 0.52;
    const shinLen = d.legH - thighLen - 0.35;
    for (const side of [1, -1]) {
      const thigh = new THREE.Group();
      thigh.position.set(side * d.legX, 0, 0);
      this.hips.add(thigh);
      thigh.add(box(m.body, d.legBox[0] * 0.55, thighLen, d.legBox[2] * 0.9, 0, -thighLen / 2, 0));
      thigh.add(box(m.dark, d.legBox[0] * 0.6, 0.5, 0.5, 0, 0, 0));
      const shin = new THREE.Group();
      shin.position.y = -thighLen;
      thigh.add(shin);
      shin.add(box(m.body, d.legBox[0] * 0.45, shinLen, d.legBox[2] * 0.75, 0, -shinLen / 2, -0.1));
      shin.add(box(m.accent, d.legBox[0] * 0.47, 0.25, d.legBox[2] * 0.3, 0, -shinLen * 0.3, d.legBox[2] * 0.3));
      shin.add(box(m.dark, d.legBox[0] * 0.7, 0.35, d.legBox[2] * 1.6, 0, -shinLen - 0.17, 0.15));
      this.legs.push({ thigh, shin });
    }

    // ---- torso
    this.torso.position.y = d.torsoY;
    this.root.add(this.torso);
    const t = d.torso;
    this.torso.add(box(m.body, t[0] * 2, t[1] * 2, t[2] * 2));
    this.torso.add(box(m.dark, t[0] * 2.05, t[1] * 0.3, t[2] * 1.6, 0, -t[1] * 0.9, 0));
    this.torso.add(box(m.glass, t[0] * 0.9, t[1] * 0.45, 0.2, 0, t[1] * 0.35, t[2] + 0.05));
    this.torso.add(box(m.accent, t[0] * 2.02, 0.18, t[2] * 2.02, 0, -t[1] * 0.3, 0));
    this.torso.add(box(m.dark, t[0] * 1.2, t[1] * 0.6, t[2] * 0.5, 0, t[1] * 0.3, -t[2] - 0.2));
    this.torso.add(box(m.dark, 0.08, 1.2, 0.08, -t[0] * 0.7, t[1] + 0.6, -t[2] * 0.5));

    for (const side of [1, -1]) {
      const arm = new THREE.Group();
      arm.position.set(side * d.armX, d.armY, 0);
      this.torso.add(arm);
      const a = d.arm;
      arm.add(box(m.body, a[0] * 2, a[1] * 2, a[2] * 2));
      arm.add(box(m.dark, a[0] * 2.1, a[1] * 0.5, a[2] * 1.2, 0, a[1] * 0.8, 0));
      arm.add(box(m.accent, a[0] * 2.05, 0.15, a[2] * 1.5, 0, -a[1] * 0.4, 0));
      this.arms.push(arm);
    }

    // ---- weapons
    c.mounts.forEach((mount, i) => {
      const node = new THREE.Group();
      const def = weaponOrNull(loadout.weapons[i]);
      if (def) node.add(buildWeapon(def, m));
      if (mount.comp === "torso") {
        node.position.set(mount.offset[0], mount.offset[1], mount.offset[2]);
        this.torso.add(node);
      } else {
        const arm = this.arms[mount.comp === "larm" ? 0 : 1];
        node.position.set(mount.offset[0] - arm.position.x, mount.offset[1] - arm.position.y, mount.offset[2]);
        // arm pitches separately; compensate so node pitch is absolute
        arm.add(node);
      }
      this.mountNodes.push(node);
    });

    this.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = true;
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

    // walk cycle
    const amp = Math.min(1, Math.abs(speed) / (this.c.speed * 0.6));
    const stride = this.c.dims.legH * 1.1;
    this.phase += (speed * dt * Math.PI) / stride;
    const dir = speed < 0 ? -1 : 1;
    this.legs.forEach((l, i) => {
      const ph = this.phase + i * Math.PI;
      l.thigh.rotation.x = Math.sin(ph) * 0.5 * amp * dir;
      l.shin.rotation.x = Math.max(0, Math.sin(ph + Math.PI / 2)) * 0.7 * amp;
    });
    // tuck legs while airborne
    this.airT += ((airborne ? 1 : 0) - this.airT) * Math.min(1, dt * 10);
    if (this.airT > 0.01) {
      this.legs.forEach((l, i) => {
        l.thigh.rotation.x = l.thigh.rotation.x * (1 - this.airT) - this.airT * (0.5 + i * 0.25);
        l.shin.rotation.x = l.shin.rotation.x * (1 - this.airT) + this.airT * 0.9;
      });
    }
    const bob = Math.abs(Math.sin(this.phase)) * 0.18 * amp * (1 - this.airT);
    this.hips.position.y = this.c.dims.legH - bob;
    this.torso.position.y = this.c.dims.torsoY - bob;

    // death slump
    this.deadT += ((this.dead ? 1 : 0) - this.deadT) * Math.min(1, dt * 4);
    if (this.deadT > 0.001) {
      this.torso.position.y -= this.deadT * this.c.dims.legH * 0.55;
      this.torso.rotation.x = this.deadT * 0.5;
      this.legs.forEach((l, i) => {
        l.thigh.rotation.x = -this.deadT * 1.1;
        l.thigh.rotation.z = (i ? 1 : -1) * this.deadT * 0.5;
        l.shin.rotation.x = this.deadT * 1.9;
      });
      this.hips.position.y -= this.deadT * this.c.dims.legH * 0.55;
    } else {
      this.torso.rotation.x = 0;
      this.legs.forEach((l) => (l.thigh.rotation.z = 0));
    }
  }

  setState(alive: boolean, hp: { larm: number; rarm: number; legs: number }) {
    this.dead = !alive;
    this.arms[0].visible = hp.larm > 0 || !alive;
    this.arms[1].visible = hp.rarm > 0 || !alive;
    const dmg = alive ? 0 : 1;
    this.mats.body.color.setHex(this.c.color).multiplyScalar(1 - dmg * 0.75);
    this.mats.accent.emissiveIntensity = alive ? 0.08 : 0;
    this.mats.glass.emissiveIntensity = alive ? 0.25 : 0;
  }

  /** fade the whole model (used for carousel neighbours) */
  setOpacity(a: number) {
    for (const m of [this.mats.body, this.mats.dark, this.mats.accent, this.mats.glass, ...this.mats.glow.values()]) {
      m.transparent = a < 1;
      m.opacity = a;
      m.depthWrite = a >= 1;
    }
  }

  isAlive() {
    return !this.dead;
  }

  dispose() {
    this.root.removeFromParent();
    for (const mat of [this.mats.body, this.mats.dark, this.mats.accent, this.mats.glass, ...this.mats.glow.values()]) mat.dispose();
  }
}

export const PLAYER_COLORS = [0xc8813a, 0x5d86b8, 0x8fb35a, 0xa86a8a, 0xd9b23c, 0x8a7bb8, 0x5fa89a, 0xb8584d];
export const TEAM_COLORS = [0x5d86b8, 0xb8584d];

/** Standalone weapon model with its own materials (hangar carousel). */
export class WeaponModel {
  root = new THREE.Group();
  private mats: Mats;

  constructor(def: WeaponDef) {
    this.mats = {
      body: new THREE.MeshStandardMaterial({ color: 0x8a8f86, metalness: 0.55, roughness: 0.5 }),
      dark: new THREE.MeshStandardMaterial({ color: 0x2b2e34, metalness: 0.6, roughness: 0.6 }),
      accent: new THREE.MeshStandardMaterial({ color: 0xc8813a }),
      glass: new THREE.MeshStandardMaterial({ color: 0x1c2226 }),
      glow: new Map(),
    };
    const g = buildWeapon(def, this.mats);
    // centre the model on its length
    g.position.z = -BARREL[def.cls] / 2;
    this.root.add(g);
  }

  setOpacity(a: number) {
    for (const m of [this.mats.body, this.mats.dark, ...this.mats.glow.values()]) {
      m.transparent = a < 1;
      m.opacity = a;
      m.depthWrite = a >= 1;
    }
  }

  dispose() {
    this.root.removeFromParent();
    for (const m of [this.mats.body, this.mats.dark, this.mats.accent, this.mats.glass, ...this.mats.glow.values()]) m.dispose();
  }
}
