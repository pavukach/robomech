/**
 * Chassis models. One spec per chassis id; every part is built in its bone's local space.
 * Spec: docs/models.md. Sizes come from the chassis dims (hitboxes) wherever they can,
 * so a model follows when the dims change.
 */
import type { ChassisDef, MountDef } from "../content/mechs";
import { Parts, type V3 } from "./kit";

export interface LegRig {
  /** 1 = knee bends forward like a human's, -1 = reverse joint (bird leg) */
  knee: 1 | -1;
  /** rest angles in radians (rotation about X, + swings the lower end back): thigh, shin relative to thigh */
  thigh: number;
  shin: number;
  /** shin length / thigh length */
  ratio: number;
  /** ankle height above the sole */
  ankle: number;
  /** dead pose [thigh, shin] (default: kneeling) */
  dead?: [number, number];
}

/** a left leg's hip joint in the hip bone's space (the right leg mirrors it); `yaw` turns the leg's plane outward */
export interface HipJoint {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface MechSpec {
  leg: LegRig;
  /** the left legs' hip joints, one per leg pair, all at the same height. Default: one at (legX, 0, 0) facing forward */
  hipJoints?(c: ChassisDef): HipJoint[];
  /** hip bone: origin at hip height, centre of the mech */
  hips(p: Parts, c: ChassisDef): void;
  /** left thigh: origin at the hip joint, hangs down to (0, -len, 0). The right leg is the mirror. */
  thigh(p: Parts, len: number, c: ChassisDef): void;
  /** left shin: origin at the knee, hangs down to the ankle at (0, -len, 0) */
  shin(p: Parts, len: number, c: ChassisDef): void;
  /** left foot: origin at the ankle, kept level, sole at y = -leg.ankle */
  foot(p: Parts, c: ChassisDef): void;
  /** torso bone: origin at the torso pivot. Static shoulders and weapon pylons belong here. */
  torso(p: Parts, c: ChassisDef): void;
  /** optional part of the torso that keeps the legs' heading instead of turning with the torso (Bee-K's lower half) */
  base?(p: Parts, c: ChassisDef): void;
  /** left arm: origin at the arm's hardpoint, which is also the pitch pivot. The right arm is the mirror. */
  arm(p: Parts, c: ChassisDef, m: MountDef): void;
}

/** the hip joints of a chassis' left legs */
export function hipJoints(spec: MechSpec, c: ChassisDef): HipJoint[] {
  return spec.hipJoints?.(c) ?? [{ x: c.dims.legX, y: 0, z: 0, yaw: 0 }];
}

/** thigh and shin lengths that put the sole exactly on the ground at rest, from a hip joint `hipY` above hip height */
export function legLengths(c: ChassisDef, r: LegRig, hipY = 0): [number, number] {
  const drop = c.dims.legH + hipY - r.ankle;
  const thigh = drop / (Math.cos(r.thigh) + r.ratio * Math.cos(r.thigh + r.shin));
  return [thigh, thigh * r.ratio];
}

/** arm hitbox centre relative to the arm hardpoint */
function armCentre(c: ChassisDef, m: MountDef): [number, number] {
  return [c.dims.armY - m.offset[1], -m.offset[2]];
}

/** dark posts from the torso top up to each shoulder hardpoint */
function pylons(p: Parts, c: ChassisDef, topY: number, w: number) {
  for (const m of c.mounts) {
    const [x, y, z] = m.offset;
    if (m.comp !== "torso" || y < topY) continue;
    const y0 = topY - 0.3;
    const y1 = y - 0.1;
    p.block("dark", [w, y1 - y0, w * 1.8], { at: [x, (y0 + y1) / 2, z - w * 0.4], bevel: 0.05, taper: [0.8, 0.9] });
    p.rod("metal", w * 0.35, [x, y0, z + w * 0.4], [x, y1, z + w * 0.2]);
  }
}

// ---------------------------------------------------------------------------
// WISP: light scout. Reverse-joint legs, wedge cockpit pod, jump jets on the back.
// ---------------------------------------------------------------------------
const wisp: MechSpec = {
  leg: { knee: -1, thigh: 0.45, shin: -0.9, ratio: 1, ankle: 0.35 },

  hips(p, c) {
    const x = c.dims.legX;
    p.block("dark", [x * 2 - 0.3, 0.45, 0.6], { at: [0, -0.05, 0], bevel: 0.1 });
    p.block("body", [0.6, 0.35, 0.5], { at: [0, -0.2, 0.15], taper: [1.3, 1], bevel: 0.06 });
  },

  thigh(p, len) {
    p.rod("dark", 0.22, [-0.28, 0, 0], [0.28, 0, 0], { sides: 8 });
    p.block("body", [0.3, len, 0.36], { at: [0, -len / 2, 0], taper: [1.3, 1.4], bevel: 0.06 });
    p.block("accent", [0.36, len * 0.35, 0.3], { at: [0, -len * 0.3, 0.05], taper: [1.1, 1.2], bevel: 0.05 });
  },

  shin(p, len) {
    p.rod("dark", 0.17, [-0.22, 0, 0], [0.22, 0, 0], { sides: 8 });
    p.block("body", [0.22, len, 0.26], { at: [0, -len / 2, 0], taper: [1.3, 1.5], bevel: 0.05 });
    p.rod("metal", 0.05, [0, -0.15, -0.2], [0, -len * 0.85, -0.12]);
    p.rod("dark", 0.12, [-0.16, -len, 0], [0.16, -len, 0], { sides: 8 });
  },

  foot(p) {
    p.block("dark", [0.28, 0.25, 0.32], { at: [0, -0.1, 0], bevel: 0.05 });
    for (const s of [1, -1])
      p.block("body", [0.17, 0.16, 0.7], { at: [s * 0.12, -0.27, 0.36], rot: [0, s * 0.25, 0], taper: [0.7, 0.6], shift: [0, -0.1], bevel: 0.04 });
    p.block("dark", [0.13, 0.14, 0.4], { at: [0, -0.28, -0.26], rot: [0, 0, 0], taper: [0.7, 0.5], shift: [0, 0.1], bevel: 0.03 });
  },

  torso(p, c) {
    // core pod and the sloped cockpit nose
    const core = { at: [0, 0.05, -0.15] as V3, taper: [0.85, 0.8] as [number, number], bevel: 0.15 };
    p.block("body", [1.7, 1.3, 1.7], core);
    p.band("accent", [1.7, 1.3, 1.7], core, 0.12, 0.3, 0.03);
    const nose: V3 = [1.1, 0.85, 0.6];
    p.block("body", nose, { at: [0, 0, 0.7], taper: [0.8, 0.5], shift: [0, -0.1], bevel: 0.08 });
    p.panel("glass", slopeQuad(nose, [0, 0, 0.7], 0.8, 0.5, -0.1, 0.55, 0.92, 0.7), 0.05);
    // dorsal fin
    p.hull("accent", [
      [0.05, 0.6, -0.9], [-0.05, 0.6, -0.9],
      [0.05, 0.7, 0.1], [-0.05, 0.7, 0.1],
      [0.04, 1.2, -0.85], [-0.04, 1.2, -0.85],
    ]);
    // jump jets
    p.block("dark", [1.1, 1.0, 0.35], { at: [0, 0.05, -1.0], taper: [0.9, 0.8], bevel: 0.08 });
    for (const s of [1, -1]) {
      p.rod("metal", 0.17, [s * 0.32, -0.35, -1.02], [s * 0.32, -0.75, -1.05], { sides: 8, r2: 0.22 });
      p.rod("glass", 0.15, [s * 0.32, -0.72, -1.05], [s * 0.32, -0.77, -1.05], { sides: 8 });
    }
    p.rod("dark", 0.03, [0.55, 0.6, -0.6], [0.65, 1.5, -0.75], { sides: 4 });
    // shoulders
    p.rod("dark", 0.2, [0.7, 0.1, -0.1], [c.dims.armX - 0.3, 0.1, -0.1], { sides: 8, mirror: true });
    pylons(p, c, 0.6, 0.26);
  },

  arm(p, c, m) {
    const [ay, az] = armCentre(c, m);
    const upper = { at: [0, ay + 0.2, az + 0.05] as V3, taper: [0.85, 0.9] as [number, number], bevel: 0.1 };
    p.block("body", [0.7, 0.8, 1.2], upper);
    p.band("accent", [0.7, 0.8, 1.2], upper, 0.45, 0.7, 0.03);
    p.block("dark", [0.4, 0.3, 1.1], { at: [0, ay - 0.2, az + 0.3], bevel: 0.05 });
    p.rod("dark", 0.18, [-0.28, ay + 0.15, az - 0.6], [0.28, ay + 0.15, az - 0.6], { sides: 8 });
  },
};

// ---------------------------------------------------------------------------
// BASTION: medium line mech. Human legs, broad chest, small head, shoulder pauldrons.
// ---------------------------------------------------------------------------
const bastion: MechSpec = {
  leg: { knee: 1, thigh: -0.3, shin: 0.6, ratio: 1, ankle: 0.4 },

  hips(p, c) {
    const x = c.dims.legX;
    p.block("dark", [x * 2 - 0.3, 0.6, 0.9], { at: [0, 0, 0], bevel: 0.12 });
    p.block("body", [0.7, 0.55, 0.3], { at: [0, -0.15, 0.48], taper: [1.4, 1], bevel: 0.06 });
  },

  thigh(p, len) {
    p.rod("dark", 0.28, [-0.36, 0, 0], [0.36, 0, 0], { sides: 8 });
    p.block("body", [0.46, len, 0.55], { at: [0, -len / 2, 0], taper: [1.3, 1.2], bevel: 0.08 });
    p.rod("metal", 0.07, [0.3, -0.25, 0.05], [0.28, -len + 0.25, 0.05]);
  },

  shin(p, len) {
    p.rod("dark", 0.23, [-0.3, 0, 0], [0.3, 0, 0], { sides: 8 });
    p.block("accent", [0.5, 0.5, 0.25], { at: [0, -0.05, 0.3], taper: 0.7, bevel: 0.05 });
    p.block("body", [0.42, len, 0.46], { at: [0, -len / 2, -0.02], taper: [1.25, 1.3], bevel: 0.08 });
    p.block("body", [0.46, len * 0.55, 0.16], { at: [0, -len * 0.5, 0.28], taper: [1.15, 1], bevel: 0.04 });
    p.rod("metal", 0.06, [0, -0.3, -0.28], [0, -len + 0.3, -0.22]);
    p.rod("dark", 0.17, [-0.22, -len, 0], [0.22, -len, 0], { sides: 8 });
  },

  foot(p) {
    p.block("dark", [0.4, 0.3, 0.4], { at: [0, -0.12, 0], bevel: 0.06 });
    p.block("body", [0.7, 0.25, 1.15], { at: [0, -0.275, 0.12], taper: [0.85, 0.75], shift: [0, -0.08], bevel: 0.06 });
    p.block("dark", [0.66, 0.18, 0.35], { at: [0, -0.31, 0.8], taper: [1, 0.3], shift: [0, -0.1], bevel: 0.03 });
    p.block("dark", [0.5, 0.22, 0.3], { at: [0, -0.29, -0.5], taper: [0.9, 0.6], bevel: 0.04 });
  },

  torso(p, c) {
    const d = c.dims;
    p.block("dark", [1.6, 0.7, 1.3], { at: [0, -0.85, 0], bevel: 0.1 });
    const chest = { at: [0, 0.2, -0.05] as V3, taper: [1.25, 1.15] as [number, number], bevel: 0.2 };
    p.block("body", [2.3, 1.6, 1.9], chest);
    p.band("accent", [2.3, 1.6, 1.9], chest, 0.1, 0.26, 0.03);
    // head, sunk into the chest front
    p.block("body", [1.0, 0.7, 0.95], { at: [0, 1.0, 0.65], taper: [0.85, 0.8], bevel: 0.1 });
    p.block("glass", [0.75, 0.15, 0.08], { at: [0, 1.08, 1.08], rot: [-0.14, 0, 0] });
    // backpack with vents
    p.block("dark", [1.6, 1.2, 0.6], { at: [0, 0.25, -1.2], taper: [0.9, 0.85], bevel: 0.1 });
    p.rod("metal", 0.14, [0.45, 0.5, -1.35], [0.45, 1.25, -1.4], { mirror: true });
    // shoulders: joint and pauldron stay with the torso, the arm below pitches
    p.rod("dark", 0.3, [1.3, 0.45, -0.1], [d.armX - 0.3, 0.45, -0.1], { sides: 8, mirror: true });
    const pauldron = { at: [d.armX, 0.95, -0.1] as V3, taper: [0.75, 0.85] as [number, number], bevel: 0.12, mirror: true };
    p.block("body", [1.3, 0.55, 1.5], pauldron);
    p.band("accent", [1.3, 0.55, 1.5], { ...pauldron }, 0, 0.4, 0.03);
    pylons(p, c, 1.0, 0.24);
  },

  arm(p, c, m) {
    const [ay, az] = armCentre(c, m);
    p.block("dark", [0.5, 0.8, 0.55], { at: [0, ay + 0.9, az], bevel: 0.08 });
    const fore = { at: [0, ay + 0.1, az + 0.2] as V3, taper: [0.85, 0.9] as [number, number], bevel: 0.12 };
    p.block("body", [0.95, 0.85, 1.5], fore);
    p.band("accent", [0.95, 0.85, 1.5], fore, 0.5, 0.75, 0.03);
    p.block("dark", [0.55, 0.22, 1.0], { at: [0, ay - 0.35, az + 0.5], bevel: 0.05 });
    p.rod("dark", 0.25, [-0.35, ay + 0.2, az - 0.6], [0.35, ay + 0.2, az - 0.6], { sides: 8 });
  },
};

// ---------------------------------------------------------------------------
// GOLIATH: heavy fortress. Squat and wide, thick legs, sloped glacis, chest turret, exhaust stacks.
// ---------------------------------------------------------------------------
const goliath: MechSpec = {
  leg: { knee: 1, thigh: -0.25, shin: 0.5, ratio: 0.9, ankle: 0.5 },

  hips(p, c) {
    const x = c.dims.legX;
    p.block("dark", [x * 2 - 0.4, 0.8, 1.3], { at: [0, 0, 0], bevel: 0.15 });
    p.block("body", [0.25, 1.0, 1.2], { at: [x + 0.62, -0.3, 0], rot: [0, 0, -0.12], taper: [1, 0.85], bevel: 0.05, mirror: true });
  },

  thigh(p, len) {
    p.rod("dark", 0.4, [-0.5, 0, 0], [0.5, 0, 0], { sides: 8 });
    p.block("body", [0.75, len, 0.85], { at: [0, -len / 2, 0], taper: [1.25, 1.2], bevel: 0.12 });
    p.rod("metal", 0.1, [0.46, -0.3, 0.1], [0.42, -len + 0.3, 0.1]);
  },

  shin(p, len) {
    p.rod("dark", 0.32, [-0.45, 0, 0], [0.45, 0, 0], { sides: 8 });
    p.block("accent", [0.75, 0.6, 0.3], { at: [0, -0.1, 0.45], taper: 0.75, bevel: 0.08 });
    p.block("body", [0.8, len, 0.8], { at: [0, -len / 2, 0], taper: [1.2, 1.25], bevel: 0.12 });
    p.block("dark", [0.7, len * 0.5, 0.2], { at: [0, -len * 0.55, 0.43], bevel: 0.05 });
    p.rod("dark", 0.26, [-0.36, -len, 0], [0.36, -len, 0], { sides: 8 });
  },

  foot(p) {
    p.block("dark", [0.7, 0.4, 0.7], { at: [0, -0.18, 0], bevel: 0.08 });
    p.block("body", [1.3, 0.35, 1.9], { at: [0, -0.325, 0.2], taper: [0.85, 0.75], bevel: 0.1 });
    p.block("dark", [0.5, 0.25, 0.4], { at: [0.33, -0.375, 1.25], taper: [1, 0.5], shift: [0, -0.1], bevel: 0.04, mirror: true });
    p.block("dark", [0.8, 0.3, 0.4], { at: [0, -0.35, -0.85], taper: [0.9, 0.6], bevel: 0.05 });
  },

  torso(p, c) {
    const d = c.dims;
    p.block("dark", [2.6, 0.9, 2.2], { at: [0, -1.0, -0.1], bevel: 0.15 });
    const hull = { at: [0, 0.35, -0.4] as V3, taper: [1.12, 1.05] as [number, number], bevel: 0.25 };
    p.block("body", [3.8, 2.1, 2.6], hull);
    p.band("accent", [3.8, 2.1, 2.6], hull, 0.08, 0.22, 0.04);
    // sloped glacis with the visor slit near its top, and the chest turret socket
    const glacis: V3 = [3.4, 2.0, 1.0];
    p.block("body", glacis, { at: [0, -0.05, 1.1], taper: [0.92, 0.3], shift: [0, -0.35], bevel: 0.1 });
    p.panel("glass", slopeQuad(glacis, [0, -0.05, 1.1], 0.92, 0.3, -0.35, 0.68, 0.86, 0.5), 0.06);
    p.block("dark", [2.2, 0.18, 0.5], { at: [0, 1.0, 1.0], bevel: 0.04 });
    p.rod("dark", 0.36, [0, -0.2, 1.2], [0, -0.2, 1.72], { sides: 8 });
    // back: radiator and exhaust stacks
    p.block("dark", [2.4, 1.4, 0.4], { at: [0, 0.2, -1.8], taper: [0.9, 0.85], bevel: 0.08 });
    p.rod("metal", 0.22, [0.8, 0.4, -1.85], [0.8, 1.9, -1.95], { mirror: true });
    p.rod("dark", 0.27, [0.8, 1.7, -1.94], [0.8, 1.95, -1.96], { mirror: true });
    // shoulders
    p.rod("dark", 0.45, [1.9, 0.3, 0], [d.armX - 0.4, 0.3, 0], { sides: 8, mirror: true });
    pylons(p, c, 1.3, 0.32);
  },

  arm(p, c, m) {
    const [ay, az] = armCentre(c, m);
    const armour = { at: [0, ay + 0.35, az + 0.05] as V3, taper: [0.85, 0.9] as [number, number], bevel: 0.2 };
    p.block("body", [1.5, 1.4, 2.2], armour);
    p.band("accent", [1.5, 1.4, 2.2], armour, 0.5, 0.72, 0.04);
    p.block("dark", [1.0, 0.3, 1.2], { at: [0, ay + 1.15, az], bevel: 0.06 });
    p.block("dark", [0.8, 0.3, 1.6], { at: [0, ay - 0.25, az + 0.5], bevel: 0.06 });
    p.rod("dark", 0.3, [-0.45, ay + 0.2, az - 1.1], [0.45, ay + 0.2, az - 1.1], { sides: 8 });
  },
};


// ---------------------------------------------------------------------------
// FERRET: light dasher. Human legs, low swept wedge body, twin dash boosters, slim arm pods.
// ---------------------------------------------------------------------------
const ferret: MechSpec = {
  leg: { knee: 1, thigh: -0.4, shin: 0.8, ratio: 1, ankle: 0.3 },

  hips(p, c) {
    const x = c.dims.legX;
    p.block("dark", [x * 2 - 0.2, 0.4, 0.6], { at: [0, 0, 0], bevel: 0.08 });
  },

  thigh(p, len) {
    p.rod("dark", 0.2, [-0.26, 0, 0], [0.26, 0, 0], { sides: 8 });
    p.block("body", [0.3, len, 0.38], { at: [0, -len / 2, 0], taper: [1.3, 1.2], bevel: 0.06 });
  },

  shin(p, len) {
    p.rod("dark", 0.16, [-0.22, 0, 0], [0.22, 0, 0], { sides: 8 });
    p.block("body", [0.26, len, 0.3], { at: [0, -len / 2, -0.02], taper: [1.3, 1.4], bevel: 0.05 });
    p.block("accent", [0.3, len * 0.3, 0.12], { at: [0, -len * 0.4, 0.18], bevel: 0.03 });
    p.rod("dark", 0.12, [-0.18, -len, 0], [0.18, -len, 0], { sides: 8 });
  },

  foot(p) {
    p.block("dark", [0.3, 0.25, 0.3], { at: [0, -0.1, 0], bevel: 0.05 });
    p.block("body", [0.4, 0.15, 0.85], { at: [0, -0.22, 0.2], taper: [0.8, 0.6], shift: [0, -0.05], bevel: 0.04 });
  },

  torso(p, c) {
    // swept wedge: wide at the back, nose pointing forward
    p.hull("body", [
      [-0.85, -0.55, -0.9], [0.85, -0.55, -0.9], [-0.85, 0.5, -0.9], [0.85, 0.5, -0.9],
      [-0.45, -0.5, 1.0], [0.45, -0.5, 1.0], [-0.3, 0.1, 1.0], [0.3, 0.1, 1.0],
    ]);
    p.block("accent", [1.75, 0.18, 0.5], { at: [0, 0.42, -0.65], bevel: 0.04 });
    p.panel("glass", [[-0.28, 0.12, 0.99], [0.28, 0.12, 0.99], [0.4, 0.4, 0.2], [-0.4, 0.4, 0.2]], 0.05);
    // dash boosters: two big nozzles at the back
    for (const s of [1, -1]) {
      p.rod("dark", 0.3, [s * 0.5, 0, -0.85], [s * 0.5, 0, -1.4], { sides: 8, r2: 0.38 });
      p.rod("glass", 0.26, [s * 0.5, 0, -1.38], [s * 0.5, 0, -1.43], { sides: 8 });
    }
    p.rod("dark", 0.03, [0.6, 0.5, -0.5], [0.7, 1.3, -0.7], { sides: 4 });
    p.rod("dark", 0.17, [0.7, 0, -0.1], [c.dims.armX - 0.3, 0, -0.1], { sides: 8, mirror: true });
    pylons(p, c, 0.45, 0.2);
  },

  arm(p, c, m) {
    wisp.arm(p, c, m);
  },
};

// ---------------------------------------------------------------------------
// IBEX: medium jumper. Reverse-joint legs on big springs, narrow chest, jump pack on the back.
// ---------------------------------------------------------------------------
const ibex: MechSpec = {
  leg: { knee: -1, thigh: 0.5, shin: -1.0, ratio: 1.1, ankle: 0.4 },

  hips(p, c) {
    const x = c.dims.legX;
    p.block("dark", [x * 2 - 0.3, 0.55, 0.8], { at: [0, -0.05, 0], bevel: 0.1 });
    p.block("body", [0.7, 0.45, 0.4], { at: [0, -0.2, 0.3], taper: [1.3, 1], bevel: 0.06 });
  },

  thigh(p, len) {
    p.rod("dark", 0.26, [-0.34, 0, 0], [0.34, 0, 0], { sides: 8 });
    p.block("body", [0.42, len, 0.5], { at: [0, -len / 2, 0], taper: [1.3, 1.3], bevel: 0.08 });
    p.rod("metal", 0.07, [0.28, -0.2, 0.28], [0.26, -len + 0.2, 0.2]);
  },

  shin(p, len) {
    p.rod("dark", 0.2, [-0.28, 0, 0], [0.28, 0, 0], { sides: 8 });
    p.block("body", [0.3, len, 0.34], { at: [0, -len / 2, 0], taper: [1.3, 1.5], bevel: 0.06 });
    // the spring: a piston down the front of the shin
    p.rod("metal", 0.08, [0, -0.2, -0.26], [0, -len * 0.9, -0.16]);
    p.rod("dark", 0.14, [0, -0.5, -0.24], [0, -len * 0.6, -0.2], { sides: 8 });
    p.rod("dark", 0.15, [-0.2, -len, 0], [0.2, -len, 0], { sides: 8 });
  },

  foot(p) {
    p.block("dark", [0.34, 0.28, 0.4], { at: [0, -0.1, 0], bevel: 0.05 });
    for (const s of [1, -1]) p.block("body", [0.2, 0.18, 0.85], { at: [s * 0.14, -0.3, 0.4], rot: [0, s * 0.2, 0], taper: [0.7, 0.6], shift: [0, -0.1], bevel: 0.04 });
    p.block("dark", [0.16, 0.16, 0.5], { at: [0, -0.3, -0.3], taper: [0.7, 0.5], bevel: 0.03 });
  },

  torso(p, c) {
    const d = c.dims;
    p.block("dark", [1.4, 0.6, 1.1], { at: [0, -0.8, 0], bevel: 0.1 });
    const chest = { at: [0, 0.1, 0] as V3, taper: [1.2, 1.1] as [number, number], bevel: 0.18 };
    p.block("body", [1.9, 1.5, 1.7], chest);
    p.band("accent", [1.9, 1.5, 1.7], chest, 0.12, 0.28, 0.03);
    p.block("body", [0.8, 0.55, 0.8], { at: [0, 0.95, 0.5], taper: [0.8, 0.8], bevel: 0.08 });
    p.block("glass", [0.6, 0.12, 0.08], { at: [0, 1.0, 0.92] });
    // jump pack: a rack with two tall pistons
    p.block("dark", [1.5, 1.2, 0.6], { at: [0, 0.1, -1.1], taper: [0.9, 0.9], bevel: 0.08 });
    for (const s of [1, -1]) {
      p.rod("metal", 0.17, [s * 0.5, -0.6, -1.15], [s * 0.5, 0.9, -1.2], { sides: 8 });
      p.rod("dark", 0.22, [s * 0.5, -0.6, -1.15], [s * 0.5, -0.1, -1.17], { sides: 8 });
      p.rod("glass", 0.14, [s * 0.5, -0.85, -1.15], [s * 0.5, -0.6, -1.15], { sides: 8, r2: 0.2 });
    }
    p.rod("dark", 0.26, [1.1, 0.35, -0.1], [d.armX - 0.3, 0.35, -0.1], { sides: 8, mirror: true });
    const pauldron = { at: [d.armX, 0.85, -0.1] as V3, taper: [0.75, 0.85] as [number, number], bevel: 0.1, mirror: true };
    p.block("body", [1.1, 0.5, 1.3], pauldron);
    pylons(p, c, 0.95, 0.22);
  },

  arm(p, c, m) {
    const [ay, az] = armCentre(c, m);
    const fore = { at: [0, ay + 0.1, az + 0.15] as V3, taper: [0.85, 0.9] as [number, number], bevel: 0.1 };
    p.block("body", [0.85, 0.8, 1.4], fore);
    p.band("accent", [0.85, 0.8, 1.4], fore, 0.5, 0.75, 0.03);
    p.block("dark", [0.5, 0.2, 0.95], { at: [0, ay - 0.35, az + 0.45], bevel: 0.05 });
    p.rod("dark", 0.22, [-0.32, ay + 0.2, az - 0.55], [0.32, ay + 0.2, az - 0.55], { sides: 8 });
  },
};

// ---------------------------------------------------------------------------
// JANUS: weapon swapper. Bastion's legs; two faces (visors front and back), arms for one set, the roof for the other; a back rack where the top set folds.
// ---------------------------------------------------------------------------
const janus: MechSpec = {
  ...bastion,

  torso(p, c) {
    const d = c.dims;
    p.block("dark", [1.6, 0.7, 1.3], { at: [0, -0.85, 0], bevel: 0.1 });
    const chest = { at: [0, 0.1, 0] as V3, taper: [1.2, 1.1] as [number, number], bevel: 0.2 };
    p.block("body", [2.2, 1.7, 2.0], chest);
    p.band("accent", [2.2, 1.7, 2.0], chest, 0.1, 0.26, 0.03);
    // two faces
    for (const s of [1, -1]) {
      p.block("body", [0.95, 0.6, 0.5], { at: [0, 0.75, s * 0.95], taper: [0.85, 0.7], bevel: 0.08 });
      p.block("glass", [0.7, 0.13, 0.08], { at: [0, 0.8, s * 1.24] });
    }
    // roof: the top set's base
    p.block("dark", [1.5, 0.35, 1.4], { at: [0, 1.0, 0.05], bevel: 0.06 });
    p.rod("metal", 0.05, [-0.7, 1.2, -0.65], [0.7, 1.2, -0.65]);
    p.rod("metal", 0.05, [-0.7, 1.2, 0.75], [0.7, 1.2, 0.75]);
    // back rack: the top set folds onto it, one clamp per stow pose (MountDef.stow)
    const racked = c.mounts.filter((m) => m.comp === "torso" && m.stow);
    if (racked.length) {
      const xs = racked.map((m) => m.stow!.offset[0]);
      const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
      const ry = Math.min(...racked.map((m) => m.stow!.offset[1]));
      p.block("dark", [x1 - x0 + 0.45, 0.3, 0.25], { at: [(x0 + x1) / 2, ry, -1.1], bevel: 0.05 });
      for (const m of racked) {
        const [x, y, z] = m.stow!.offset;
        p.rod("dark", 0.1, [x, y, -1.1], [x, y, z]);
      }
    }
    p.rod("dark", 0.28, [1.2, 0.4, -0.1], [d.armX - 0.3, 0.4, -0.1], { sides: 8, mirror: true });
    const pauldron = { at: [d.armX, 0.9, -0.1] as V3, taper: [0.75, 0.85] as [number, number], bevel: 0.1, mirror: true };
    p.block("body", [1.2, 0.5, 1.4], pauldron);
    p.band("accent", [1.2, 0.5, 1.4], pauldron, 0, 0.4, 0.03);
    pylons(p, c, 1.2, 0.22);
  },
};

// ---------------------------------------------------------------------------
// BEE-K: a ball on stub legs. The legs pull into it to roll; the weapons stay out.
// ---------------------------------------------------------------------------
/** low-poly half sphere, split at the equator: rings of ten points and a pole (`up`: the upper half) */
function halfBall(p: Parts, mat: "body" | "dark", r: number, up: boolean) {
  const s = up ? 1 : -1;
  const pts: V3[] = [[0, s * r, 0]];
  for (const lat of [0, 0.4, 0.95].map((l) => l * s)) {
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      pts.push([Math.cos(a) * r * Math.cos(lat), Math.sin(lat) * r, Math.sin(a) * r * Math.cos(lat)]);
    }
  }
  p.hull(mat, pts);
}

/** Bee-K's hip sockets: a little below the ball's centre, sunk into its surface, splayed diagonally */
function beekJoints(c: ChassisDef): HipJoint[] {
  const r = c.dims.torso[1];
  const dy = 0.35 * r;
  const out = Math.sqrt(r * r - dy * dy) * 0.9;
  const y = c.dims.torsoY - c.dims.legH - dy;
  return [BEEK_SPLAY, Math.PI - BEEK_SPLAY].map((yaw) => ({ x: Math.sin(yaw) * out, y, z: Math.cos(yaw) * out, yaw }));
}
/** front legs point this far (rad) out from straight ahead, back legs as far out from straight behind */
const BEEK_SPLAY = 1.0;

const beek: MechSpec = {
  // spider legs: the thigh rises from its socket to a knee above the ball's equator, the long shin reaches down and out
  leg: { knee: 1, thigh: -2.3, shin: 2.02, ratio: 2.6, ankle: 0.22, dead: [-1.5, 2.6] },
  hipJoints: beekJoints,

  hips(p, c) {
    // a socket ring per leg, half sunk into the ball (the hips turn with the legs, the ball with the torso)
    for (const j of beekJoints(c)) {
      p.block("dark", [0.62, 0.62, 0.5], { at: [j.x, j.y, j.z], rot: [0, j.yaw, 0], bevel: 0.12, mirror: true });
      p.rod("accent", 0.36, [j.x * 0.92, j.y, j.z * 0.92], [j.x * 1.08, j.y, j.z * 1.08], { sides: 8, mirror: true });
    }
  },

  thigh(p, len) {
    p.rod("dark", 0.22, [-0.24, 0, 0], [0.24, 0, 0], { sides: 8 });
    const seg = { at: [0, -len / 2, 0] as V3, taper: [1.25, 1.35] as [number, number], bevel: 0.06 };
    p.block("body", [0.26, len, 0.3], seg);
    p.band("accent", [0.26, len, 0.3], seg, 0.55, 0.75, 0.025);
    p.rod("metal", 0.05, [0, -0.15, 0.22], [0, -len + 0.15, 0.17]);
    p.rod("dark", 0.17, [-0.2, -len, 0], [0.2, -len, 0], { sides: 8 });
  },

  shin(p, len) {
    // long and tapering to the tip, a dark armoured stretch near the knee
    p.block("body", [0.24, len, 0.28], { at: [0, -len / 2, 0], taper: [1.5, 1.6], bevel: 0.05 });
    p.block("dark", [0.3, len * 0.3, 0.36], { at: [0, -len * 0.2, 0], taper: [1.1, 1.1], bevel: 0.05 });
    p.rod("metal", 0.04, [0, -0.3, -0.2], [0, -len * 0.75, -0.12]);
  },

  foot(p) {
    // a claw tip: the sole is a point on the ground
    const a = beek.leg.ankle;
    p.hull("dark", [
      [0.1, 0.06, 0.1], [-0.1, 0.06, 0.1], [0.1, 0.06, -0.1], [-0.1, 0.06, -0.1],
      [0.05, -a, 0.12], [-0.05, -a, 0.12], [0, -a, 0.02],
    ]);
  },

  // the lower half keeps the legs' heading, the upper half (visor, weapons) turns with the torso
  base(p, c) {
    const r = c.dims.torso[1];
    halfBall(p, "body", r, false);
    p.rod("accent", r * 1.02, [0, -0.12, 0], [0, 0.02, 0], { sides: 10 });
  },

  torso(p, c) {
    const r = c.dims.torso[1];
    halfBall(p, "body", r, true);
    p.rod("dark", r * 0.99, [0, 0, 0], [0, 0.06, 0], { sides: 10 });
    // visor and the weapon sockets
    p.block("glass", [r * 0.8, r * 0.22, 0.1], { at: [0, r * 0.3, r * 0.92], rot: [-0.25, 0, 0] });
    for (const m of c.mounts) {
      const [x, y, z] = m.offset;
      if (m.cls === "heavy") p.block("dark", [0.75, 0.3, 0.75], { at: [x, r - 0.05, z], bevel: 0.05 });
      else p.block("dark", [0.35, 0.35, 0.5], { at: [x * 0.88, y, z * 0.7], bevel: 0.05 });
    }
  },

  arm() {},
};

/**
 * Quad on the sloped front face of a tapered block, for visors.
 * `f0..f1`: bottom..top fraction of the face, `wk`: width fraction.
 */
function slopeQuad(size: V3, at: V3, tx: number, tz: number, sz: number, f0: number, f1: number, wk: number): [V3, V3, V3, V3] {
  const [w, h, d] = [size[0] / 2, size[1] / 2, size[2] / 2];
  const pt = (f: number, s: number): V3 => {
    const x = w * (1 + (tx - 1) * f) * wk * s;
    const z = d * (1 + (tz - 1) * f) + sz * f;
    return [at[0] + x, at[1] - h + 2 * h * f, at[2] + z];
  };
  return [pt(f0, 1), pt(f0, -1), pt(f1, -1), pt(f1, 1)];
}

export const MECH_MODELS: Record<string, MechSpec> = { wisp, ferret, bastion, ibex, janus, beek, goliath };
