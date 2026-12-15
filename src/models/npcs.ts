/** NPC models: tanks and their parachutes, built from the NPC's hit box so they always match it. Spec: docs/models.md.
 *  A tank is three parts: hull, turret (about its ring) and gun (about its trunnion); the pivots are `npcRig` (src/content/npcs.ts). */
import { npcRig, type NpcDef } from "../content/npcs";
import { Parts, type V3 } from "./kit";

/** a tracked hull with the turret ring on top, facing +Z; the origin is on the ground, centred */
export function tankHull(p: Parts, n: NpcDef): void {
  const [hx, hy, hz] = n.half;
  const ring = npcRig(n).ring;
  // tracks
  for (const s of [1, -1]) {
    p.block("dark", [hx * 0.42, hy * 0.95, hz * 2], { at: [s * hx * 0.79, hy * 0.48, 0], taper: [0.92, 0.9], bevel: hy * 0.18 });
    for (let i = -2; i <= 2; i++) p.rod("metal", hy * 0.2, [s * hx * 1.0, hy * 0.5, i * hz * 0.38], [s * hx * 1.04, hy * 0.5, i * hz * 0.38], { sides: 6 });
  }
  // hull: sloped front
  const hull = { at: [0, hy * 0.95, 0] as V3, taper: [0.85, 0.7] as [number, number], bevel: hy * 0.12 };
  p.block("body", [hx * 1.55, hy * 0.8, hz * 1.8], hull);
  p.band("accent", [hx * 1.55, hy * 0.8, hz * 1.8], hull, 0.05, 0.2, hx * 0.02);
  // turret ring
  p.rod("dark", hx * 0.45, [ring[0], ring[1] - hy * 0.06, ring[2]], [ring[0], ring[1] + hy * 0.02, ring[2]], { sides: 8 });
}

/** the turret, facing +Z, origin at its ring (`npcRig().ring`): it yaws about the vertical axis there */
export function tankTurret(p: Parts, n: NpcDef): void {
  const [hx, hy, hz] = n.half;
  p.block("body", [hx * 1.05, hy * 0.55, hz * 0.85], { at: [0, hy * 0.25, 0], taper: [0.8, 0.85], bevel: hy * 0.1 });
  p.block("glass", [hx * 0.4, hy * 0.12, hx * 0.1], { at: [hx * 0.25, hy * 0.42, hz * 0.36] });
  p.rod("dark", hx * 0.03, [hx * 0.3, hy * 0.5, -hz * 0.25], [hx * 0.35, hy * 1.25, -hz * 0.3], { sides: 4 });
}

/** the gun along +Z, origin at its trunnion (`npcRig().trunnion`, turret-local): it pitches about X there; the muzzle is at `npcRig().gun` */
export function tankGun(p: Parts, n: NpcDef): void {
  const [hx, hy, hz] = n.half;
  const len = npcRig(n).gun;
  p.block("dark", [hx * 0.42, hy * 0.3, hz * 0.14], { at: [0, 0, hz * 0.12], bevel: hy * 0.05 });
  p.rod("metal", hx * 0.12, [0, 0, 0], [0, 0, len - hz * 0.05], { sides: 6 });
  p.rod("dark", hx * 0.17, [0, 0, len - hz * 0.15], [0, 0, len], { sides: 6 });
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
  p.block("body", [hx * 1.4, hy * 0.9, hz * 0.55], { at: [0, hy * 1.5, hz * 0.62], taper: [0.9, 0.7], bevel: hy * 0.1 });
  p.block("glass", [hx * 1.0, hy * 0.28, hx * 0.1], { at: [0, hy * 1.7, hz * 0.93] });
  // cargo box
  p.block("body", [hx * 1.6, hy * 1.2, hz * 1.1], { at: [0, hy * 1.75, -hz * 0.5], bevel: hy * 0.1 });
  p.band("accent", [hx * 1.6, hy * 1.2, hz * 1.1], { at: [0, hy * 1.75, -hz * 0.5] as V3, bevel: hy * 0.1 }, 0.1, 0.25, hx * 0.02);
  if (n.drop === "heal") {
    for (const s of [1, -1]) {
      p.block("accent", [hx * 0.08, hy * 0.8, hz * 0.16], { at: [s * hx * 0.82, hy * 1.8, -hz * 0.5] });
      p.block("accent", [hx * 0.08, hy * 0.24, hz * 0.5], { at: [s * hx * 0.82, hy * 1.8, -hz * 0.5] });
    }
    p.rod("accent", hx * 0.1, [0, hy * 2.35, -hz * 0.5], [0, hy * 2.8, -hz * 0.5], { sides: 6 });
  }
}

/** a parachute: a canopy dome above lines that meet at the hull */
export function chuteModel(p: Parts, n: NpcDef): void {
  const [hx, hy, hz] = n.half;
  const r = Math.max(hx, hz) * 1.7;
  const top = hy * 9;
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
