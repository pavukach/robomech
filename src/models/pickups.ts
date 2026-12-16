/** Pickup models: a crate with a dark frame on every edge, so it reads as an object, not a coloured blob. Spec: docs/models.md#pickups. */
import { Parts, type V3 } from "./kit";

/** edge length of a pickup crate (m): the repair pack, a pilot's remnant */
export const PICKUP_SIZE = [2.4, 3.2] as const;

/** a cube of side `s` centred on the origin: the panels set back inside a dark frame bar along each of its 12 edges */
function crate(p: Parts, s: number): void {
  const f = s * 0.14;
  const h = s / 2 - f / 2;
  p.block("body", [s - f * 0.6, s - f * 0.6, s - f * 0.6]);
  for (const a of [-1, 1])
    for (const b of [-1, 1]) {
      p.block("dark", [s, f, f], { at: [0, a * h, b * h], bevel: f * 0.15 });
      p.block("dark", [f, s, f], { at: [a * h, 0, b * h], bevel: f * 0.15 });
      p.block("dark", [f, f, s], { at: [a * h, b * h, 0], bevel: f * 0.15 });
    }
}

/** a repair pack: a crate with a lit cross on each side and on top */
export function repairModel(p: Parts): void {
  const s = PICKUP_SIZE[0];
  crate(p, s);
  const out = s / 2 - s * 0.03;
  const l = s * 0.5;
  const w = s * 0.15;
  const t = s * 0.08;
  // +Z face, then the other three sides by turning it about Y, then the top
  for (let i = 0; i < 4; i++) {
    const rot: V3 = [0, (i * Math.PI) / 2, 0];
    const at = (x: number, z: number): V3 => [Math.sin(rot[1]) * z + Math.cos(rot[1]) * x, 0, Math.cos(rot[1]) * z - Math.sin(rot[1]) * x];
    p.block("glow", [l, w, t], { at: at(0, out), rot });
    p.block("glow", [w, l, t], { at: at(0, out), rot });
  }
  p.block("glow", [l, t, w], { at: [0, out, 0] });
  p.block("glow", [w, t, l], { at: [0, out, 0] });
}

/** a pilot's remnant: a bigger, darker crate with a lit band round its middle and a lit plate on top */
export function remnantModel(p: Parts): void {
  const s = PICKUP_SIZE[1];
  crate(p, s);
  const band = s - s * 0.14 * 0.6 + s * 0.04;
  p.block("glow", [band, s * 0.1, band]);
  p.block("glow", [s * 0.36, s * 0.05, s * 0.36], { at: [0, s / 2 - s * 0.04, 0] });
  p.block("accent", [s * 0.5, s * 0.04, s * 0.5], { at: [0, s / 2 - s * 0.07, 0] });
}
