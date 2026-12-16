/**
 * Weapon models. Built along +Z with the origin at the hardpoint; the muzzle is at
 * z = len (the class barrel length, where shots spawn). `s` is the class scale for
 * cross-sections. Spec: docs/models.md.
 */
import { GAME } from "../content/data";
import type { MountClass, WeaponModel } from "../content/weapons";
import type { Parts, V3 } from "./kit";

export type WeaponSpec = (p: Parts, len: number, s: number) => void;

export const CLASS_SCALE: Record<MountClass, number> = { light: 0.75, medium: 1, heavy: 1.35 };

/** cross-section scale a model is built with: its class, times the weapon size factor. The shield plate is sized to its arm instead. */
export function modelScale(model: WeaponModel, cls: MountClass): number {
  return CLASS_SCALE[cls] * (model === "shield" ? 1 : GAME.weaponScale);
}

/** a straight barrel on the axis at height y, from z0 to z1 */
const along = (x: number, y: number, z0: number, z1: number): [V3, V3] => [[x, y, z0], [x, y, z1]];

/** box launcher with `cols` x `rows` missile tubes on its face */
function launcher(p: Parts, len: number, s: number, cols: number, rows: number, w: number, h: number) {
  const z0 = -0.35 * s;
  const z1 = len - 0.1 * s;
  p.block("body", [w * s, h * s, z1 - z0], { at: [0, 0, (z0 + z1) / 2], taper: [0.92, 0.96], bevel: 0.08 * s });
  p.block("dark", [(w + 0.06) * s, (h + 0.06) * s, 0.14 * s], { at: [0, 0, z1 - 0.04 * s], bevel: 0.05 * s });
  p.block("dark", [0.3 * s, 0.12 * s, 0.7 * s], { at: [0, (h / 2 + 0.05) * s, 0.1 * s], bevel: 0.03 * s });
  const dx = (w / cols) * s;
  const dy = (h / rows) * s * 0.95;
  for (let i = 0; i < cols; i++)
    for (let j = 0; j < rows; j++) {
      const x = (i - (cols - 1) / 2) * dx;
      const y = (j - (rows - 1) / 2) * dy;
      p.rod("dark", 0.13 * s, ...along(x, y, z1 - 0.2 * s, len - 0.08 * s));
      p.rod("glow", 0.085 * s, ...along(x, y, len - 0.08 * s, len), { r2: 0.025 * s });
    }
}

/** heavy-shell barrel: recoil sleeve, barrel, muzzle brake */
function shellBarrel(p: Parts, len: number, s: number, x: number) {
  p.rod("body", 0.22 * s, ...along(x, 0, 0.35 * s, 0.8 * s), { sides: 8 });
  p.rod("metal", 0.14 * s, ...along(x, 0, 0.8 * s, len - 0.25 * s), { sides: 8 });
  p.block("dark", [0.42 * s, 0.3 * s, 0.3 * s], { at: [x, 0, len - 0.15 * s], bevel: 0.04 * s });
}

export const WEAPON_MODELS: Record<WeaponModel, WeaponSpec> = {
  /** compact SMG: boxy receiver, shrouded barrel, angled magazine */
  smg(p, len, s) {
    p.block("dark", [0.32 * s, 0.34 * s, 0.9 * s], { at: [0, 0, -0.05 * s], taper: [0.85, 0.95], bevel: 0.04 * s });
    p.block("body", [0.26 * s, 0.08 * s, 0.7 * s], { at: [0, 0.2 * s, -0.05 * s], bevel: 0.02 * s });
    p.rod("dark", 0.09 * s, ...along(0, 0.03 * s, 0.35 * s, len * 0.6));
    p.rod("metal", 0.055 * s, ...along(0, 0.03 * s, 0.35 * s, len));
    p.rod("dark", 0.08 * s, ...along(0, 0.03 * s, len - 0.12 * s, len));
    p.block("dark", [0.14 * s, 0.4 * s, 0.22 * s], { at: [0, -0.3 * s, 0.1 * s], rot: [0.25, 0, 0], bevel: 0.02 * s });
    p.block("glow", [0.06 * s, 0.06 * s, 0.06 * s], { at: [0, 0.27 * s, -0.3 * s] });
  },

  /** beam emitter: tapered body, finned barrel, glowing lens */
  laser(p, len, s) {
    p.block("body", [0.4 * s, 0.4 * s, 1.0 * s], { taper: [0.8, 0.9], bevel: 0.06 * s });
    p.block("glow", [0.04 * s, 0.07 * s, 0.6 * s], { at: [0.185 * s, 0.03 * s, 0], mirror: true });
    p.rod("dark", 0.1 * s, ...along(0, 0, 0.5 * s, len - 0.1 * s), { sides: 8 });
    const fins = 3;
    for (let i = 0; i < fins; i++) {
      const z = 0.6 * s + (i * (len - 0.85 * s)) / fins;
      p.rod("dark", 0.17 * s, ...along(0, 0, z, z + 0.06 * s), { sides: 8 });
    }
    p.rod("metal", 0.12 * s, ...along(0, 0, len - 0.15 * s, len - 0.04 * s), { sides: 8 });
    p.rod("glow", 0.08 * s, ...along(0, 0, len - 0.05 * s, len), { sides: 8 });
  },

  /** marksman needle: thin long barrel, top scope */
  seer(p, len, s) {
    p.block("dark", [0.28 * s, 0.3 * s, 0.9 * s], { at: [0, 0, -0.05 * s], bevel: 0.04 * s });
    p.block("body", [0.2 * s, 0.22 * s, 0.35 * s], { at: [0, -0.02 * s, -0.62 * s], taper: [1, 0.6], bevel: 0.03 * s });
    p.rod("dark", 0.07 * s, ...along(0, 0.02 * s, 0.35 * s, 0.75 * s));
    p.rod("metal", 0.04 * s, ...along(0, 0.02 * s, 0.35 * s, len), { sides: 5 });
    p.rod("glow", 0.06 * s, ...along(0, 0.02 * s, len - 0.18 * s, len - 0.12 * s));
    p.block("dark", [0.08 * s, 0.12 * s, 0.2 * s], { at: [0, 0.17 * s, 0] });
    p.rod("dark", 0.08 * s, ...along(0, 0.25 * s, -0.25 * s, 0.3 * s));
    p.rod("glow", 0.065 * s, ...along(0, 0.25 * s, 0.3 * s, 0.33 * s));
  },

  /** revolver: six-sided drum under the barrel */
  revolver(p, len, s) {
    p.block("dark", [0.3 * s, 0.45 * s, 0.75 * s], { at: [0, -0.15 * s, -0.15 * s], bevel: 0.04 * s });
    p.rod("body", 0.23 * s, ...along(0, -0.1 * s, 0.05 * s, 0.5 * s));
    p.rod("dark", 0.18 * s, ...along(0, -0.1 * s, 0.5 * s, 0.56 * s));
    p.rod("metal", 0.085 * s, ...along(0, 0.03 * s, 0.5 * s, len), { sides: 8 });
    p.block("dark", [0.08 * s, 0.1 * s, len - 0.6 * s], { at: [0, 0.13 * s, (len + 0.6 * s) / 2] });
    p.block("glow", [0.05 * s, 0.08 * s, 0.06 * s], { at: [0, 0.21 * s, len - 0.1 * s] });
  },

  /** 2 x 2 missile box */
  pod(p, len, s) {
    launcher(p, len, s, 2, 2, 0.85, 0.68);
  },

  /** 3 x 2 missile box */
  salvo(p, len, s) {
    launcher(p, len, s, 3, 2, 1.1, 0.8);
  },

  /** plasma: bulbous chamber, glowing coils, forked emitter */
  plasma(p, len, s) {
    p.rod("body", 0.26 * s, ...along(0, 0, -0.5 * s, -0.4 * s), { sides: 8 });
    p.rod("dark", 0.3 * s, ...along(0, 0, -0.4 * s, 0.35 * s), { sides: 8, r2: 0.22 * s });
    p.rod("glow", 0.31 * s, ...along(0, 0, -0.15 * s, -0.05 * s), { sides: 8 });
    p.rod("metal", 0.12 * s, ...along(0, 0, 0.35 * s, len - 0.2 * s), { sides: 8 });
    for (let i = 0; i < 3; i++) {
      const z = 0.5 * s + (i * (len - 0.9 * s)) / 2;
      p.rod("glow", 0.18 * s, ...along(0, 0, z, z + 0.07 * s), { sides: 8 });
    }
    p.block("dark", [0.08 * s, 0.08 * s, 0.4 * s], { at: [0.16 * s, 0, len - 0.2 * s], mirror: true });
    p.rod("glow", 0.07 * s, ...along(0, 0, len - 0.08 * s, len), { sides: 8 });
  },

  /** single-shot cannon */
  cannon(p, len, s) {
    p.block("dark", [0.6 * s, 0.55 * s, 1.1 * s], { at: [0, 0, -0.1 * s], taper: [0.85, 0.92], bevel: 0.07 * s });
    p.block("body", [0.5 * s, 0.12 * s, 0.8 * s], { at: [0, 0.3 * s, -0.15 * s], taper: [0.8, 0.9], bevel: 0.03 * s });
    shellBarrel(p, len, s, 0);
    p.block("glow", [0.06 * s, 0.06 * s, 0.12 * s], { at: [0.27 * s, 0.1 * s, -0.3 * s] });
  },

  /** two cannon barrels side by side */
  twin(p, len, s) {
    p.block("dark", [0.95 * s, 0.6 * s, 1.15 * s], { at: [0, 0, -0.1 * s], taper: [0.88, 0.92], bevel: 0.08 * s });
    p.block("body", [0.8 * s, 0.12 * s, 0.85 * s], { at: [0, 0.33 * s, -0.15 * s], taper: [0.8, 0.9], bevel: 0.03 * s });
    for (const x of [-0.25 * s, 0.25 * s]) shellBarrel(p, len, s, x);
    p.block("glow", [0.06 * s, 0.06 * s, 0.12 * s], { at: [0.45 * s, 0.1 * s, -0.3 * s] });
  },

  /** rail gun: two rails around a glowing core, capacitor packs */
  rail(p, len, s) {
    p.block("dark", [0.6 * s, 0.6 * s, 1.2 * s], { at: [0, 0, -0.15 * s], bevel: 0.07 * s });
    p.rod("body", 0.13 * s, ...along(0.33 * s, -0.05 * s, -0.55 * s, 0.3 * s), { mirror: true });
    p.rod("glow", 0.14 * s, ...along(0.33 * s, -0.05 * s, -0.1 * s, -0.02 * s), { mirror: true });
    const zc = (len + 0.4 * s) / 2;
    const zl = len - 0.4 * s;
    p.block("metal", [0.1 * s, 0.18 * s, zl], { at: [0.16 * s, 0, zc], bevel: 0.02 * s, mirror: true });
    p.block("dark", [0.42 * s, 0.08 * s, zl], { at: [0, -0.15 * s, zc], bevel: 0.02 * s });
    p.block("glow", [0.05 * s, 0.05 * s, zl - 0.1 * s], { at: [0, 0, zc] });
    for (const z of [len * 0.55, len - 0.1 * s]) p.block("dark", [0.48 * s, 0.08 * s, 0.1 * s], { at: [0, 0.13 * s, z] });
  },

  /**
   * shield plate: stands outboard of the arm (+X; the renderer mirrors it on the right arm), centred on the arm
   * box, which sits behind the hardpoint. Sized for the medium arms that have the "shield" feature.
   */
  shield(p, _len, s) {
    // the same size as the hit box (`cover` in data/weapons.json): a wall beside the whole side of the mech
    p.block("body", [0.3 * s, 5.2 * s, 4.8 * s], { at: [1.04 * s, 0.5 * s, -0.95 * s], taper: [1, 0.9], bevel: 0.1 * s });
    p.block("dark", [0.2 * s, 4.0 * s, 3.6 * s], { at: [1.2 * s, 0.5 * s, -0.95 * s], bevel: 0.06 * s });
    p.block("glow", [0.06 * s, 3.2 * s, 0.1 * s], { at: [1.32 * s, 0.5 * s, -0.95 * s] });
    for (const y of [-1.2, 0.5, 2.2]) {
      p.rod("metal", 0.07 * s, [0.3 * s, y * s, -0.5 * s], [0.9 * s, y * s, -0.6 * s]);
      p.rod("metal", 0.07 * s, [0.3 * s, y * s, -1.3 * s], [0.9 * s, y * s, -1.2 * s]);
    }
  },

  /** barrier emitter: a squat housing under a ring and a dish */
  dome(p, _len, s) {
    p.block("dark", [0.7 * s, 0.35 * s, 0.9 * s], { at: [0, 0, -0.2 * s], taper: [0.85, 0.9], bevel: 0.06 * s });
    p.rod("body", 0.3 * s, [0, 0.18 * s, -0.2 * s], [0, 0.4 * s, -0.2 * s], { sides: 8, r2: 0.4 * s });
    p.rod("glow", 0.42 * s, [0, 0.4 * s, -0.2 * s], [0, 0.46 * s, -0.2 * s], { sides: 8 });
    p.rod("metal", 0.04 * s, [0, 0.4 * s, -0.2 * s], [0, 0.9 * s, -0.2 * s]);
    p.rod("glow", 0.08 * s, [0, 0.9 * s, -0.2 * s], [0, 0.98 * s, -0.2 * s], { sides: 8 });
  },

  /** cryo sprayer: fat nozzle, coolant tank on top, glowing tip */
  cryo(p, len, s) {
    p.block("dark", [0.36 * s, 0.34 * s, 0.9 * s], { at: [0, 0, -0.05 * s], taper: [0.9, 0.95], bevel: 0.04 * s });
    p.rod("body", 0.17 * s, ...along(0, 0.3 * s, -0.4 * s, 0.25 * s), { sides: 8 });
    p.rod("dark", 0.14 * s, ...along(0, 0.02 * s, 0.35 * s, len * 0.7), { sides: 8 });
    for (let i = 0; i < 3; i++) {
      const z = 0.5 * s + i * 0.18 * s;
      p.rod("metal", 0.2 * s, ...along(0, 0.02 * s, z, z + 0.05 * s), { sides: 8 });
    }
    p.rod("metal", 0.1 * s, ...along(0, 0.02 * s, len * 0.7, len - 0.1 * s), { sides: 8, r2: 0.15 * s });
    p.rod("glow", 0.1 * s, ...along(0, 0.02 * s, len - 0.1 * s, len), { sides: 8 });
  },

  /** designator: thin barrel under a big lens housing */
  lock(p, len, s) {
    p.block("dark", [0.34 * s, 0.34 * s, 0.9 * s], { at: [0, 0, -0.05 * s], bevel: 0.04 * s });
    p.rod("metal", 0.05 * s, ...along(0, -0.03 * s, 0.35 * s, len), { sides: 5 });
    p.rod("body", 0.2 * s, ...along(0, 0.26 * s, -0.3 * s, 0.4 * s), { sides: 8 });
    p.rod("glow", 0.16 * s, ...along(0, 0.26 * s, 0.4 * s, 0.46 * s), { sides: 8 });
    p.block("dark", [0.1 * s, 0.1 * s, 0.35 * s], { at: [0.22 * s, 0.1 * s, 0.1 * s], mirror: true });
    p.rod("glow", 0.05 * s, ...along(0, -0.03 * s, len - 0.1 * s, len));
  },

  /** armour slab bolted on the hardpoint */
  plate(p, _len, s) {
    p.block("body", [0.8 * s, 0.5 * s, 0.8 * s], { at: [0, 0, -0.1 * s], taper: [0.8, 0.8], bevel: 0.08 * s });
    p.block("dark", [0.5 * s, 0.1 * s, 0.5 * s], { at: [0, 0.3 * s, -0.1 * s], bevel: 0.03 * s });
    p.block("glow", [0.05 * s, 0.05 * s, 0.05 * s], { at: [0.3 * s, 0.1 * s, 0.3 * s], mirror: true });
  },

  /** electronics box with an antenna; the glow colour tells the modules apart */
  module(p, _len, s) {
    p.block("dark", [0.55 * s, 0.4 * s, 0.7 * s], { at: [0, 0, -0.1 * s], bevel: 0.06 * s });
    p.block("body", [0.4 * s, 0.1 * s, 0.5 * s], { at: [0, 0.24 * s, -0.1 * s], bevel: 0.03 * s });
    p.rod("metal", 0.03 * s, [0.15 * s, 0.25 * s, -0.25 * s], [0.2 * s, 0.9 * s, -0.3 * s]);
    p.block("glow", [0.3 * s, 0.06 * s, 0.06 * s], { at: [0, 0.05 * s, 0.26 * s] });
    p.rod("glow", 0.05 * s, [0.2 * s, 0.9 * s, -0.3 * s], [0.2 * s, 0.96 * s, -0.3 * s], { sides: 5 });
  },

  /** rotary gun: housing, side ammo box, six barrels */
  gatling(p, len, s) {
    p.block("dark", [0.62 * s, 0.55 * s, 0.85 * s], { at: [0, 0, -0.1 * s], bevel: 0.08 * s });
    p.block("body", [0.3 * s, 0.4 * s, 0.5 * s], { at: [0.42 * s, -0.08 * s, -0.15 * s], bevel: 0.04 * s });
    p.rod("body", 0.26 * s, ...along(0, 0, 0.3 * s, 0.5 * s), { sides: 8 });
    p.rod("dark", 0.06 * s, ...along(0, 0, 0.5 * s, len - 0.05 * s));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      p.rod("metal", 0.055 * s, ...along(Math.cos(a) * 0.16 * s, Math.sin(a) * 0.16 * s, 0.5 * s, len), { sides: 5 });
    }
    for (const z of [len * 0.6, len - 0.28 * s]) p.rod("dark", 0.24 * s, ...along(0, 0, z, z + 0.08 * s));
    p.block("glow", [0.06 * s, 0.06 * s, 0.06 * s], { at: [-0.2 * s, 0.29 * s, -0.3 * s] });
  },
};
