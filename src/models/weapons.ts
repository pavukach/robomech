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

/** centre of the shield plate in its model's frame (scale 1, which is what the shield is built with) */
export const SHIELD_CENTRE: V3 = [1.04, 0.5, -0.95];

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

/**
 * the laser family's emitter: tapered body with glow strips, a barrel with `fins` cooling fins and a glowing lens
 * (`lens: false` leaves the muzzle open for a variant's own)
 */
function beamEmitter(p: Parts, len: number, s: number, fins: number, lens = true) {
  p.block("body", [0.4 * s, 0.4 * s, 1.0 * s], { taper: [0.8, 0.9], bevel: 0.06 * s });
  p.block("glow", [0.04 * s, 0.07 * s, 0.6 * s], { at: [0.185 * s, 0.03 * s, 0], mirror: true });
  p.rod("dark", 0.1 * s, ...along(0, 0, 0.5 * s, len - 0.1 * s), { sides: 8 });
  for (let i = 0; i < fins; i++) {
    const z = 0.6 * s + (i * (len - 0.85 * s)) / fins;
    p.rod("dark", 0.17 * s, ...along(0, 0, z, z + 0.06 * s), { sides: 8 });
  }
  if (!lens) return;
  p.rod("metal", 0.12 * s, ...along(0, 0, len - 0.15 * s, len - 0.04 * s), { sides: 8 });
  p.rod("glow", 0.08 * s, ...along(0, 0, len - 0.05 * s, len), { sides: 8 });
}

/**
 * the lock-on family: exposed missiles (radius `r`, at `at` × s) on a rail spine, each with a glass seeker nose and
 * tail fins, and a seeker housing on top, on the side, or none. Nothing like the closed boxes of the dumbfire launchers.
 */
function missileRack(p: Parts, len: number, s: number, at: [number, number][], r: number, seeker: "top" | "side" | "none") {
  const rr = r * s;
  const xs = at.map(([x]) => x * s);
  const ys = at.map(([, y]) => y * s);
  const w = Math.max(...xs) - Math.min(...xs) + rr * 2.6;
  const top = Math.max(...ys) + rr;
  const bot = Math.min(...ys) - rr;
  // back plate and spine under the missiles
  p.block("dark", [w + 0.1 * s, top - bot + 0.14 * s, 0.3 * s], { at: [0, (top + bot) / 2, -0.25 * s], bevel: 0.04 * s });
  p.block("body", [w * 0.9, 0.08 * s, len * 0.85], { at: [0, bot - 0.05 * s, len * 0.35], bevel: 0.02 * s });
  p.block("body", [0.06 * s, top - bot, len * 0.5], { at: [w / 2 + 0.02 * s, (top + bot) / 2, len * 0.2], mirror: true });
  const nose = Math.max(rr * 2.5, 0.12 * s);
  for (let k = 0; k < at.length; k++) {
    const x = xs[k];
    const y = ys[k];
    p.rod("metal", rr, ...along(x, y, -0.1 * s, len - nose), { sides: 6 });
    p.rod("glass", rr, ...along(x, y, len - nose, len), { sides: 6, r2: rr * 0.15 });
    p.rod("accent", rr * 1.02, ...along(x, y, len - nose - rr * 0.6, len - nose), { sides: 6 });
    for (const [fx, fy] of [[1, 0], [0, 1]]) p.block("dark", [fx ? rr * 3.2 : rr * 0.3, fy ? rr * 3.2 : rr * 0.3, rr * 2], { at: [x, y, 0.05 * s] });
  }
  if (seeker === "none") return;
  const c: V3 = seeker === "top" ? [0, top + 0.12 * s, 0.05 * s] : [w / 2 + 0.16 * s, (top + bot) / 2, 0.05 * s];
  p.block("dark", [0.22 * s, 0.2 * s, 0.4 * s], { at: c, bevel: 0.04 * s });
  p.rod("glass", 0.09 * s, [c[0], c[1], c[2] + 0.2 * s], [c[0], c[1], c[2] + 0.32 * s], { sides: 8, r2: 0.03 * s });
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

  /** Laser: beam emitter, tapered body, finned barrel, glowing lens */
  laser(p, len, s) {
    beamEmitter(p, len, s, 3);
  },

  /** Laser-MX: the emitter with a finned heat sink along its back */
  laserMx(p, len, s) {
    beamEmitter(p, len, s, 4);
    for (let i = 0; i < 5; i++) p.block("dark", [0.3 * s, 0.12 * s, 0.05 * s], { at: [0, 0.26 * s, -0.35 * s + i * 0.16 * s] });
  },

  /** Laser-HX: the emitter between two capacitor drums, a wide focusing ring at the muzzle */
  laserHx(p, len, s) {
    beamEmitter(p, len, s, 2);
    p.rod("body", 0.15 * s, ...along(0.3 * s, -0.04 * s, -0.5 * s, 0.35 * s), { sides: 8, mirror: true });
    p.rod("glow", 0.16 * s, ...along(0.3 * s, -0.04 * s, -0.1 * s, 0.0), { sides: 8, mirror: true });
    p.rod("dark", 0.26 * s, ...along(0, 0, len - 0.3 * s, len - 0.18 * s), { sides: 8 });
  },

  /** Laser-HY: the emitter feeding three small lenses round its barrel, rapid-fire */
  laserHy(p, len, s) {
    beamEmitter(p, len, s, 3, false);
    for (let i = 0; i < 3; i++) {
      const a = Math.PI / 2 + (i / 3) * Math.PI * 2;
      const x = Math.cos(a) * 0.1 * s;
      const y = Math.sin(a) * 0.1 * s;
      p.rod("metal", 0.06 * s, ...along(x, y, len - 0.3 * s, len - 0.04 * s), { sides: 6 });
      p.rod("glow", 0.045 * s, ...along(x, y, len - 0.05 * s, len), { sides: 6 });
    }
    p.rod("dark", 0.22 * s, ...along(0, 0, len - 0.34 * s, len - 0.28 * s), { sides: 8 });
  },

  /** EZ-D: drain beam, a canister of glowing coolant with hoses to two forward prongs and a glowing node between them */
  leech(p, len, s) {
    p.rod("dark", 0.22 * s, ...along(0, 0, -0.55 * s, 0.3 * s), { sides: 6 });
    p.rod("glow", 0.23 * s, ...along(0, 0, -0.35 * s, -0.05 * s), { sides: 6 });
    p.rod("body", 0.24 * s, ...along(0, 0, 0.3 * s, 0.45 * s), { sides: 6, r2: 0.14 * s });
    for (const sx of [1, -1]) {
      const base: V3 = [sx * 0.12 * s, 0, 0.45 * s];
      const tip: V3 = [sx * 0.06 * s, 0, len];
      p.hull("body", [base, [sx * 0.2 * s, 0.05 * s, 0.6 * s], [sx * 0.2 * s, -0.05 * s, 0.6 * s], [sx * 0.24 * s, 0, len * 0.65], tip]);
      p.rod("metal", 0.035 * s, [sx * 0.2 * s, 0.12 * s, -0.2 * s], [sx * 0.2 * s, 0.06 * s, 0.7 * s], { sides: 4 });
    }
    p.rod("glow", 0.06 * s, ...along(0, 0, len - 0.35 * s, len - 0.05 * s), { sides: 6 });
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

  /** Seer-M: the Seer with a longer receiver, a ribbed barrel shroud and a slotted muzzle */
  seerM(p, len, s) {
    p.block("dark", [0.3 * s, 0.32 * s, 1.05 * s], { at: [0, 0, -0.12 * s], bevel: 0.04 * s });
    p.block("body", [0.22 * s, 0.26 * s, 0.4 * s], { at: [0, -0.02 * s, -0.8 * s], taper: [1, 0.55], bevel: 0.03 * s });
    p.block("body", [0.06 * s, 0.16 * s, 0.6 * s], { at: [0.15 * s, -0.02 * s, -0.1 * s], mirror: true });
    p.rod("metal", 0.045 * s, ...along(0, 0.02 * s, 0.35 * s, len), { sides: 5 });
    for (let i = 0; i < 4; i++) {
      const z = 0.45 * s + i * 0.12 * s;
      p.rod("dark", 0.08 * s, ...along(0, 0.02 * s, z, z + 0.07 * s), { sides: 6 });
    }
    p.block("dark", [0.14 * s, 0.1 * s, 0.22 * s], { at: [0, 0.02 * s, len - 0.11 * s] });
    p.rod("glow", 0.06 * s, ...along(0, 0.02 * s, len - 0.3 * s, len - 0.25 * s));
    p.block("dark", [0.08 * s, 0.12 * s, 0.2 * s], { at: [0, 0.18 * s, -0.1 * s] });
    p.rod("dark", 0.08 * s, ...along(0, 0.26 * s, -0.4 * s, 0.2 * s));
    p.rod("glow", 0.065 * s, ...along(0, 0.26 * s, 0.2 * s, 0.23 * s));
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

  /**
   * Pnch-R: the Pnch's cannon stretched for range, no scope: a longer receiver with a counterweight behind, recoil
   * cylinders over the breech, a slimmer barrel with a fume extractor and a long slotted muzzle brake
   */
  longCannon(p, len, s) {
    p.block("dark", [0.56 * s, 0.52 * s, 1.0 * s], { at: [0, 0, -0.25 * s], taper: [0.85, 0.92], bevel: 0.07 * s });
    p.block("body", [0.46 * s, 0.12 * s, 0.8 * s], { at: [0, 0.29 * s, -0.3 * s], taper: [0.8, 0.9], bevel: 0.03 * s });
    p.block("body", [0.4 * s, 0.38 * s, 0.22 * s], { at: [0, -0.02 * s, -0.8 * s], taper: [0.9, 0.85], bevel: 0.05 * s });
    p.rod("metal", 0.06 * s, ...along(0.13 * s, 0.24 * s, -0.1 * s, 0.4 * s), { sides: 6, mirror: true });
    p.rod("body", 0.17 * s, ...along(0, 0, 0.2 * s, 0.5 * s), { sides: 8 });
    p.rod("metal", 0.095 * s, ...along(0, 0, 0.5 * s, len - 0.4 * s), { sides: 8 });
    p.rod("body", 0.14 * s, ...along(0, 0, len * 0.42, len * 0.58), { sides: 8, r2: 0.12 * s });
    for (const z of [len - 0.4 * s, len - 0.22 * s, len - 0.06 * s]) p.block("dark", [0.32 * s, 0.22 * s, 0.1 * s], { at: [0, 0, z], bevel: 0.03 * s });
    p.rod("metal", 0.075 * s, ...along(0, 0, len - 0.4 * s, len), { sides: 8 });
    p.block("glow", [0.06 * s, 0.06 * s, 0.12 * s], { at: [0.26 * s, 0.1 * s, -0.4 * s] });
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

  /** IC-S mod. L: the cryo sprayer with twin side tanks and a flared bell nozzle */
  cryoL(p, len, s) {
    p.block("dark", [0.36 * s, 0.34 * s, 0.9 * s], { at: [0, 0, -0.05 * s], taper: [0.9, 0.95], bevel: 0.04 * s });
    p.rod("body", 0.13 * s, ...along(0.26 * s, 0.06 * s, -0.45 * s, 0.2 * s), { sides: 8, mirror: true });
    p.rod("glow", 0.135 * s, ...along(0.26 * s, 0.06 * s, -0.2 * s, -0.12 * s), { sides: 8, mirror: true });
    p.rod("dark", 0.14 * s, ...along(0, 0.02 * s, 0.35 * s, len * 0.6), { sides: 8 });
    for (let i = 0; i < 2; i++) {
      const z = 0.5 * s + i * 0.22 * s;
      p.rod("metal", 0.19 * s, ...along(0, 0.02 * s, z, z + 0.08 * s), { sides: 6 });
    }
    p.rod("metal", 0.1 * s, ...along(0, 0.02 * s, len * 0.6, len - 0.06 * s), { sides: 8, r2: 0.22 * s });
    p.rod("glow", 0.2 * s, ...along(0, 0.02 * s, len - 0.06 * s, len), { sides: 8 });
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

  /** SRV-L: an actuator, a geared motor drum across the mount with two pistons running back */
  servo(p, _len, s) {
    p.block("dark", [0.5 * s, 0.3 * s, 0.6 * s], { at: [0, -0.05 * s, -0.15 * s], bevel: 0.05 * s });
    p.rod("body", 0.2 * s, [-0.3 * s, 0.15 * s, 0.05 * s], [0.3 * s, 0.15 * s, 0.05 * s], { sides: 8 });
    p.rod("dark", 0.26 * s, [0.12 * s, 0.15 * s, 0.05 * s], [0.2 * s, 0.15 * s, 0.05 * s], { sides: 12 });
    p.rod("glow", 0.1 * s, [0.3 * s, 0.15 * s, 0.05 * s], [0.34 * s, 0.15 * s, 0.05 * s], { sides: 8 });
    p.rod("metal", 0.05 * s, [0.14 * s, 0.05 * s, -0.05 * s], [0.14 * s, 0.05 * s, -0.55 * s], { mirror: true });
    p.rod("dark", 0.08 * s, [0.14 * s, 0.05 * s, -0.3 * s], [0.14 * s, 0.05 * s, -0.55 * s], { mirror: true });
  },

  /** FCS-M: fire control, a sensor box with a tilted radar dish and a lens cluster forward */
  fcs(p, _len, s) {
    p.block("dark", [0.5 * s, 0.36 * s, 0.6 * s], { at: [0, 0, -0.1 * s], taper: [0.85, 0.85], bevel: 0.05 * s });
    p.rod("metal", 0.04 * s, [0, 0.18 * s, -0.2 * s], [0, 0.4 * s, -0.2 * s]);
    p.rod("body", 0.3 * s, [0, 0.38 * s, -0.24 * s], [0, 0.5 * s, -0.12 * s], { sides: 8, r2: 0.08 * s });
    p.rod("glow", 0.03 * s, [0, 0.5 * s, -0.12 * s], [0, 0.62 * s, 0], { sides: 4 });
    for (const [x, y] of [[-0.1, 0.06], [0.1, 0.06], [0, -0.08]]) p.rod("glass", 0.07 * s, ...along(x * s, y * s, 0.2 * s, 0.28 * s), { sides: 6 });
    p.block("glow", [0.4 * s, 0.04 * s, 0.04 * s], { at: [0, -0.18 * s, 0.2 * s] });
  },

  /** LDR-M: an autoloader, a feed box with a row of shells on top and a chute curving down its front */
  loader(p, _len, s) {
    p.block("body", [0.55 * s, 0.32 * s, 0.7 * s], { at: [0, -0.04 * s, -0.12 * s], bevel: 0.05 * s });
    for (let i = 0; i < 4; i++) {
      const x = (i - 1.5) * 0.12 * s;
      p.rod("metal", 0.05 * s, [x, 0.18 * s, -0.4 * s], [x, 0.18 * s, 0.05 * s], { sides: 6 });
      p.rod("glow", 0.05 * s, [x, 0.18 * s, 0.05 * s], [x, 0.18 * s, 0.12 * s], { sides: 6, r2: 0.015 * s });
    }
    for (let i = 0; i < 4; i++) {
      const a = (i / 3) * (Math.PI / 2);
      p.block("dark", [0.34 * s, 0.07 * s, 0.12 * s], { at: [0, 0.05 * s - Math.sin(a) * 0.25 * s, 0.25 * s + Math.cos(a) * 0.05 * s], rot: [-a, 0, 0] });
    }
  },

  /** RGN-M: a repair unit, two upright glowing canisters in a frame, a pipe between them */
  regen(p, _len, s) {
    p.block("dark", [0.6 * s, 0.12 * s, 0.5 * s], { at: [0, -0.15 * s, -0.1 * s], bevel: 0.03 * s });
    for (const x of [-0.16, 0.16]) {
      p.rod("glow", 0.11 * s, [x * s, -0.1 * s, -0.1 * s], [x * s, 0.4 * s, -0.1 * s], { sides: 6 });
      p.rod("dark", 0.14 * s, [x * s, 0.4 * s, -0.1 * s], [x * s, 0.48 * s, -0.1 * s], { sides: 6 });
      p.rod("body", 0.14 * s, [x * s, -0.1 * s, -0.1 * s], [x * s, -0.02 * s, -0.1 * s], { sides: 6 });
    }
    p.rod("metal", 0.035 * s, [-0.16 * s, 0.44 * s, -0.1 * s], [0.16 * s, 0.44 * s, -0.1 * s], { sides: 4 });
    p.block("body", [0.08 * s, 0.5 * s, 0.08 * s], { at: [0, 0.15 * s, -0.33 * s] });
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

  /** Vulkan-H: the rotary gun grown to eight barrels in a cooling jacket, fed from a drum underneath */
  gatlingH(p, len, s) {
    p.block("dark", [0.66 * s, 0.6 * s, 0.9 * s], { at: [0, 0.02 * s, -0.12 * s], bevel: 0.08 * s });
    p.rod("body", 0.3 * s, [-0.28 * s, -0.38 * s, -0.2 * s], [0.28 * s, -0.38 * s, -0.2 * s], { sides: 10 });
    p.block("dark", [0.2 * s, 0.25 * s, 0.25 * s], { at: [0, -0.25 * s, 0.1 * s], rot: [0.4, 0, 0] });
    p.rod("body", 0.3 * s, ...along(0, 0, 0.3 * s, 0.5 * s), { sides: 8 });
    p.rod("dark", 0.27 * s, ...along(0, 0, 0.5 * s, len * 0.62), { sides: 10 });
    for (let i = 0; i < 4; i++) {
      const z = 0.6 * s + i * (len * 0.62 - 0.75 * s) / 3;
      p.rod("body", 0.29 * s, ...along(0, 0, z, z + 0.05 * s), { sides: 10 });
    }
    p.rod("dark", 0.06 * s, ...along(0, 0, 0.5 * s, len - 0.05 * s));
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      p.rod("metal", 0.05 * s, ...along(Math.cos(a) * 0.18 * s, Math.sin(a) * 0.18 * s, 0.5 * s, len), { sides: 5 });
    }
    p.rod("dark", 0.26 * s, ...along(0, 0, len - 0.22 * s, len - 0.14 * s));
    p.block("glow", [0.06 * s, 0.06 * s, 0.06 * s], { at: [-0.22 * s, 0.33 * s, -0.3 * s] });
  },

  /** ML Mk. I: lock-on, two small missiles on an open rail, a seeker on top */
  ml1(p, len, s) {
    missileRack(p, len, s, [[-0.13, 0], [0.13, 0]], 0.1, "top");
  },

  /** ML Mk. II: two long missiles stacked on a tall rail, the seeker on the side */
  ml2(p, len, s) {
    missileRack(p, len, s, [[0, 0.13], [0, -0.13]], 0.1, "side");
  },

  /** ML Mk. III: a cage of eight small missiles, four by two, seeker on top */
  ml3(p, len, s) {
    const at: [number, number][] = [];
    for (let i = 0; i < 4; i++) for (const y of [-0.11, 0.11]) at.push([(i - 1.5) * 0.19, y]);
    missileRack(p, len, s, at, 0.08, "top");
  },

  /** ML Mk. I mod. B: a flat launcher, three missiles side by side under a low hood, the seeker in its nose */
  ml1b(p, len, s) {
    missileRack(p, len, s, [[-0.22, 0], [0, 0], [0.22, 0]], 0.09, "none");
    p.block("body", [0.78 * s, 0.1 * s, len * 0.7], { at: [0, 0.14 * s, len * 0.3], taper: [0.8, 0.85], bevel: 0.03 * s });
    p.rod("glass", 0.08 * s, ...along(0, 0.14 * s, len * 0.65, len * 0.72), { sides: 6, r2: 0.03 * s });
  },

  /** ML Mk. IV: a closed launch cell, four by three missile noses showing on its face, a seeker dome on its roof */
  ml4(p, len, s) {
    const z0 = -0.4 * s;
    const z1 = len - 0.3 * s;
    p.block("body", [1.0 * s, 0.82 * s, z1 - z0], { at: [0, 0, (z0 + z1) / 2], taper: [0.88, 0.9], bevel: 0.08 * s });
    p.block("dark", [0.92 * s, 0.74 * s, 0.1 * s], { at: [0, 0, z1], bevel: 0.03 * s });
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 3; j++) {
        const x = (i - 1.5) * 0.21 * s;
        const y = (j - 1) * 0.22 * s;
        p.rod("metal", 0.075 * s, ...along(x, y, z1, len - 0.12 * s), { sides: 6 });
        p.rod("glass", 0.075 * s, ...along(x, y, len - 0.12 * s, len), { sides: 6, r2: 0.01 * s });
      }
    p.rod("dark", 0.16 * s, [0, 0.4 * s, -0.1 * s], [0, 0.5 * s, -0.1 * s], { sides: 8 });
    p.rod("glass", 0.14 * s, [0, 0.5 * s, -0.1 * s], [0, 0.62 * s, -0.1 * s], { sides: 8, r2: 0.05 * s });
    p.block("glow", [0.04 * s, 0.04 * s, (z1 - z0) * 0.6], { at: [0.47 * s, 0.2 * s, (z0 + z1) / 2], mirror: true });
  },

  /** ML Mk. I mod. J: one heavy missile in a launch cradle, clamped by two rings, the seeker on the side */
  ml1j(p, len, s) {
    missileRack(p, len, s, [[0, 0]], 0.24, "side");
    for (const z of [0.15 * s, len * 0.55]) p.rod("dark", 0.28 * s, ...along(0, 0, z, z + 0.08 * s), { sides: 8 });
  },
};
