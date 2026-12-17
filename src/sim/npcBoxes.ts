import { npcRig, type NpcDef } from "../content/npcs";
import { dirFrom, type HitBox } from "./kinematics";

type V3 = [number, number, number];
/** a rotation, row-major 3×3 (local → world) */
export type M3 = number[];

/**
 * Where an NPC is: the hull's base point (bottom centre, on the ground), hull heading, hull tilt (`tp` nose down,
 * `tr` left side up, as the model's body rotation), and the gun's direction in the world: turret heading (yaw) and
 * elevation (up positive). The turret and gun are a two-axis mount on the tilted hull, so the gun's local yaw and
 * pitch follow from the world direction (`npcGimbal`).
 */
export interface NpcPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  tp: number;
  tr: number;
  aim: number;
  pitch: number;
}

const mul = (a: M3, b: M3): M3 => {
  const o = new Array(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return o;
};
const rotY = (a: number): M3 => [Math.cos(a), 0, Math.sin(a), 0, 1, 0, -Math.sin(a), 0, Math.cos(a)];
const rotX = (a: number): M3 => [1, 0, 0, 0, Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a)];
const rotZ = (a: number): M3 => [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1];
export const apply = (m: M3, v: readonly number[]): V3 => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
];
const applyT = (m: M3, v: readonly number[]): V3 => [
  m[0] * v[0] + m[3] * v[1] + m[6] * v[2],
  m[1] * v[0] + m[4] * v[1] + m[7] * v[2],
  m[2] * v[0] + m[5] * v[1] + m[8] * v[2],
];

/** the hull's rotation: heading, then the tilt (three.js: root yaw, body Euler XYZ with x = tp, z = tr) */
export function hullRot(p: Pick<NpcPose, "yaw" | "tp" | "tr">): M3 {
  return mul(rotY(p.yaw), mul(rotX(p.tp), rotZ(p.tr)));
}

/** the gun's mount angles on the hull for a world direction (yaw, elevation): turret yaw and gun pitch, hull-local */
export function npcGimbal(p: Pick<NpcPose, "yaw" | "tp" | "tr">, aim: number, pitch: number, r = hullRot(p)): { yaw: number; pitch: number } {
  const l = applyT(r, dirFrom(aim, pitch));
  return { yaw: Math.atan2(l[0], l[2]), pitch: Math.asin(Math.max(-1, Math.min(1, l[1]))) };
}

/** the world direction (yaw, elevation) of the gun at hull-local turret yaw `ly` and gun pitch `lp` */
export function npcWorldAim(p: Pick<NpcPose, "yaw" | "tp" | "tr">, ly: number, lp: number, r = hullRot(p)): { aim: number; pitch: number } {
  const d = apply(r, dirFrom(ly, lp));
  return { aim: Math.atan2(d[0], d[2]), pitch: Math.asin(Math.max(-1, Math.min(1, d[1]))) };
}

/** the turret's and the gun's rotations and the trunnion (gun pivot) in the world */
function mount(def: NpcDef, p: NpcPose) {
  const rig = npcRig(def)!;
  const r = hullRot(p);
  const g = npcGimbal(p, p.aim, p.pitch, r);
  const rt = mul(r, rotY(g.yaw));
  const rg = mul(rt, rotX(-g.pitch));
  const ring = apply(r, rig.ring);
  const tr = apply(rt, rig.trunnion);
  const piv: V3 = [p.x + ring[0] + tr[0], p.y + ring[1] + tr[1], p.z + ring[2] + tr[2]];
  return { rig, r, rt, rg, ring, piv };
}

/**
 * The hit boxes of an NPC, the same on the host (hit tests) and the clients (aim rays): the hull box (tilted with the
 * hull), and for an armed hull the turret box (on the ring) and the barrel box (along the gun). They all wear the one
 * NPC. Shared by `Raid` and `NpcRender`, so what is drawn is what is hit.
 */
export function npcBoxes(def: NpcDef, p: NpcPose, out: HitBox[] = []): HitBox[] {
  out.length = 0;
  const [, hy] = def.half;
  const r = hullRot(p);
  const c = apply(r, [0, hy, 0]);
  out.push({ comp: "torso", cx: p.x + c[0], cy: p.y + c[1], cz: p.z + c[2], yaw: p.yaw, rot: r, h: def.half });
  if (!def.def || !npcRig(def)) return out;
  const m = mount(def, p);
  const tc = apply(m.rt, m.rig.turret.at);
  out.push({ comp: "torso", cx: p.x + m.ring[0] + tc[0], cy: p.y + m.ring[1] + tc[1], cz: p.z + m.ring[2] + tc[2], yaw: p.aim, rot: m.rt, h: m.rig.turret.half });
  const d = dirFrom(p.aim, p.pitch);
  const half = m.rig.gun / 2;
  out.push({ comp: "torso", cx: m.piv[0] + d[0] * half, cy: m.piv[1] + d[1] * half, cz: m.piv[2] + d[2] * half, yaw: p.aim, rot: m.rg, h: [m.rig.gunHalf, m.rig.gunHalf, half] });
  return out;
}

/** the gun's pitch pivot in the world, and its muzzle (where shots start, along the barrel) */
export function npcMuzzle(def: NpcDef, p: NpcPose): { piv: V3; muzzle: V3; dir: V3 } {
  const m = mount(def, p);
  const d = dirFrom(p.aim, p.pitch);
  const l = m.rig.gun;
  return { piv: m.piv, muzzle: [m.piv[0] + d[0] * l, m.piv[1] + d[1] * l, m.piv[2] + d[2] * l], dir: d };
}

/** a rotation matrix as a quaternion (for the clients' colliders) */
export function matQuat(m: M3): { x: number; y: number; z: number; w: number } {
  const [a, b, c, d, e, f, g, h, i] = m;
  const tr = a + e + i;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    return { w: s / 4, x: (h - f) / s, y: (c - g) / s, z: (d - b) / s };
  }
  if (a > e && a > i) {
    const s = Math.sqrt(1 + a - e - i) * 2;
    return { w: (h - f) / s, x: s / 4, y: (b + d) / s, z: (c + g) / s };
  }
  if (e > i) {
    const s = Math.sqrt(1 + e - a - i) * 2;
    return { w: (c - g) / s, x: (b + d) / s, y: s / 4, z: (f + h) / s };
  }
  const s = Math.sqrt(1 + i - a - e) * 2;
  return { w: (d - b) / s, x: (c + g) / s, y: (f + h) / s, z: s / 4 };
}
