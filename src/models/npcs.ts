/** NPC models: hulls and their parachutes, built from the NPC's hit box so they always match it. Spec: docs/models.md.
 *  An armed hull is three parts: hull, turret (about its ring) and gun (about its trunnion); the pivots, the turret box and
 *  the gun length are `npcRig` (src/content/npcs.ts). The hull fills its hit box (its top is at twice the half height). */
import { npcRig, type NpcDef } from "../content/npcs";
import { Parts, type V3 } from "./kit";

/** a hull of this NPC's model, facing +Z; the origin is on the ground (hover and fly hulls: under them), centred */
export function npcHull(p: Parts, n: NpcDef): void {
  switch (n.model) {
    case "scout":
      return scoutHull(p, n);
    case "siege":
      return siegeHull(p, n);
    case "sniper":
      return sniperHull(p, n);
    case "hover":
      return hoverHull(p, n);
    case "drone":
      return droneHull(p, n);
    case "bot":
      return botHull(p, n);
    case "bomber":
      return bomberHull(p, n);
    case "hauler":
      return haulerModel(p, n);
    default:
      return tankHull(p, n);
  }
}

/** the turret ring on the hull roof */
function ring(p: Parts, n: NpcDef, r = 0.45): void {
  const rig = npcRig(n);
  if (!rig) return;
  const [hx, hy] = n.half;
  p.rod("dark", hx * r, [rig.ring[0], rig.ring[1] - hy * 0.06, rig.ring[2]], [rig.ring[0], rig.ring[1] + hy * 0.02, rig.ring[2]], { sides: 8 });
}

/** a tracked hull with the turret ring on top */
function tankHull(p: Parts, n: NpcDef): void {
  const [hx, hy, hz] = n.half;
  for (const s of [1, -1]) {
    p.block("dark", [hx * 0.42, hy * 1.1, hz * 2], { at: [s * hx * 0.79, hy * 0.55, 0], taper: [0.92, 0.9], bevel: hy * 0.2 });
    for (let i = -2; i <= 2; i++) p.rod("metal", hy * 0.22, [s * hx * 1.0, hy * 0.55, i * hz * 0.38], [s * hx * 1.04, hy * 0.55, i * hz * 0.38], { sides: 6 });
  }
  p.block("dark", [hx * 1.2, hy * 0.5, hz * 1.7], { at: [0, hy * 0.8, 0] });
  // sloped front
  const hull = { at: [0, hy * 1.55, 0] as V3, taper: [0.85, 0.7] as [number, number], bevel: hy * 0.12 };
  p.block("body", [hx * 1.55, hy * 0.9, hz * 1.8], hull);
  p.band("accent", [hx * 1.55, hy * 0.9, hz * 1.8], hull, 0.05, 0.2, hx * 0.02);
  ring(p, n);
}

/** an armoured car: six wheels under fenders, a sloped wedge body with a vision slit */
function scoutHull(p: Parts, n: NpcDef): void {
  const [hx, hy, hz] = n.half;
  for (const s of [1, -1]) {
    for (const z of [-0.62, 0, 0.62]) {
      p.rod("dark", hy * 0.48, [s * hx * 0.68, hy * 0.48, z * hz], [s * hx * 1.0, hy * 0.48, z * hz], { sides: 8 });
      p.rod("metal", hy * 0.2, [s * hx * 1.0, hy * 0.48, z * hz], [s * hx * 1.03, hy * 0.48, z * hz], { sides: 6 });
    }
    p.block("dark", [hx * 0.36, hy * 0.12, hz * 1.9], { at: [s * hx * 0.84, hy * 1.02, 0], bevel: hy * 0.04 });
  }
  const r = hy * 0.8;
  const pts: V3[] = [];
  for (const x of [-1, 1]) {
    pts.push([x * hx * 0.68, r, -hz * 0.98], [x * hx * 0.68, r, hz], [x * hx * 0.68, hy * 1.25, hz * 0.98]);
    pts.push([x * hx * 0.6, hy * 2, hz * 0.4], [x * hx * 0.6, hy * 2, -hz * 0.75], [x * hx * 0.66, hy * 1.6, -hz]);
  }
  p.hull("body", pts);
  p.block("accent", [hx * 1.38, hy * 0.08, hz * 0.4], { at: [0, hy * 1.65, hz * 0.52], taper: [0.95, 0.6] });
  p.block("glass", [hx * 0.8, hy * 0.1, hx * 0.1], { at: [0, hy * 1.55, hz * 0.78], rot: [-0.6, 0, 0] });
  ring(p, n, 0.38);
}

/**
 * a heavy siege tank: two track units a side under armour skirts, a stepped hull with a dozer blade in front and two
 * exhaust stacks on the engine deck behind the turret
 */
function siegeHull(p: Parts, n: NpcDef): void {
  const [hx, hy, hz] = n.half;
  for (const s of [1, -1]) {
    for (const x of [0.58, 0.86]) p.block("dark", [hx * 0.26, hy * 0.9, hz * 2], { at: [s * hx * x, hy * 0.45, 0], taper: [0.95, 0.9], bevel: hy * 0.15 });
    for (let i = 0; i < 4; i++) {
      const z = (i - 1.5) * hz * 0.48;
      p.block("body", [hx * 0.06, hy * 0.6, hz * 0.44], { at: [s * hx * 0.99, hy * 0.75, z], bevel: hy * 0.03 });
    }
  }
  p.block("dark", [hx * 1.3, hy * 0.5, hz * 1.85], { at: [0, hy * 0.95, 0] });
  const hull = { at: [0, hy * 1.5, -hz * 0.05] as V3, taper: [0.9, 0.85] as [number, number], bevel: hy * 0.08 };
  p.block("body", [hx * 1.9, hy * 0.6, hz * 1.75], hull);
  p.band("accent", [hx * 1.9, hy * 0.6, hz * 1.75], hull, 0.1, 0.3, hx * 0.01);
  p.block("body", [hx * 1.4, hy * 0.2, hz * 1.4], { at: [0, hy * 1.9, -hz * 0.1], taper: [0.92, 0.9], bevel: hy * 0.05 });
  // dozer blade
  p.block("dark", [hx * 1.8, hy * 0.7, hz * 0.08], { at: [0, hy * 0.55, hz * 1.0], rot: [0.35, 0, 0], bevel: hy * 0.04 });
  for (const s of [1, -1]) p.rod("metal", hx * 0.04, [s * hx * 0.5, hy * 0.8, hz * 0.8], [s * hx * 0.5, hy * 0.6, hz * 0.98], { sides: 4 });
  // exhaust stacks
  for (const s of [1, -1]) {
    p.rod("dark", hx * 0.07, [s * hx * 0.55, hy * 1.8, -hz * 0.8], [s * hx * 0.55, hy * 2.6, -hz * 0.8], { sides: 6 });
    p.rod("metal", hx * 0.08, [s * hx * 0.55, hy * 2.6, -hz * 0.8], [s * hx * 0.55, hy * 2.7, -hz * 0.8], { sides: 6 });
  }
  ring(p, n, 0.5);
}

/**
 * a tank destroyer: a long low wedge on fully skirted tracks, the turret set back, and a stabilizer leg at each rear
 * corner, set down to fire
 */
function sniperHull(p: Parts, n: NpcDef): void {
  const [hx, hy, hz] = n.half;
  for (const s of [1, -1]) {
    p.block("dark", [hx * 0.4, hy * 0.9, hz * 1.9], { at: [s * hx * 0.78, hy * 0.45, 0], taper: [0.92, 0.9], bevel: hy * 0.18 });
    p.panel("body", [[s * hx, hy * 0.35, -hz * 0.95], [s * hx, hy * 0.35, hz * 0.9], [s * hx * 0.92, hy * 1.2, hz * 0.95], [s * hx * 0.92, hy * 1.2, -hz * 0.95]], hx * 0.05);
  }
  const pts: V3[] = [];
  for (const x of [-1, 1]) {
    pts.push([x * hx * 0.92, hy * 0.9, hz], [x * hx * 0.92, hy * 0.9, -hz], [x * hx * 0.92, hy * 1.3, hz * 0.98]);
    pts.push([x * hx * 0.72, hy * 2, -hz * 0.05], [x * hx * 0.72, hy * 2, -hz * 0.95], [x * hx * 0.8, hy * 1.75, -hz]);
  }
  p.hull("body", pts);
  p.block("accent", [hx * 1.5, hy * 0.06, hz * 0.3], { at: [0, hy * 1.6, hz * 0.45], rot: [0.3, 0, 0] });
  for (const s of [1, -1]) {
    p.rod("dark", hx * 0.06, [s * hx * 0.75, hy * 1.4, -hz * 0.85], [s * hx * 1.25, hy * 0.05, -hz * 1.25], { sides: 4 });
    p.rod("metal", hx * 0.04, [s * hx * 0.95, hy * 0.9, -hz * 1.0], [s * hx * 1.15, hy * 0.35, -hz * 1.17], { sides: 4 });
    p.block("metal", [hx * 0.22, hy * 0.1, hx * 0.22], { at: [s * hx * 1.25, hy * 0.05, -hz * 1.25] });
  }
  ring(p, n, 0.4);
}

/** a hover hull: a flat skirt with a thruster glowing at each corner, the body riding on a core */
function hoverHull(p: Parts, n: NpcDef): void {
  const [hx, hy, hz] = n.half;
  p.block("dark", [hx * 2, hy * 0.5, hz * 2], { at: [0, hy * 0.3, 0], taper: [0.9, 0.9], bevel: hy * 0.12 });
  p.block("dark", [hx * 1.3, hy * 0.7, hz * 1.5], { at: [0, hy * 0.85, 0] });
  const hull = { at: [0, hy * 1.575, 0] as V3, taper: [0.85, 0.75] as [number, number], bevel: hy * 0.12 };
  p.block("body", [hx * 1.6, hy * 0.85, hz * 1.8], hull);
  p.band("accent", [hx * 1.6, hy * 0.85, hz * 1.8], hull, 0.05, 0.2, hx * 0.02);
  for (const sx of [1, -1])
    for (const sz of [1, -1]) {
      const c: V3 = [sx * hx * 0.78, 0, sz * hz * 0.72];
      p.rod("dark", hx * 0.3, [c[0], hy * 0.08, c[2]], [c[0], hy * 0.55, c[2]], { sides: 8 });
      p.rod("glow", hx * 0.22, [c[0], 0, c[2]], [c[0], hy * 0.1, c[2]], { sides: 8 });
    }
  ring(p, n, 0.4);
}

/** a quadcopter: a small body, four arms with a rotor disc each, a sensor eye; its chin turret hangs under it */
function droneHull(p: Parts, n: NpcDef): void {
  const [hx, hy, hz] = n.half;
  p.block("body", [hx * 1.1, hy * 0.8, hz * 1.1], { at: [0, hy * 1.2, 0], taper: [0.8, 0.8], bevel: hy * 0.12 });
  p.block("glow", [hx * 0.5, hy * 0.2, hx * 0.1], { at: [0, hy * 1.2, hz * 0.58] });
  p.block("dark", [hx * 0.5, hy * 0.25, hz * 0.5], { at: [0, hy * 1.7, -hz * 0.1], bevel: hy * 0.05 });
  for (const sx of [1, -1])
    for (const sz of [1, -1]) {
      p.rod("dark", hx * 0.07, [sx * hx * 0.35, hy * 1.25, sz * hz * 0.35], [sx * hx * 0.85, hy * 1.45, sz * hz * 0.85], { sides: 4 });
      p.block("dark", [hx * 0.3, hy * 0.3, hz * 0.3], { at: [sx * hx * 0.85, hy * 1.45, sz * hz * 0.85], bevel: hy * 0.05 });
      p.rod("glass", hx * 0.42, [sx * hx * 0.85, hy * 1.66, sz * hz * 0.85], [sx * hx * 0.85, hy * 1.7, sz * hz * 0.85], { sides: 10 });
    }
  // skids
  for (const s of [1, -1]) p.rod("dark", hx * 0.05, [s * hx * 0.3, hy * 0.85, -hz * 0.4], [s * hx * 0.3, hy * 0.85, hz * 0.4], { sides: 4 });
}

/** a small walker: a low body on four bent legs, a sensor strip on the front */
function botHull(p: Parts, n: NpcDef): void {
  const [hx, hy, hz] = n.half;
  p.block("body", [hx * 1.4, hy * 0.75, hz * 1.5], { at: [0, hy * 1.375, 0], taper: [0.8, 0.8], bevel: hy * 0.1 });
  p.block("glow", [hx * 0.6, hy * 0.14, hx * 0.1], { at: [0, hy * 1.45, hz * 0.76] });
  ring(p, n, 0.3);
}

/** where a walker's leg (sx, sz = ±1) is hinged on the hull: it swings about X there */
export function botHip(n: NpcDef, sx: number, sz: number): V3 {
  const [hx, hy, hz] = n.half;
  return [sx * hx * 0.6, hy * 1.2, sz * hz * 0.55];
}

/** one leg of a walker, origin at its hip (`botHip`): thigh to a knee, shin to the foot on the ground */
export function botLeg(p: Parts, n: NpcDef, sx: number, sz: number): void {
  const [hx, hy, hz] = n.half;
  const h = botHip(n, sx, sz);
  const rel = (x: number, y: number, z: number): V3 => [x - h[0], y - h[1], z - h[2]];
  const knee = rel(sx * hx * 1.15, hy * 0.7, sz * hz * 0.8);
  p.rod("dark", hx * 0.12, [0, 0, 0], knee, { sides: 4 });
  p.rod("metal", hx * 0.1, knee, rel(sx * hx * 1.05, 0, sz * hz * 0.95), { sides: 4, r2: hx * 0.06 });
}

/** a suicide vehicle: a low wedge on two short tracks, a red-banded charge on its back, spikes in front */
function bomberHull(p: Parts, n: NpcDef): void {
  const [hx, hy, hz] = n.half;
  for (const s of [1, -1]) p.block("dark", [hx * 0.45, hy * 0.9, hz * 1.9], { at: [s * hx * 0.78, hy * 0.45, 0], taper: [0.92, 0.9], bevel: hy * 0.18 });
  p.block("body", [hx * 1.5, hy * 0.9, hz * 1.8], { at: [0, hy * 1.0, 0], taper: [0.85, 0.8], bevel: hy * 0.1 });
  for (const s of [1, -1]) {
    p.rod("body", hx * 0.28, [s * hx * 0.42, hy * 1.5, -hz * 0.7], [s * hx * 0.42, hy * 1.5, hz * 0.5], { sides: 8 });
    p.rod("accent", hx * 0.3, [s * hx * 0.42, hy * 1.5, -hz * 0.2], [s * hx * 0.42, hy * 1.5, 0], { sides: 8 });
    p.rod("glow", hx * 0.2, [s * hx * 0.42, hy * 1.5, hz * 0.5], [s * hx * 0.42, hy * 1.5, hz * 0.56], { sides: 8 });
    p.rod("metal", hx * 0.06, [s * hx * 0.55, hy * 0.9, hz * 0.9], [s * hx * 0.55, hy * 0.9, hz * 1.25], { sides: 4 });
  }
  p.rod("metal", hx * 0.1, [0, hy * 1.0, hz * 0.9], [0, hy * 1.0, hz * 1.3], { sides: 6, r2: 0 });
}

/**
 * the turret, facing +Z, origin at its ring (`npcRig().ring`): it yaws about the vertical axis there. A hull with a
 * turret on its roof gets two cheeks that hold the gun's trunnion above the roof, so the breech clears it at full elevation.
 */
export function npcTurret(p: Parts, n: NpcDef): void {
  const rig = npcRig(n);
  if (!rig) return;
  const [hx, hy, hz] = n.half;
  const { at, half } = rig.turret;
  const chin = n.model === "drone";
  p.block("body", [half[0] * 2, half[1] * 2, half[2] * 2], { at, taper: chin ? [0.7, 0.7] : [0.8, 0.85], bevel: Math.min(half[0], half[1], half[2]) * 0.25 });
  if (chin) return;
  p.block("glass", [hx * 0.4, hy * 0.12, hx * 0.1], { at: [hx * 0.18, at[1] + half[1] * 0.7, at[2] + half[2] * 0.85] });
  p.rod("dark", hx * 0.03, [hx * 0.25, at[1] + half[1], at[2] - half[2] * 0.6], [hx * 0.3, at[1] + half[1] + hy * 0.9, at[2] - half[2] * 0.7], { sides: 4 });
  // the cheeks and the axle between them, from just under the roof up past the trunnion
  const roof = at[1] + half[1];
  const top = rig.trunnion[1] + rig.gunHalf * 1.1;
  const bot = roof - hy * 0.04;
  const x = rig.gunHalf * 2.2;
  for (const s of [1, -1]) p.block("dark", [rig.gunHalf * 0.8, top - bot, hz * 0.22], { at: [s * x, (top + bot) / 2, rig.trunnion[2]], bevel: rig.gunHalf * 0.15 });
  p.rod("metal", rig.gunHalf * 0.3, [-x, rig.trunnion[1], rig.trunnion[2]], [x, rig.trunnion[1], rig.trunnion[2]], { sides: 6 });
  if (n.model === "siege") {
    // a rear bustle and spaced armour on the turret cheeks
    p.block("body", [half[0] * 1.5, half[1] * 1.6, half[2] * 0.7], { at: [0, at[1] + half[1] * 0.1, at[2] - half[2] * 1.25], taper: [0.9, 0.8], bevel: half[1] * 0.2 });
    for (const s of [1, -1]) p.block("dark", [hx * 0.05, half[1] * 1.6, half[2] * 1.4], { at: [s * half[0] * 1.08, at[1], at[2] + half[2] * 0.1], bevel: hx * 0.01 });
  }
  if (n.model === "scout") p.block("dark", [half[0] * 1.2, half[1] * 0.5, half[2] * 0.5], { at: [0, at[1] + half[1] * 0.1, at[2] - half[2] * 1.1], bevel: half[1] * 0.1 });
}

/**
 * the gun along +Z, origin at its trunnion (`npcRig().trunnion`, turret-local): it pitches about X there; the muzzle is
 * at `npcRig().gun`. A short breech behind the pivot and a mantlet block between the cheeks, then the barrel.
 */
export function npcGun(p: Parts, n: NpcDef): void {
  const rig = npcRig(n);
  if (!rig) return;
  const g = rig.gunHalf;
  const len = rig.gun;
  p.block("dark", [g * 2.6, g * 2.2, len * 0.1], { at: [0, 0, 0], bevel: g * 0.2 });
  p.block("dark", [g * 3, g * 2.6, len * 0.08], { at: [0, 0, len * 0.12], bevel: g * 0.2 });
  p.rod("metal", g * 0.62, [0, 0, len * 0.1], [0, 0, len - g * 0.8], { sides: 6 });
  // a long gun gets a fume extractor
  if (n.model === "sniper") p.rod("body", g * 0.9, [0, 0, len * 0.3], [0, 0, len * 0.55], { sides: 6 });
  if (n.model === "siege") {
    // a slotted muzzle brake
    for (const z of [len - g * 2.6, len - g * 0.9]) p.block("dark", [g * 2.4, g * 1.6, g * 1.0], { at: [0, 0, z], bevel: g * 0.15 });
    return;
  }
  p.rod("dark", g * 0.9, [0, 0, len - g * 2], [0, 0, len], { sides: 6 });
}

/** an unarmed transport: tracked chassis, cab in front, cargo box behind. A repair carrier gets a cross on the box and a beacon */
export function haulerModel(p: Parts, n: NpcDef): void {
  const [hx, hy, hz] = n.half;
  for (const s of [1, -1]) {
    p.block("dark", [hx * 0.4, hy * 0.8, hz * 2], { at: [s * hx * 0.8, hy * 0.4, 0], taper: [0.92, 0.9], bevel: hy * 0.16 });
    for (let i = -2; i <= 2; i++) p.rod("metal", hy * 0.17, [s * hx * 1.0, hy * 0.42, i * hz * 0.38], [s * hx * 1.04, hy * 0.42, i * hz * 0.38], { sides: 6 });
  }
  p.block("body", [hx * 1.5, hy * 0.5, hz * 1.9], { at: [0, hy * 0.95, 0], bevel: hy * 0.1 });
  // cab
  p.block("body", [hx * 1.4, hy * 0.8, hz * 0.55], { at: [0, hy * 1.35, hz * 0.62], taper: [0.9, 0.7], bevel: hy * 0.1 });
  p.block("glass", [hx * 1.0, hy * 0.28, hx * 0.1], { at: [0, hy * 1.5, hz * 0.93] });
  // cargo box
  p.block("body", [hx * 1.6, hy * 1.2, hz * 1.1], { at: [0, hy * 1.4, -hz * 0.5], bevel: hy * 0.1 });
  p.band("accent", [hx * 1.6, hy * 1.2, hz * 1.1], { at: [0, hy * 1.4, -hz * 0.5] as V3, bevel: hy * 0.1 }, 0.1, 0.25, hx * 0.02);
  if (n.drop === "heal") {
    for (const s of [1, -1]) {
      p.block("accent", [hx * 0.08, hy * 0.8, hz * 0.16], { at: [s * hx * 0.82, hy * 1.45, -hz * 0.5] });
      p.block("accent", [hx * 0.08, hy * 0.24, hz * 0.5], { at: [s * hx * 0.82, hy * 1.45, -hz * 0.5] });
    }
    p.rod("accent", hx * 0.1, [0, hy * 2.0, -hz * 0.5], [0, hy * 2.4, -hz * 0.5], { sides: 6 });
    // a repair crane on the box: a post, a boom reaching back, a hanging hook
    p.rod("dark", hx * 0.1, [-hx * 0.5, hy * 2.0, -hz * 0.15], [-hx * 0.5, hy * 2.5, -hz * 0.15], { sides: 6 });
    p.rod("metal", hx * 0.07, [-hx * 0.5, hy * 2.45, -hz * 0.15], [-hx * 0.5, hy * 2.75, -hz * 1.0], { sides: 4 });
    p.rod("dark", hx * 0.015, [-hx * 0.5, hy * 2.75, -hz * 1.0], [-hx * 0.5, hy * 2.2, -hz * 1.0], { sides: 3 });
    p.block("accent", [hx * 0.12, hy * 0.12, hx * 0.12], { at: [-hx * 0.5, hy * 2.15, -hz * 1.0] });
  }
}

/** a parachute: a canopy dome above lines that meet at the hull */
export function chuteModel(p: Parts, n: NpcDef): void {
  const [hx, hy, hz] = n.half;
  const r = Math.max(hx, hz) * 1.7;
  const top = hy * 2 + 18;
  const pts: V3[] = [[0, top + r * 0.45, 0]];
  for (const [k, y] of [[1, 0], [0.7, 0.3]] as const)
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      pts.push([Math.cos(a) * r * k, top + r * y * 0.5, Math.sin(a) * r * k]);
    }
  p.hull("accent", pts);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    p.rod("dark", hx * 0.02, [Math.cos(a) * r * 0.95, top, Math.sin(a) * r * 0.95], [Math.cos(a) * hx * 0.6, hy * 2, Math.sin(a) * hx * 0.6], { sides: 3 });
  }
}
