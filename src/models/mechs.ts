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
  /** nozzle mouths on the torso bone, where the ability's flames come out (jump, dash, turbo) */
  jets?(c: ChassisDef): Jet[];
  /** hip-bone parts that slide out along `dir` while the ability mode is on, until their lowest point
   *  (`low`, hip-bone y when folded) reaches the ground (Fortress's stabiliser jacks in Siege) */
  deploy?(c: ChassisDef): Deploy[];
}

export interface Jet {
  at: V3;
  /** unit direction the flame blows */
  dir: V3;
  r: number;
}

export interface Deploy {
  build(p: Parts): void;
  dir: V3;
  low: number;
}

/** a nozzle drawn as a rod from `a` to its mouth `b`: the jet at the mouth, blowing along a → b (and its mirror) */
function nozzle(a: V3, b: V3, r: number, mirror = false): Jet[] {
  const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l = Math.hypot(...d);
  const dir: V3 = [d[0] / l, d[1] / l, d[2] / l];
  const j: Jet = { at: b, dir, r };
  return mirror ? [j, { at: [-b[0], b[1], b[2]], dir: [-dir[0], dir[1], dir[2]], r }] : [j];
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

/**
 * Block pointing along +Z (noses, beaks, nozzle fairings): the base face (w × h) is centred on `at`,
 * the tip is `len` ahead and scaled by [tx, ty]. `flatTop` keeps the top face level.
 */
function snout(p: Parts, mat: "body" | "dark" | "accent", w: number, h: number, len: number, at: V3, tx: number, ty: number, flatTop = false, bevel = 0.05) {
  p.block(mat, [w, len, h], {
    at: [at[0], at[1], at[2] + len / 2],
    rot: [Math.PI / 2, 0, 0],
    taper: [tx, ty],
    shift: [0, flatTop ? -(h / 2) * (1 - ty) : 0],
    bevel,
  });
}

/** thin fin through the outline points (x, y, z), `t` thick in x */
function fin(p: Parts, mat: "body" | "dark" | "accent", pts: V3[], t = 0.06, mirror = false) {
  p.hull(mat, pts.flatMap(([x, y, z]): V3[] => [[x - t / 2, y, z], [x + t / 2, y, z]]), { mirror });
}

// ---------------------------------------------------------------------------
// WISP: light scout. Reverse-joint legs, wedge cockpit pod, dorsal fin, jump jets on the back.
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
    p.block("dark", [0.13, 0.14, 0.4], { at: [0, -0.28, -0.26], taper: [0.7, 0.5], shift: [0, 0.1], bevel: 0.03 });
  },

  jets: () => nozzle([0.32, -0.35, -1.02], [0.32, -0.77, -1.05], 0.15, true),

  torso(p, c) {
    // core pod and the sloped cockpit nose
    const core = { at: [0, 0.05, -0.15] as V3, taper: [0.85, 0.8] as [number, number], bevel: 0.15 };
    p.block("body", [1.7, 1.3, 1.7], core);
    p.band("accent", [1.7, 1.3, 1.7], core, 0.12, 0.3, 0.03);
    const nose: V3 = [1.1, 0.85, 0.6];
    p.block("body", nose, { at: [0, 0, 0.7], taper: [0.8, 0.5], shift: [0, -0.1], bevel: 0.08 });
    p.panel("glass", slopeQuad(nose, [0, 0, 0.7], 0.8, 0.5, -0.1, 0.55, 0.92, 0.7), 0.05);
    // dorsal fin
    fin(p, "accent", [[0, 0.6, -0.9], [0, 0.7, 0.1], [0, 1.2, -0.85]], 0.1);
    // jump jets
    p.block("dark", [1.1, 1.0, 0.35], { at: [0, 0.05, -1.0], taper: [0.9, 0.8], bevel: 0.08 });
    for (const s of [1, -1]) {
      p.rod("metal", 0.17, [s * 0.32, -0.35, -1.02], [s * 0.32, -0.75, -1.05], { sides: 8, r2: 0.22 });
      p.rod("jet", 0.15, [s * 0.32, -0.72, -1.05], [s * 0.32, -0.77, -1.05], { sides: 8 });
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
// KESTREL: Wisp's family, no jump. Raptor: longer raked bird legs with talons, a pointed beak with
// a bubble canopy, V-tail fins, swept wing plates over the shoulders, blade arm pods.
// ---------------------------------------------------------------------------
const kestrel: MechSpec = {
  leg: { knee: -1, thigh: 0.6, shin: -1.15, ratio: 1.2, ankle: 0.3 },

  hips(p, c) {
    const x = c.dims.legX;
    p.block("dark", [x * 2 - 0.3, 0.4, 0.55], { at: [0, -0.05, 0], bevel: 0.08 });
    p.block("accent", [0.3, 0.55, 0.7], { at: [0, -0.3, 0.05], taper: [0.6, 0.9], bevel: 0.05 });
  },

  thigh(p, len) {
    p.rod("dark", 0.2, [-0.26, 0, 0], [0.26, 0, 0], { sides: 8 });
    p.block("body", [0.26, len, 0.32], { at: [0, -len / 2, 0], taper: [1.4, 1.5], bevel: 0.05 });
    fin(p, "accent", [[0, -0.1, 0.15], [0, -len * 0.8, 0.15], [0, -len * 0.3, 0.42]], 0.1);
  },

  shin(p, len) {
    p.rod("dark", 0.15, [-0.2, 0, 0], [0.2, 0, 0], { sides: 8 });
    p.block("body", [0.2, len, 0.24], { at: [0, -len / 2, 0], taper: [1.4, 1.6], bevel: 0.04 });
    // spur behind the knee
    fin(p, "dark", [[0, 0.1, -0.08], [0, -0.45, -0.08], [0, 0.25, -0.5]], 0.12);
    p.rod("metal", 0.04, [0, -0.2, 0.15], [0, -len * 0.85, 0.1]);
    p.rod("dark", 0.11, [-0.15, -len, 0], [0.15, -len, 0], { sides: 8 });
  },

  foot(p) {
    // three talons forward, one back
    p.block("dark", [0.24, 0.22, 0.28], { at: [0, -0.1, 0], bevel: 0.04 });
    for (const a of [-0.45, 0, 0.45])
      p.block("body", [0.12, 0.12, 0.62], { at: [Math.sin(a) * 0.3, -0.24, Math.cos(a) * 0.3 + 0.02], rot: [0, a, 0], taper: [0.6, 0.4], shift: [0, -0.1], bevel: 0.03 });
    p.block("accent", [0.1, 0.1, 0.36], { at: [0, -0.25, -0.26], taper: [0.6, 0.4], shift: [0, 0.1], bevel: 0.02 });
  },

  torso(p, c) {
    const core = { at: [0, 0, -0.25] as V3, taper: [0.8, 0.8] as [number, number], bevel: 0.12 };
    p.block("body", [1.5, 1.15, 1.4], core);
    p.band("accent", [1.5, 1.15, 1.4], core, 0.1, 0.25, 0.03);
    // beak and bubble canopy
    snout(p, "body", 1.0, 0.8, 1.0, [0, 0.05, 0.4], 0.3, 0.35, true);
    p.hull("glass", [
      [0.28, 0.44, 0.45], [-0.28, 0.44, 0.45], [0.1, 0.44, 1.15], [-0.1, 0.44, 1.15],
      [0.2, 0.66, 0.55], [-0.2, 0.66, 0.55], [0.05, 0.56, 0.95], [-0.05, 0.56, 0.95],
    ]);
    // V-tail
    fin(p, "accent", [[0.33, 0.5, -0.3], [0.43, 0.5, -0.9], [0.88, 1.2, -1.0], [0.7, 1.15, -0.75]], 0.06, true);
    // tail block and sensor boom (no jets)
    p.block("dark", [0.8, 0.7, 0.4], { at: [0, 0, -1.05], taper: 0.8, bevel: 0.06 });
    p.rod("dark", 0.06, [0, 0.1, -1.2], [0, 0.22, -1.55], { sides: 6 });
    p.rod("metal", 0.03, [0, 0.22, -1.55], [0, 0.26, -1.7], { sides: 4 });
    // shoulders and swept wing plates
    p.rod("dark", 0.18, [0.65, 0.15, -0.2], [c.dims.armX - 0.3, 0.15, -0.2], { sides: 8, mirror: true });
    p.panel("body", [[0.6, 0.55, 0.1], [1.45, 0.82, -0.25], [1.55, 0.82, -0.85], [0.6, 0.55, -0.7]], 0.08, { mirror: true });
    p.panel("accent", [[1.2, 0.79, -0.15], [1.45, 0.86, -0.25], [1.55, 0.86, -0.85], [1.3, 0.79, -0.75]], 0.06, { mirror: true });
    pylons(p, c, 0.6, 0.24);
  },

  arm(p, c, m) {
    const [ay, az] = armCentre(c, m);
    const pod = { at: [0, ay + 0.15, az + 0.3] as V3, taper: [0.7, 0.75] as [number, number], bevel: 0.08 };
    p.block("body", [0.55, 0.6, 1.6], pod);
    p.band("accent", [0.55, 0.6, 1.6], pod, 0.55, 0.75, 0.03);
    fin(p, "accent", [[0, ay + 0.4, az - 0.3], [0, ay + 0.4, az + 0.6], [0, ay + 0.75, az - 0.45]], 0.06);
    p.block("dark", [0.32, 0.22, 1.2], { at: [0, ay - 0.22, az + 0.45], bevel: 0.04 });
    p.rod("dark", 0.16, [-0.25, ay + 0.15, az - 0.55], [0.25, ay + 0.15, az - 0.55], { sides: 8 });
  },
};

// ---------------------------------------------------------------------------
// FERRET: light dasher. Crouched human legs with swept knee guards, a low hammerhead body with three
// eye lenses, side intakes, twin dash boosters, slatted arm pods with chin blades.
// ---------------------------------------------------------------------------
const ferret: MechSpec = {
  leg: { knee: 1, thigh: -0.65, shin: 1.25, ratio: 1.05, ankle: 0.28 },

  hips(p, c) {
    const x = c.dims.legX;
    p.block("dark", [x * 2 - 0.2, 0.4, 0.6], { at: [0, 0, 0], bevel: 0.08 });
    p.block("body", [0.5, 0.35, 0.5], { at: [0, -0.15, 0.1], taper: [1.3, 1], bevel: 0.05 });
  },

  thigh(p, len) {
    p.rod("dark", 0.19, [-0.25, 0, 0], [0.25, 0, 0], { sides: 8 });
    p.block("body", [0.28, len, 0.34], { at: [0, -len / 2, 0], taper: [1.35, 1.25], bevel: 0.05 });
    p.rod("metal", 0.05, [0.19, -0.15, -0.1], [0.17, -len + 0.15, -0.1]);
  },

  shin(p, len) {
    p.rod("dark", 0.15, [-0.21, 0, 0], [0.21, 0, 0], { sides: 8 });
    p.block("body", [0.24, len, 0.28], { at: [0, -len / 2, -0.02], taper: [1.3, 1.4], bevel: 0.05 });
    // knee guard swept up past the joint
    p.hull("accent", [
      [0.17, 0.28, 0.1], [-0.17, 0.28, 0.1], [0.14, -len * 0.45, 0.16], [-0.14, -len * 0.45, 0.16],
      [0.13, 0.12, 0.32], [-0.13, 0.12, 0.32], [0, -len * 0.15, 0.3],
    ]);
    p.rod("dark", 0.11, [-0.17, -len, 0], [0.17, -len, 0], { sides: 8 });
  },

  foot(p) {
    p.block("dark", [0.28, 0.22, 0.3], { at: [0, -0.09, 0], bevel: 0.04 });
    p.block("body", [0.32, 0.13, 1.0], { at: [0, -0.215, 0.2], taper: [0.7, 0.8], shift: [0, 0.05], bevel: 0.03 });
    p.block("dark", [0.12, 0.12, 0.35], { at: [0, -0.22, -0.38], taper: [0.6, 0.5], bevel: 0.02 });
  },

  jets: () => nozzle([0.45, -0.05, -0.8], [0.45, -0.21, -1.36], 0.33, true),

  torso(p, c) {
    // hammerhead: low, widest at the front
    p.hull("body", [
      [0.75, -0.5, -0.85], [-0.75, -0.5, -0.85], [0.7, 0.35, -0.85], [-0.7, 0.35, -0.85],
      [0.5, 0.5, -0.15], [-0.5, 0.5, -0.15],
      [0.95, -0.45, 0.65], [-0.95, -0.45, 0.65], [0.95, -0.1, 0.65], [-0.95, -0.1, 0.65],
      [0.6, -0.4, 0.95], [-0.6, -0.4, 0.95], [0.6, -0.08, 0.95], [-0.6, -0.08, 0.95],
    ]);
    p.panel("glass", [[-0.32, 0.0, 0.85], [0.32, 0.0, 0.85], [0.32, 0.42, 0.05], [-0.32, 0.42, 0.05]], 0.05);
    // eye band with three lenses
    p.block("dark", [1.1, 0.2, 0.08], { at: [0, -0.25, 0.95] });
    for (const x of [-0.32, 0, 0.32]) p.rod("glass", 0.075, [x, -0.25, 0.96], [x, -0.25, 1.04], { sides: 6 });
    // side intakes and dorsal stripes
    p.block("dark", [0.1, 0.28, 0.45], { at: [0.88, -0.27, 0.25], bevel: 0.02, mirror: true });
    p.block("accent", [0.12, 0.06, 0.8], { at: [0.25, 0.46, -0.45], mirror: true });
    // dash boosters: two big nozzles at the back, angled down
    for (const s of [1, -1]) {
      p.rod("dark", 0.28, [s * 0.45, -0.05, -0.8], [s * 0.45, -0.2, -1.32], { sides: 8, r2: 0.36 });
      p.rod("jet", 0.33, [s * 0.45, -0.2, -1.31], [s * 0.45, -0.21, -1.36], { sides: 8 });
    }
    p.rod("dark", 0.025, [0.4, 0.45, -0.5], [0.55, 1.0, -0.75], { sides: 4, mirror: true });
    p.rod("dark", 0.17, [0.75, -0.05, -0.1], [c.dims.armX - 0.3, -0.05, -0.1], { sides: 8, mirror: true });
    pylons(p, c, 0.45, 0.2);
  },

  arm(p, c, m) {
    const [ay, az] = armCentre(c, m);
    const fore = { at: [0, ay + 0.1, az + 0.15] as V3, taper: [0.8, 0.85] as [number, number], bevel: 0.08 };
    p.block("body", [0.62, 0.62, 1.2], fore);
    // intake slats on the outer side, a blade under the front
    for (const z of [-0.25, 0, 0.25]) p.block("dark", [0.06, 0.38, 0.12], { at: [0.29, ay + 0.1, az + 0.15 + z] });
    p.hull("accent", [[0.2, ay - 0.15, az + 0.45], [-0.2, ay - 0.15, az + 0.45], [0.12, ay - 0.22, az + 0.95], [-0.12, ay - 0.22, az + 0.95], [0, ay - 0.36, az + 0.55]]);
    p.rod("dark", 0.16, [-0.24, ay + 0.15, az - 0.45], [0.24, ay + 0.15, az - 0.45], { sides: 8 });
  },
};

// ---------------------------------------------------------------------------
// BASTION: medium line mech. Boxy: human legs with hip skirts, square chest with a vented front slab,
// a low wide helmet with side sensors, squared pauldrons, a vented backpack.
// ---------------------------------------------------------------------------
const bastion: MechSpec = {
  leg: { knee: 1, thigh: -0.3, shin: 0.6, ratio: 1, ankle: 0.4 },

  hips(p, c) {
    const x = c.dims.legX;
    p.block("dark", [x * 2 - 0.3, 0.6, 0.9], { at: [0, 0, 0], bevel: 0.12 });
    p.block("body", [0.8, 0.6, 0.35], { at: [0, -0.15, 0.5], taper: [1.3, 1], bevel: 0.06 });
    p.block("body", [0.2, 0.9, 1.0], { at: [x + 0.5, -0.35, 0], rot: [0, 0, -0.1], taper: [1, 0.9], bevel: 0.04, mirror: true });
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
    p.block("dark", [1.7, 0.7, 1.3], { at: [0, -0.85, 0], bevel: 0.1 });
    const chest = { at: [0, 0.15, -0.05] as V3, taper: [1.08, 0.95] as [number, number], bevel: 0.12 };
    p.block("body", [2.6, 1.5, 2.0], chest);
    p.band("accent", [2.6, 1.5, 2.0], chest, 0.08, 0.2, 0.03);
    // front slab with vent slats
    p.block("body", [1.9, 0.9, 0.3], { at: [0, 0.05, 1.0], taper: [1, 0.7], bevel: 0.06 });
    for (const y of [-0.17, 0.03, 0.23]) p.block("dark", [0.5, 0.07, 0.06], { at: [0.5, y, 1.14], mirror: true });
    // low wide helmet, one long visor, a sensor box each side
    p.block("body", [1.2, 0.55, 0.9], { at: [0, 1.05, 0.45], taper: [0.85, 0.8], bevel: 0.08 });
    p.block("glass", [0.95, 0.13, 0.08], { at: [0, 1.07, 0.89], rot: [-0.12, 0, 0] });
    p.block("dark", [0.22, 0.3, 0.42], { at: [0.66, 1.0, 0.4], bevel: 0.04, mirror: true });
    p.rod("dark", 0.025, [0.7, 1.15, 0.3], [0.76, 1.75, 0.15], { sides: 4, mirror: true });
    // backpack with two vent grilles
    p.block("dark", [1.8, 1.3, 0.6], { at: [0, 0.2, -1.25], taper: [0.95, 0.9], bevel: 0.08 });
    for (const x of [0.3, 0.5, 0.7]) p.block("metal", [0.07, 0.9, 0.08], { at: [x, 0.2, -1.56], mirror: true });
    // shoulders: joint and pauldron stay with the torso, the arm below pitches
    p.rod("dark", 0.3, [1.3, 0.45, -0.1], [d.armX - 0.3, 0.45, -0.1], { sides: 8, mirror: true });
    const pd = { at: [d.armX, 0.95, -0.1] as V3, taper: [0.92, 0.92] as [number, number], bevel: 0.06, mirror: true };
    p.block("body", [1.4, 0.5, 1.6], pd);
    p.band("accent", [1.4, 0.5, 1.6], pd, 0, 0.3, 0.03);
    p.block("dark", [1.2, 0.14, 0.14], { at: [d.armX, 1.22, 0.55], mirror: true });
    pylons(p, c, 0.9, 0.24);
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
// PALADIN: Bastion's family, a knight. V-shaped breastplate with a keel, a tall helm with a T visor
// and a crest, layered pauldrons, a tabard and a cape, pointed knee cops and sabatons, gauntlets.
// ---------------------------------------------------------------------------
const paladin: MechSpec = {
  leg: { knee: 1, thigh: -0.3, shin: 0.6, ratio: 1, ankle: 0.4 },

  hips(p, c) {
    const x = c.dims.legX;
    p.block("dark", [x * 2 - 0.3, 0.6, 0.9], { at: [0, 0, 0], bevel: 0.12 });
    // tabard: a pointed plate hanging in front
    p.hull("accent", [
      [0.45, 0.1, 0.5], [-0.45, 0.1, 0.5], [0.45, 0.1, 0.6], [-0.45, 0.1, 0.6],
      [0.3, -1.1, 0.55], [-0.3, -1.1, 0.55], [0.3, -1.1, 0.65], [-0.3, -1.1, 0.65],
      [0, -1.4, 0.6], [0, -1.4, 0.66],
    ]);
  },

  thigh(p, len) {
    p.rod("dark", 0.28, [-0.36, 0, 0], [0.36, 0, 0], { sides: 8 });
    p.block("body", [0.46, len, 0.55], { at: [0, -len / 2, 0], taper: [1.3, 1.2], bevel: 0.08 });
    p.block("body", [0.5, len * 0.55, 0.14], { at: [0, -len * 0.35, 0.3], taper: [1.15, 1], bevel: 0.04 });
  },

  shin(p, len) {
    p.rod("dark", 0.23, [-0.3, 0, 0], [0.3, 0, 0], { sides: 8 });
    // pointed knee cop
    p.hull("accent", [[0.28, 0.2, 0.18], [-0.28, 0.2, 0.18], [0.28, -0.3, 0.18], [-0.28, -0.3, 0.18], [0, -0.02, 0.58], [0.18, 0.34, 0.08], [-0.18, 0.34, 0.08]]);
    p.block("body", [0.42, len, 0.46], { at: [0, -len / 2, -0.02], taper: [1.25, 1.3], bevel: 0.08 });
    // greave with a ridge down the front
    p.hull("body", [[0.25, -0.3, 0.18], [-0.25, -0.3, 0.18], [0.2, -len + 0.3, 0.16], [-0.2, -len + 0.3, 0.16], [0, -len * 0.4, 0.38]]);
    p.rod("dark", 0.17, [-0.22, -len, 0], [0.22, -len, 0], { sides: 8 });
  },

  foot(p) {
    p.block("dark", [0.4, 0.3, 0.4], { at: [0, -0.12, 0], bevel: 0.06 });
    // pointed sabaton
    p.hull("body", [
      [0.33, -0.4, -0.45], [-0.33, -0.4, -0.45], [0.3, -0.15, -0.4], [-0.3, -0.15, -0.4],
      [0.3, -0.4, 0.5], [-0.3, -0.4, 0.5], [0.22, -0.18, 0.35], [-0.22, -0.18, 0.35],
      [0, -0.4, 1.05], [0, -0.3, 1.0],
    ]);
  },

  torso(p, c) {
    const d = c.dims;
    p.block("dark", [1.5, 0.7, 1.2], { at: [0, -0.85, 0], bevel: 0.1 });
    // V-shaped chest with a keeled breastplate
    const chest = { at: [0, 0.2, -0.05] as V3, taper: [1.22, 1.05] as [number, number], bevel: 0.15 };
    p.block("body", [2.0, 1.6, 1.9], chest);
    p.band("accent", [2.0, 1.6, 1.9], chest, 0, 0.12, 0.03);
    p.hull("body", [[0.9, -0.5, 0.9], [-0.9, -0.5, 0.9], [1.1, 0.95, 0.94], [-1.1, 0.95, 0.94], [0, -0.55, 1.22], [0, 0.95, 1.28]]);
    // tall helm: T visor, crest
    p.block("dark", [0.5, 0.3, 0.5], { at: [0, 0.95, 0.35] });
    p.block("body", [0.75, 0.75, 0.85], { at: [0, 1.15, 0.45], taper: [0.75, 0.85], bevel: 0.1 });
    p.block("glass", [0.55, 0.09, 0.06], { at: [0, 1.23, 0.86] });
    p.block("glass", [0.1, 0.32, 0.06], { at: [0, 1.06, 0.87] });
    fin(p, "accent", [[0, 1.45, 0.75], [0, 1.45, 0.0], [0, 1.78, -0.1], [0, 1.62, 0.6]], 0.08);
    // slim back pack and a cape
    p.block("dark", [1.4, 1.1, 0.45], { at: [0, 0.3, -1.15], taper: [0.9, 0.9], bevel: 0.08 });
    p.hull("accent", [
      [1.15, 0.95, -0.95], [-1.15, 0.95, -0.95], [1.15, 0.95, -1.05], [-1.15, 0.95, -1.05],
      [0.95, -1.1, -1.4], [-0.95, -1.1, -1.4], [0.95, -1.1, -1.5], [-0.95, -1.1, -1.5],
    ]);
    // shoulders: layered pauldrons, flared up at the outer edge
    p.rod("dark", 0.3, [1.2, 0.45, -0.1], [d.armX - 0.3, 0.45, -0.1], { sides: 8, mirror: true });
    p.block("body", [1.3, 0.4, 1.6], { at: [d.armX - 0.1, 1.0, -0.1], rot: [0, 0, 0.18], taper: [0.8, 0.85], bevel: 0.08, mirror: true });
    p.block("accent", [1.25, 0.18, 1.5], { at: [d.armX - 0.02, 0.76, -0.1], rot: [0, 0, 0.18], bevel: 0.05, mirror: true });
    p.block("body", [1.15, 0.18, 1.4], { at: [d.armX + 0.04, 0.58, -0.1], rot: [0, 0, 0.18], bevel: 0.05, mirror: true });
    pylons(p, c, 1.0, 0.24);
  },

  arm(p, c, m) {
    const [ay, az] = armCentre(c, m);
    p.block("dark", [0.5, 0.8, 0.55], { at: [0, ay + 0.9, az], bevel: 0.08 });
    p.block("body", [0.85, 0.8, 1.3], { at: [0, ay + 0.05, az + 0.1], taper: [0.8, 0.85], bevel: 0.1 });
    // flared cuff at the wrist, pointed elbow cop
    p.block("body", [1.0, 0.95, 0.28], { at: [0, ay + 0.05, az + 0.85], bevel: 0.06 });
    p.block("accent", [1.04, 0.14, 0.3], { at: [0, ay + 0.4, az + 0.85] });
    p.hull("body", [[0.3, ay + 0.38, az - 0.5], [-0.3, ay + 0.38, az - 0.5], [0.3, ay - 0.28, az - 0.5], [-0.3, ay - 0.28, az - 0.5], [0, ay + 0.05, az - 0.95]]);
    p.rod("dark", 0.25, [-0.35, ay + 0.2, az - 0.6], [0.35, ay + 0.2, az - 0.6], { sides: 8 });
  },
};

// ---------------------------------------------------------------------------
// IBEX: medium jumper. Long reverse-joint legs on springs with cloven hooves, a hunched chest,
// a ram head pushed forward with swept-back horns, a jump pack with pistons and angled nozzles.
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
    p.block("accent", [0.46, len * 0.3, 0.3], { at: [0, -len * 0.25, 0.14], taper: [1.1, 1.1], bevel: 0.04 });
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
    // cloven hoof
    p.block("dark", [0.34, 0.28, 0.4], { at: [0, -0.1, 0], bevel: 0.05 });
    for (const s of [1, -1]) p.block("body", [0.22, 0.3, 0.6], { at: [s * 0.13, -0.25, 0.12], taper: [0.85, 0.6], shift: [0, 0.08], bevel: 0.05 });
    p.block("dark", [0.2, 0.14, 0.25], { at: [0, -0.33, -0.25], taper: [0.7, 0.6], bevel: 0.03 });
  },

  jets: () => nozzle([0.5, -0.45, -1.15], [0.61, -0.93, -1.37], 0.27, true),

  torso(p, c) {
    const d = c.dims;
    p.block("dark", [1.3, 0.6, 1.0], { at: [0, -0.8, -0.1], bevel: 0.1 });
    // hunched chest: the top leans forward
    const chest = { at: [0, 0.1, -0.15] as V3, taper: [1.15, 0.85] as [number, number], shift: [0, 0.3] as [number, number], bevel: 0.18 };
    p.block("body", [1.9, 1.5, 1.8], chest);
    p.band("accent", [1.9, 1.5, 1.8], chest, 0.12, 0.28, 0.03);
    // ram head on a short neck, horns swept back
    p.rod("dark", 0.22, [0, 0.45, 0.45], [0, 0.55, 0.85], { sides: 6 });
    snout(p, "body", 0.75, 0.6, 0.6, [0, 0.55, 0.75], 0.6, 0.6, false, 0.06);
    p.block("glass", [0.38, 0.1, 0.05], { at: [0, 0.6, 1.36] });
    const horn: V3[] = [[0.22, 0.78, 0.95], [0.45, 1.08, 0.6], [0.56, 1.15, 0.05], [0.5, 0.9, -0.35]];
    for (let i = 0; i < horn.length - 1; i++) p.rod("metal", 0.1 - i * 0.025, horn[i], horn[i + 1], { r2: 0.085 - i * 0.025, mirror: true });
    // jump pack: two tall pistons and a pair of angled nozzles
    p.block("dark", [1.5, 1.3, 0.6], { at: [0, 0.15, -1.0], taper: [0.9, 0.9], bevel: 0.08 });
    for (const s of [1, -1]) {
      p.rod("metal", 0.17, [s * 0.5, -0.55, -1.05], [s * 0.5, 1.0, -1.1], { sides: 8 });
      p.rod("dark", 0.24, [s * 0.5, -0.45, -1.15], [s * 0.6, -0.9, -1.35], { sides: 8, r2: 0.3 });
      p.rod("jet", 0.27, [s * 0.6, -0.88, -1.34], [s * 0.61, -0.93, -1.37], { sides: 8 });
    }
    // shoulder drums
    p.rod("body", 0.42, [1.0, 0.4, -0.1], [d.armX - 0.35, 0.4, -0.1], { sides: 6, mirror: true });
    p.rod("accent", 0.45, [d.armX - 0.6, 0.4, -0.1], [d.armX - 0.45, 0.4, -0.1], { sides: 6, mirror: true });
    pylons(p, c, 0.85, 0.22);
  },

  arm(p, c, m) {
    const [ay, az] = armCentre(c, m);
    const fore = { at: [0, ay + 0.1, az + 0.15] as V3, taper: [0.85, 0.9] as [number, number], bevel: 0.2 };
    p.block("body", [0.85, 0.8, 1.4], fore);
    p.band("accent", [0.85, 0.8, 1.4], fore, 0.5, 0.75, 0.03);
    p.block("dark", [0.5, 0.2, 0.95], { at: [0, ay - 0.35, az + 0.45], bevel: 0.05 });
    p.rod("dark", 0.22, [-0.32, ay + 0.2, az - 0.55], [0.32, ay + 0.2, az - 0.55], { sides: 8 });
  },
};

// ---------------------------------------------------------------------------
// JANUS: weapon swapper, symmetric front to back. Pillar legs with plates front and back and a
// two-ended foot, an octagonal drum torso with a face on each side, a roof beam carrying the top
// set, a back rack where it folds, ridged shoulders, arms with a slide rail underneath.
// ---------------------------------------------------------------------------
const janus: MechSpec = {
  leg: { knee: 1, thigh: -0.2, shin: 0.4, ratio: 0.95, ankle: 0.4 },

  hips(p, c) {
    const x = c.dims.legX;
    p.block("dark", [x * 2 - 0.3, 0.6, 0.9], { at: [0, 0, 0], bevel: 0.12 });
    p.rod("body", 0.55, [0, -0.35, 0], [0, 0.2, 0], { sides: 8 });
  },

  thigh(p, len) {
    p.rod("dark", 0.28, [-0.36, 0, 0], [0.36, 0, 0], { sides: 8 });
    p.rod("body", 0.28, [0, -0.1, 0], [0, -len + 0.1, 0], { sides: 8, r2: 0.22 });
    for (const s of [1, -1]) p.block("accent", [0.32, len * 0.5, 0.08], { at: [0, -len * 0.5, s * 0.27], bevel: 0.03 });
  },

  shin(p, len) {
    p.rod("dark", 0.23, [-0.3, 0, 0], [0.3, 0, 0], { sides: 8 });
    p.block("body", [0.44, len, 0.44], { at: [0, -len / 2, 0], taper: [1.2, 1.2], bevel: 0.08 });
    for (const s of [1, -1]) p.block("dark", [0.4, 0.35, 0.15], { at: [0, -0.05, s * 0.3], taper: 0.75, bevel: 0.04 });
    p.rod("dark", 0.17, [-0.22, -len, 0], [0.22, -len, 0], { sides: 8 });
  },

  foot(p) {
    p.block("dark", [0.4, 0.3, 0.4], { at: [0, -0.12, 0], bevel: 0.06 });
    p.block("body", [0.7, 0.25, 1.3], { at: [0, -0.275, 0], taper: [0.85, 0.7], bevel: 0.06 });
    for (const s of [1, -1]) p.block("dark", [0.6, 0.16, 0.3], { at: [0, -0.32, s * 0.62], taper: [1, 0.4], shift: [0, -s * 0.08], bevel: 0.03 });
  },

  torso(p, c) {
    const d = c.dims;
    const r = Math.min(d.torso[0], d.torso[2]) * 0.95;
    p.block("dark", [1.5, 0.7, 1.5], { at: [0, -0.85, 0], bevel: 0.1 });
    p.rod("body", r, [0, -0.55, 0], [0, 0.95, 0], { sides: 8, r2: r * 0.92, spin: 0 });
    p.rod("accent", r + 0.03, [0, -0.4, 0], [0, -0.22, 0], { sides: 8, spin: 0 });
    // two faces
    for (const s of [1, -1]) {
      p.block("body", [0.9, 0.55, 0.4], { at: [0, 0.7, s * (r - 0.05)], taper: [0.85, 0.7], bevel: 0.08 });
      p.block("glass", [0.65, 0.12, 0.06], { at: [0, 0.75, s * (r + 0.08)] });
    }
    // roof beam: the top set's base, out to the shoulder hardpoints
    const top = c.mounts.filter((m) => m.comp === "torso");
    const w = Math.max(0.8, ...top.map((m) => Math.abs(m.offset[0]) + 0.3));
    p.block("dark", [w * 2, 0.3, 1.2], { at: [0, 1.05, 0.05], bevel: 0.06 });
    p.rod("metal", 0.05, [-w + 0.1, 1.24, -0.45], [w - 0.1, 1.24, -0.45]);
    p.rod("metal", 0.05, [-w + 0.1, 1.24, 0.55], [w - 0.1, 1.24, 0.55]);
    // back rack: the top set folds onto it, one clamp per stow pose (MountDef.stow)
    const racked = top.filter((m) => m.stow);
    if (racked.length) {
      const xs = racked.map((m) => m.stow!.offset[0]);
      const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
      const ry = Math.min(...racked.map((m) => m.stow!.offset[1]));
      const rz = -(r + 0.1);
      p.block("dark", [x1 - x0 + 0.45, 0.3, 0.25], { at: [(x0 + x1) / 2, ry, rz], bevel: 0.05 });
      for (const m of racked) {
        const [x, y, z] = m.stow!.offset;
        p.rod("dark", 0.1, [x, y, rz], [x, y, z]);
      }
    }
    // ridged shoulders, the same front and back
    p.rod("dark", 0.28, [1.1, 0.4, -0.1], [d.armX - 0.3, 0.4, -0.1], { sides: 8, mirror: true });
    const sh = { at: [d.armX, 0.85, -0.1] as V3, taper: [0.5, 1] as [number, number], bevel: 0.08, mirror: true };
    p.block("body", [1.1, 0.55, 1.8], sh);
    p.band("accent", [1.1, 0.55, 1.8], sh, 0, 0.3, 0.03);
    pylons(p, c, 1.2, 0.22);
  },

  arm(p, c, m) {
    const [ay, az] = armCentre(c, m);
    p.block("dark", [0.5, 0.8, 0.55], { at: [0, ay + 0.9, az], bevel: 0.08 });
    const fore = { at: [0, ay + 0.05, az + 0.1] as V3, taper: [0.9, 0.95] as [number, number], bevel: 0.08 };
    p.block("body", [0.9, 0.8, 1.6], fore);
    p.band("accent", [0.9, 0.8, 1.6], fore, 0.8, 1, 0.03);
    // the slide rail the arm weapon runs back along when stowed
    p.block("dark", [0.45, 0.1, 1.75], { at: [0, ay - 0.38, az + 0.1] });
    p.rod("metal", 0.05, [0.18, ay - 0.44, az - 0.75], [0.18, ay - 0.44, az + 0.95], { mirror: true });
    p.rod("dark", 0.25, [-0.35, ay + 0.2, az - 0.6], [0.35, ay + 0.2, az - 0.6], { sides: 8 });
  },
};

// ---------------------------------------------------------------------------
// GOLIATH: heavy, Turbo. Wide hull with a sloped glacis, visor under a brow, chest turret socket,
// twin booster nozzles on the back and calf thrusters, huge arm housings, thick legs.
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
    // calf thruster
    p.rod("dark", 0.2, [0, -len * 0.25, -0.4], [0, -len * 0.5, -0.6], { sides: 8, r2: 0.26 });
    p.rod("jet", 0.23, [0, -len * 0.49, -0.59], [0, -len * 0.52, -0.62], { sides: 8 });
    p.rod("dark", 0.26, [-0.36, -len, 0], [0.36, -len, 0], { sides: 8 });
  },

  foot(p) {
    p.block("dark", [0.7, 0.4, 0.7], { at: [0, -0.18, 0], bevel: 0.08 });
    p.block("body", [1.3, 0.35, 1.9], { at: [0, -0.325, 0.2], taper: [0.85, 0.75], bevel: 0.1 });
    p.block("dark", [0.5, 0.25, 0.4], { at: [0.33, -0.375, 1.25], taper: [1, 0.5], shift: [0, -0.1], bevel: 0.04, mirror: true });
    p.block("dark", [0.8, 0.3, 0.4], { at: [0, -0.35, -0.85], taper: [0.9, 0.6], bevel: 0.05 });
  },

  jets: () => nozzle([0.72, 0.15, -1.95], [0.72, -0.27, -2.43], 0.47, true),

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
    // turbo: booster block with two big nozzles angled down
    p.block("dark", [2.6, 1.6, 0.5], { at: [0, 0.35, -1.85], taper: [0.9, 0.85], bevel: 0.08 });
    for (const s of [1, -1]) {
      p.rod("dark", 0.42, [s * 0.72, 0.15, -1.95], [s * 0.72, -0.25, -2.4], { sides: 8, r2: 0.52 });
      p.rod("jet", 0.47, [s * 0.72, -0.23, -2.38], [s * 0.72, -0.27, -2.43], { sides: 8 });
      p.block("metal", [0.5, 0.08, 0.1], { at: [s * 0.72, 0.85, -2.12] });
      p.block("metal", [0.5, 0.08, 0.1], { at: [s * 0.72, 1.0, -2.1] });
    }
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
// GOLIATH-L: Goliath's family, stripped for five light guns. Exposed dark frame under a shoulder
// yoke, a raised head on a neck with a crest comb, one big central booster and two small ones,
// slim tube arms with ammo drums, legs with bare pistons.
// ---------------------------------------------------------------------------
const goliathL: MechSpec = {
  leg: goliath.leg,
  hips: goliath.hips,
  foot: goliath.foot,

  thigh(p, len) {
    p.rod("dark", 0.38, [-0.5, 0, 0], [0.5, 0, 0], { sides: 8 });
    p.block("dark", [0.5, len, 0.55], { at: [0, -len / 2, 0], taper: [1.2, 1.2], bevel: 0.08 });
    p.block("body", [0.7, len * 0.7, 0.2], { at: [0, -len * 0.45, 0.32], taper: [1.15, 1], bevel: 0.05 });
    p.rod("metal", 0.09, [0.38, -0.3, 0], [0.34, -len + 0.3, 0], { mirror: true });
  },

  shin(p, len) {
    p.rod("dark", 0.3, [-0.42, 0, 0], [0.42, 0, 0], { sides: 8 });
    p.block("dark", [0.55, len, 0.55], { at: [0, -len / 2, 0], taper: [1.2, 1.25], bevel: 0.08 });
    p.block("body", [0.75, len * 0.6, 0.22], { at: [0, -len * 0.4, 0.32], taper: [1.2, 1], bevel: 0.05 });
    p.block("accent", [0.7, 0.4, 0.25], { at: [0, -0.1, 0.38], taper: 0.75, bevel: 0.06 });
    p.rod("metal", 0.08, [0, -0.25, -0.32], [0, -len + 0.3, -0.3]);
    p.rod("dark", 0.26, [-0.36, -len, 0], [0.36, -len, 0], { sides: 8 });
  },

  jets: () => [...nozzle([0, 0.25, -1.85], [0, -0.22, -2.38], 0.6), ...nozzle([0.95, 0.5, -1.85], [0.95, 0.24, -2.17], 0.25, true)],

  torso(p, c) {
    const d = c.dims;
    p.block("dark", [2.4, 0.9, 2.0], { at: [0, -1.0, -0.1], bevel: 0.15 });
    // exposed frame under a shoulder yoke, side ribs
    p.block("dark", [2.4, 1.3, 1.9], { at: [0, -0.25, -0.35], taper: [1.1, 1], bevel: 0.12 });
    const yoke = { at: [0, 0.85, -0.35] as V3, taper: [0.92, 0.85] as [number, number], bevel: 0.15 };
    p.block("body", [3.7, 1.1, 2.4], yoke);
    p.band("accent", [3.7, 1.1, 2.4], yoke, 0, 0.16, 0.04);
    for (const x of [0.75, 1.25]) p.block("body", [0.2, 1.3, 2.1], { at: [x, -0.25, -0.35], bevel: 0.04, mirror: true });
    // chest pod with the light gun socket
    p.block("body", [1.0, 0.85, 1.1], { at: [0, -0.2, 0.95], taper: [0.85, 0.8], bevel: 0.1 });
    p.rod("dark", 0.26, [0, -0.2, 1.3], [0, -0.2, 1.72], { sides: 8 });
    // raised head on a neck, crest comb
    p.rod("dark", 0.22, [0, 1.3, 0.25], [0, 1.55, 0.45], { sides: 6 });
    p.block("body", [0.9, 0.55, 0.9], { at: [0, 1.7, 0.5], taper: [0.8, 0.75], bevel: 0.08 });
    p.block("glass", [0.72, 0.12, 0.06], { at: [0, 1.73, 0.95], rot: [-0.15, 0, 0] });
    for (const z of [0.6, 0.35, 0.1]) fin(p, "accent", [[0, 1.9, z + 0.12], [0, 1.9, z - 0.12], [0, 2.15, z - 0.12]], 0.06);
    // turbo: one big central booster, two small ones
    p.block("dark", [2.4, 1.4, 0.4], { at: [0, 0.3, -1.7], taper: [0.9, 0.85], bevel: 0.08 });
    p.rod("dark", 0.55, [0, 0.25, -1.85], [0, -0.2, -2.35], { sides: 8, r2: 0.65 });
    p.rod("jet", 0.6, [0, -0.18, -2.33], [0, -0.22, -2.38], { sides: 8 });
    p.rod("dark", 0.22, [0.95, 0.5, -1.85], [0.95, 0.25, -2.15], { sides: 8, r2: 0.28, mirror: true });
    p.rod("jet", 0.25, [0.95, 0.26, -2.14], [0.95, 0.24, -2.17], { sides: 8, mirror: true });
    // shoulders: a thinner joint out to the slim arms
    p.rod("dark", 0.32, [1.8, 0.4, -0.1], [d.armX - 0.3, 0.4, -0.1], { sides: 8, mirror: true });
    pylons(p, c, 1.4, 0.24);
  },

  arm(p, c, m) {
    const [ay, az] = armCentre(c, m);
    // slim tube housing on a bracket over the hardpoint, ammo drum on the outside
    p.rod("body", 0.42, [0, ay - 0.1, az - 1.0], [0, ay - 0.1, az + 0.9], { sides: 8 });
    p.rod("accent", 0.45, [0, ay - 0.1, az + 0.2], [0, ay - 0.1, az + 0.45], { sides: 8 });
    p.block("dark", [0.3, 0.35, 0.7], { at: [0, ay - 0.5, az + 0.9], bevel: 0.04 });
    p.rod("dark", 0.38, [0.3, ay - 0.15, az - 0.4], [0.62, ay - 0.15, az - 0.4], { sides: 8 });
    p.rod("dark", 0.3, [-0.45, ay + 0.3, az - 1.1], [0.45, ay + 0.3, az - 1.1], { sides: 8 });
  },
};

// ---------------------------------------------------------------------------
// BULWARK: Goliath's family, more armour, no ability. Two stacked slabs (the upper overhangs),
// a low bunker head with a slit, armour mantles over the shoulders, hip skirts, an armoured
// radiator on the back, layered plates down the legs.
// ---------------------------------------------------------------------------
const bulwark: MechSpec = {
  leg: { knee: 1, thigh: -0.2, shin: 0.4, ratio: 0.9, ankle: 0.55 },

  hips(p, c) {
    const x = c.dims.legX;
    p.block("dark", [x * 2 - 0.4, 0.8, 1.3], { at: [0, 0, 0], bevel: 0.15 });
    p.block("body", [1.6, 0.9, 0.25], { at: [0, -0.45, 0.78], taper: [1.15, 1], bevel: 0.05 });
    p.block("body", [0.3, 1.2, 1.5], { at: [x + 0.65, -0.4, 0], rot: [0, 0, -0.12], taper: [1, 0.85], bevel: 0.05, mirror: true });
    p.block("accent", [0.32, 0.18, 1.52], { at: [x + 0.7, 0.05, 0], rot: [0, 0, -0.12], bevel: 0.03, mirror: true });
  },

  thigh(p, len) {
    p.rod("dark", 0.42, [-0.52, 0, 0], [0.52, 0, 0], { sides: 8 });
    p.block("body", [0.8, len, 0.9], { at: [0, -len / 2, 0], taper: [1.25, 1.2], bevel: 0.12 });
    p.block("body", [0.18, len * 0.75, 0.85], { at: [0.47, -len * 0.45, 0], taper: [1, 1.1], bevel: 0.04 });
  },

  shin(p, len) {
    p.rod("dark", 0.34, [-0.47, 0, 0], [0.47, 0, 0], { sides: 8 });
    p.block("body", [0.85, len, 0.85], { at: [0, -len / 2, 0], taper: [1.2, 1.25], bevel: 0.12 });
    // two layered front plates
    p.block("body", [0.95, len * 0.45, 0.25], { at: [0, -len * 0.3, 0.48], taper: [1.1, 1], bevel: 0.05 });
    p.block("accent", [0.9, len * 0.12, 0.27], { at: [0, -len * 0.08, 0.5], bevel: 0.04 });
    p.block("body", [0.85, len * 0.35, 0.22], { at: [0, -len * 0.7, 0.45], taper: [1.1, 1], bevel: 0.05 });
    p.rod("dark", 0.27, [-0.38, -len, 0], [0.38, -len, 0], { sides: 8 });
  },

  foot(p) {
    p.block("dark", [0.75, 0.45, 0.75], { at: [0, -0.2, 0], bevel: 0.08 });
    p.block("body", [1.4, 0.4, 2.0], { at: [0, -0.35, 0.15], taper: [0.9, 0.8], bevel: 0.1 });
    p.block("dark", [1.3, 0.3, 0.45], { at: [0, -0.4, 1.15], taper: [1, 0.4], shift: [0, -0.12], bevel: 0.04 });
  },

  torso(p, c) {
    const d = c.dims;
    p.block("dark", [2.6, 0.9, 2.2], { at: [0, -1.0, -0.1], bevel: 0.15 });
    // two stacked slabs, the upper one overhanging
    p.block("body", [3.5, 1.3, 2.8], { at: [0, -0.2, -0.3], taper: [1, 0.95], bevel: 0.15 });
    p.block("accent", [3.6, 0.16, 2.9], { at: [0, 0.38, -0.3], bevel: 0.04 });
    p.block("body", [4.1, 1.15, 3.2], { at: [0, 1.0, -0.25], taper: [0.92, 0.85], bevel: 0.15 });
    // mantlet round the chest gun socket
    p.block("dark", [1.0, 0.9, 0.35], { at: [0, -0.2, 1.2], bevel: 0.06 });
    p.rod("dark", 0.34, [0, -0.2, 1.3], [0, -0.2, 1.72], { sides: 8 });
    // low bunker head with a slit
    p.block("body", [1.6, 0.42, 0.9], { at: [0, 1.75, 0.6], taper: [0.85, 0.7], bevel: 0.07 });
    p.block("glass", [1.2, 0.08, 0.06], { at: [0, 1.73, 1.04] });
    p.block("dark", [1.5, 0.1, 0.2], { at: [0, 1.85, 1.0] });
    // armoured radiator on the back
    p.block("dark", [2.8, 1.6, 0.45], { at: [0, 0.45, -2.0], taper: [0.95, 0.9], bevel: 0.08 });
    for (const y of [0.05, 0.3, 0.55, 0.8]) p.block("metal", [2.2, 0.07, 0.08], { at: [0, y, -2.24] });
    // shoulders under armour mantles
    p.rod("dark", 0.47, [1.9, 0.3, 0], [d.armX - 0.4, 0.3, 0], { sides: 8, mirror: true });
    p.block("body", [2.0, 0.35, 2.4], { at: [d.armX - 0.1, 1.3, -0.1], rot: [0, 0, 0.2], bevel: 0.08, mirror: true });
    p.block("body", [0.28, 0.85, 2.3], { at: [d.armX + 0.85, 1.05, -0.1], taper: [1, 0.9], bevel: 0.05, mirror: true });
    p.block("accent", [0.3, 0.15, 2.32], { at: [d.armX + 0.85, 0.75, -0.1], bevel: 0.03, mirror: true });
    pylons(p, c, 1.55, 0.32);
  },

  arm(p, c, m) {
    const [ay, az] = armCentre(c, m);
    const armour = { at: [0, ay + 0.3, az] as V3, taper: [0.9, 0.9] as [number, number], bevel: 0.15 };
    p.block("body", [1.55, 1.45, 2.2], armour);
    // front collar plate and layered top plates
    p.block("body", [1.7, 1.5, 0.3], { at: [0, ay + 0.3, az + 1.15], bevel: 0.06 });
    p.block("accent", [1.6, 0.16, 2.0], { at: [0, ay + 0.6, az], bevel: 0.03 });
    p.block("dark", [1.0, 0.3, 1.2], { at: [0, ay + 1.15, az], bevel: 0.06 });
    p.block("dark", [0.8, 0.3, 1.4], { at: [0, ay - 0.5, az + 0.5], bevel: 0.06 });
    p.rod("dark", 0.3, [-0.45, ay + 0.2, az - 1.1], [0.45, ay + 0.2, az - 1.1], { sides: 8 });
  },
};

/** a Fortress stabiliser jack on the left (`s`: +1 front, -1 back): cylinder base, cylinder end, pad (folded) */
function fortressJack(c: ChassisDef, s: number): [V3, V3, V3] {
  const x = c.dims.legX;
  return [
    [x + 0.75, -0.3, s * 0.6],
    [x + 1.25, -1.5, s * 1.15],
    [x + 1.5, -2.45, s * 1.45],
  ];
}

// ---------------------------------------------------------------------------
// FORTRESS: heavy, Siege. Low wide hull with a vertical front plate, a turret ring and housing
// for the top gun, ammo bins with a feed chute behind, stabiliser jacks folded at the hips,
// short stubby legs on clawed anchor feet, arm housings with recoil cylinders.
// ---------------------------------------------------------------------------
const fortress: MechSpec = {
  leg: { knee: 1, thigh: -0.35, shin: 0.7, ratio: 0.85, ankle: 0.55 },

  hips(p, c) {
    const x = c.dims.legX;
    p.block("dark", [x * 2 - 0.4, 0.8, 1.4], { at: [0, 0, 0], bevel: 0.15 });
    // stabiliser jacks: housing and cylinder, front and back (the ram and pad deploy, see `deploy`)
    p.block("body", [0.45, 0.7, 1.7], { at: [x + 0.65, -0.15, 0], bevel: 0.06, mirror: true });
    for (const s of [1, -1]) {
      const [a, b] = fortressJack(c, s);
      p.rod("dark", 0.2, a, b, { sides: 6, mirror: true });
    }
  },

  // Siege: the rams slide out of the jack cylinders and plant their pads on the ground
  deploy(c) {
    return [1, -1].flatMap((s) =>
      [1, -1].map((side) => {
        const [, b, e] = fortressJack(c, s).map(([x, y, z]): V3 => [side * x, y, z]);
        const l = Math.hypot(e[0] - b[0], e[1] - b[1], e[2] - b[2]);
        const dir: V3 = [(e[0] - b[0]) / l, (e[1] - b[1]) / l, (e[2] - b[2]) / l];
        // the ram starts well inside the cylinder so it never leaves a gap while sliding out
        const r0: V3 = [b[0] - dir[0] * 1.2, b[1] - dir[1] * 1.2, b[2] - dir[2] * 1.2];
        return {
          dir,
          low: e[1] - 0.17,
          build: (p: Parts) => {
            p.rod("metal", 0.11, r0, e);
            p.block("dark", [0.6, 0.18, 0.6], { at: [e[0] + side * 0.05, e[1] - 0.08, e[2]], bevel: 0.04 });
          },
        };
      }),
    );
  },

  thigh(p, len) {
    p.rod("dark", 0.42, [-0.52, 0, 0], [0.52, 0, 0], { sides: 8 });
    p.block("body", [0.85, len, 0.9], { at: [0, -len / 2, 0], taper: [1.15, 1.15], bevel: 0.12 });
    p.rod("metal", 0.1, [0.5, -0.25, -0.15], [0.46, -len + 0.25, -0.15], { mirror: true });
  },

  shin(p, len) {
    p.rod("dark", 0.36, [-0.48, 0, 0], [0.48, 0, 0], { sides: 8 });
    p.block("body", [0.95, len, 0.9], { at: [0, -len / 2, 0], taper: [1.15, 1.3], bevel: 0.12 });
    p.block("accent", [1.0, 0.3, 0.95], { at: [0, -len * 0.35, 0], bevel: 0.05 });
    p.block("dark", [0.6, len * 0.4, 0.2], { at: [0, -len * 0.7, 0.48], bevel: 0.05 });
    p.rod("dark", 0.28, [-0.4, -len, 0], [0.4, -len, 0], { sides: 8 });
  },

  foot(p) {
    // wide pad with three clawed toes and a heel spike
    p.block("dark", [0.8, 0.45, 0.8], { at: [0, -0.2, 0], bevel: 0.08 });
    p.block("body", [1.5, 0.35, 1.4], { at: [0, -0.375, 0], taper: [0.85, 0.85], bevel: 0.08 });
    for (const a of [-0.5, 0, 0.5])
      p.block("dark", [0.35, 0.3, 0.8], { at: [Math.sin(a) * 0.75, -0.4, Math.cos(a) * 0.75 + 0.1], rot: [0, a, 0], taper: [0.6, 0.3], shift: [0, 0.15], bevel: 0.04 });
    p.block("dark", [0.4, 0.3, 0.6], { at: [0, -0.4, -0.85], taper: [0.6, 0.3], shift: [0, -0.12], bevel: 0.04 });
  },

  torso(p, c) {
    const d = c.dims;
    p.block("dark", [2.8, 0.9, 2.2], { at: [0, -1.0, -0.1], bevel: 0.15 });
    // low wide hull, vision slit, vertical front plate
    const hull: V3 = [4.2, 1.9, 3.0];
    const ho = { at: [0, 0.2, -0.3] as V3, taper: [0.9, 0.85] as [number, number], bevel: 0.2 };
    p.block("body", hull, ho);
    p.band("accent", hull, ho, 0.06, 0.18, 0.04);
    p.panel("glass", slopeQuad(hull, ho.at, 0.9, 0.85, 0, 0.72, 0.84, 0.55), 0.06);
    p.block("dark", [2.6, 0.12, 0.3], { at: [0, 0.97, 1.05] });
    p.block("body", [3.4, 1.1, 0.45], { at: [0, -0.35, 1.3], taper: [0.95, 0.75], bevel: 0.08 });
    for (const x of [0.5, 1.1]) p.block("dark", [0.25, 0.8, 0.06], { at: [x, -0.4, 1.53], mirror: true });
    // turret ring and housing for the top gun
    const ct = c.mounts.find((m) => m.comp === "torso" && m.offset[1] > 1);
    if (ct) {
      const [, y, z] = ct.offset;
      p.rod("dark", 0.85, [0, 1.0, z - 0.2], [0, 1.4, z - 0.2], { sides: 8 });
      p.rod("accent", 0.9, [0, 1.32, z - 0.2], [0, 1.42, z - 0.2], { sides: 8 });
      p.block("body", [1.5, y - 1.55, 1.8], { at: [0, (y + 1.35) / 2, z - 0.3], taper: [0.8, 0.85], bevel: 0.1 });
    }
    // ammo bins and the feed chute to the turret
    p.block("dark", [1.2, 1.3, 0.5], { at: [0.75, 0.25, -2.0], bevel: 0.06, mirror: true });
    p.block("accent", [1.22, 0.14, 0.52], { at: [0.75, 0.65, -2.0], mirror: true });
    p.rod("dark", 0.2, [0, 0.85, -2.0], [0, 1.25, -1.1], { sides: 4 });
    // shoulders: block housings on the joints
    p.rod("dark", 0.45, [1.9, 0.3, 0], [d.armX - 0.4, 0.3, 0], { sides: 8, mirror: true });
    p.block("body", [0.8, 1.2, 1.6], { at: [2.25, 0.35, -0.1], taper: [0.85, 0.85], bevel: 0.1, mirror: true });
  },

  arm(p, c, m) {
    const [ay, az] = armCentre(c, m);
    const box = { at: [0, ay + 0.3, az - 0.1] as V3, taper: [0.95, 0.9] as [number, number], bevel: 0.1 };
    p.block("body", [1.5, 1.3, 2.0], box);
    p.band("accent", [1.5, 1.3, 2.0], box, 0.7, 0.85, 0.04);
    // recoil cylinders along the top, counterweight behind
    p.rod("metal", 0.13, [0.4, ay + 1.05, az - 0.8], [0.4, ay + 1.05, az + 1.0], { sides: 8, mirror: true });
    p.rod("dark", 0.2, [0.4, ay + 1.05, az - 0.9], [0.4, ay + 1.05, az - 0.2], { sides: 8, mirror: true });
    p.block("dark", [1.2, 1.0, 0.5], { at: [0, ay + 0.2, az - 1.25], taper: 0.85, bevel: 0.08 });
    p.block("dark", [0.8, 0.3, 1.5], { at: [0, ay - 0.45, az + 0.45], bevel: 0.06 });
    p.rod("dark", 0.3, [-0.45, ay + 0.2, az - 1.1], [0.45, ay + 0.2, az - 1.1], { sides: 8 });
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
  // spider legs: the thigh rises from its socket to a knee a little above it, the long shin reaches down and out
  leg: { knee: 1, thigh: -2.15, shin: 1.87, ratio: 2.6, ankle: 0.22, dead: [-1.5, 2.6] },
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

export const MECH_MODELS: Record<string, MechSpec> = {
  wisp, kestrel, ferret, bastion, paladin, ibex, janus, beek, goliath, "goliath-l": goliathL, bulwark, fortress,
};
