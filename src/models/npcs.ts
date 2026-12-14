/** NPC models: tanks and their parachutes, built from the NPC's hit box so they always match it. Spec: docs/models.md. */
import type { NpcDef } from "../content/npcs";
import { Parts, type V3 } from "./kit";

/** a tracked hull with a turret and a long gun, facing +Z; the origin is on the ground, centred */
export function tankModel(p: Parts, n: NpcDef): void {
  const [hx, hy, hz] = n.half;
  // tracks
  for (const s of [1, -1]) {
    p.block("dark", [hx * 0.42, hy * 0.95, hz * 2], { at: [s * hx * 0.79, hy * 0.48, 0], taper: [0.92, 0.9], bevel: hy * 0.18 });
    for (let i = -2; i <= 2; i++) p.rod("metal", hy * 0.2, [s * hx * 1.0, hy * 0.5, i * hz * 0.38], [s * hx * 1.04, hy * 0.5, i * hz * 0.38], { sides: 6 });
  }
  // hull: sloped front
  const hull = { at: [0, hy * 0.95, 0] as V3, taper: [0.85, 0.7] as [number, number], bevel: hy * 0.12 };
  p.block("body", [hx * 1.55, hy * 0.8, hz * 1.8], hull);
  p.band("accent", [hx * 1.55, hy * 0.8, hz * 1.8], hull, 0.05, 0.2, hx * 0.02);
  // turret and gun
  p.block("body", [hx * 1.05, hy * 0.55, hz * 0.85], { at: [0, hy * 1.6, -hz * 0.1], taper: [0.8, 0.85], bevel: hy * 0.1 });
  p.rod("metal", hx * 0.12, [0, hy * 1.62, hz * 0.2], [0, hy * 1.62, hz * 1.2], { sides: 6 });
  p.rod("dark", hx * 0.17, [0, hy * 1.62, hz * 1.1], [0, hy * 1.62, hz * 1.25], { sides: 6 });
  p.block("glass", [hx * 0.4, hy * 0.12, hx * 0.1], { at: [0, hy * 1.72, hz * 0.28] });
  p.rod("dark", hx * 0.03, [hx * 0.3, hy * 1.85, -hz * 0.35], [hx * 0.35, hy * 2.6, -hz * 0.4], { sides: 4 });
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
