import { BARREL, type ChassisDef, type Component, type V3 } from "../content/mechs";
import type { MountClass } from "../content/weapons";

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;

export interface Pose {
  x: number;
  y: number;
  z: number;
  legYaw: number;
  torsoYaw: number;
  pitch: number;
  /** ability mode (MoveState.mode): rolled up / active weapon set */
  mode?: number;
}

export function wrapAngle(a: number): number {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

export function angleDiff(target: number, from: number): number {
  return wrapAngle(target - from);
}

export function approachAngle(from: number, to: number, maxStep: number): number {
  const d = angleDiff(to, from);
  if (Math.abs(d) <= maxStep) return wrapAngle(to);
  return wrapAngle(from + Math.sign(d) * maxStep);
}

export function lerpAngle(a: number, b: number, t: number): number {
  return wrapAngle(a + angleDiff(b, a) * t);
}

/** forward direction: yaw 0 = +Z, positive yaw turns toward +X (left) */
export function dirFrom(yaw: number, pitch: number): V3 {
  const cp = Math.cos(pitch);
  return [Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp];
}

/** rotate a local offset (+X left, +Z forward) by yaw into world space */
export function yawRotate(o: V3, yaw: number): V3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [o[0] * c + o[2] * s, o[1], -o[0] * s + o[2] * c];
}

export function mountMuzzle(c: ChassisDef, mountIdx: number, pose: Pose): V3 {
  const m = c.mounts[mountIdx];
  const o = yawRotate(m.offset, pose.torsoYaw);
  const d = dirFrom(pose.torsoYaw, pose.pitch);
  const len = BARREL[m.cls as MountClass];
  return [
    pose.x + o[0] + d[0] * len,
    pose.y + c.dims.torsoY + o[1] + d[1] * len,
    pose.z + o[2] + d[2] * len,
  ];
}

// ---------------------------------------------------------------------------
// Hitboxes: yaw-oriented boxes per component, used by the host for hit tests.
// ---------------------------------------------------------------------------

export interface HitBox {
  comp: Component;
  cx: number;
  cy: number;
  cz: number;
  yaw: number;
  h: V3;
}

/** a shield plate's hit box beside an arm: `out` metres outboard of the arm centre, half extents `half` */
export type Cover = { out: number; half: V3 };

export function hitBoxes(c: ChassisDef, p: Pose, out: HitBox[] = [], cover?: { larm?: Cover; rarm?: Cover }): HitBox[] {
  const d = c.dims;
  out.length = 0;
  if (c.ability?.id === "roll" && p.mode) {
    // rolled into a ball on the ground: legs retracted, the body is all there is
    out.push({ comp: "torso", cx: p.x, cy: p.y + d.torso[1], cz: p.z, yaw: p.torsoYaw, h: d.torso });
    return out;
  }
  out.push({ comp: "legs", cx: p.x, cy: p.y + d.legBox[1], cz: p.z, yaw: p.legYaw, h: d.legBox });
  out.push({ comp: "torso", cx: p.x, cy: p.y + d.torsoY, cz: p.z, yaw: p.torsoYaw, h: d.torso });
  const l = yawRotate([d.armX, 0, 0], p.torsoYaw);
  out.push({ comp: "larm", cx: p.x + l[0], cy: p.y + d.torsoY + d.armY, cz: p.z + l[2], yaw: p.torsoYaw, h: d.arm });
  out.push({ comp: "rarm", cx: p.x - l[0], cy: p.y + d.torsoY + d.armY, cz: p.z - l[2], yaw: p.torsoYaw, h: d.arm });
  // shields stand outboard of the arm: shots from the side hit them first, and count as hits on that arm
  for (const [comp, side] of [["larm", 1], ["rarm", -1]] as const) {
    const cv = cover?.[comp];
    if (!cv) continue;
    const o = yawRotate([side * (d.armX + cv.out), 0, 0], p.torsoYaw);
    out.push({ comp, cx: p.x + o[0], cy: p.y + d.torsoY + d.armY, cz: p.z + o[2], yaw: p.torsoYaw, h: cv.half });
  }
  return out;
}

/** ray vs yaw-rotated box; returns distance or -1 */
export function rayBox(o: V3, dir: V3, b: HitBox, maxT: number): number {
  // transform into box space (inverse yaw)
  const c = Math.cos(-b.yaw);
  const s = Math.sin(-b.yaw);
  const px = o[0] - b.cx;
  const py = o[1] - b.cy;
  const pz = o[2] - b.cz;
  const lo = [px * c + pz * s, py, -px * s + pz * c];
  const ld = [dir[0] * c + dir[2] * s, dir[1], -dir[0] * s + dir[2] * c];
  let tmin = 0;
  let tmax = maxT;
  for (let i = 0; i < 3; i++) {
    const h = b.h[i];
    if (Math.abs(ld[i]) < 1e-8) {
      if (lo[i] < -h || lo[i] > h) return -1;
    } else {
      let t1 = (-h - lo[i]) / ld[i];
      let t2 = (h - lo[i]) / ld[i];
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return -1;
    }
  }
  return tmin;
}

/** distance from point to box surface (0 if inside) */
export function pointBoxDist(p: V3, b: HitBox): number {
  const c = Math.cos(-b.yaw);
  const s = Math.sin(-b.yaw);
  const px = p[0] - b.cx;
  const py = p[1] - b.cy;
  const pz = p[2] - b.cz;
  const l = [px * c + pz * s, py, -px * s + pz * c];
  let d2 = 0;
  for (let i = 0; i < 3; i++) {
    const e = Math.max(0, Math.abs(l[i]) - b.h[i]);
    d2 += e * e;
  }
  return Math.sqrt(d2);
}

export function lerpPose(a: Pose, b: Pose, t: number): Pose {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
    legYaw: lerpAngle(a.legYaw, b.legYaw, t),
    torsoYaw: lerpAngle(a.torsoYaw, b.torsoYaw, t),
    pitch: a.pitch + (b.pitch - a.pitch) * t,
    mode: (t < 0.5 ? a : b).mode,
  };
}

export function normalize(v: V3): V3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** deterministic spread: rotate dir by random cone using r1,r2 in [0,1) */
export function applySpread(dir: V3, spreadDeg: number, r1: number, r2: number): V3 {
  if (spreadDeg <= 0) return dir;
  const ang = ((spreadDeg * Math.PI) / 180) * Math.sqrt(r1);
  const phi = r2 * Math.PI * 2;
  // build orthonormal basis
  const up: V3 = Math.abs(dir[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
  let u: V3 = [
    up[1] * dir[2] - up[2] * dir[1],
    up[2] * dir[0] - up[0] * dir[2],
    up[0] * dir[1] - up[1] * dir[0],
  ];
  u = normalize(u);
  const v: V3 = [
    dir[1] * u[2] - dir[2] * u[1],
    dir[2] * u[0] - dir[0] * u[2],
    dir[0] * u[1] - dir[1] * u[0],
  ];
  const sa = Math.sin(ang);
  const ca = Math.cos(ang);
  const cp = Math.cos(phi);
  const sp = Math.sin(phi);
  return normalize([
    dir[0] * ca + (u[0] * cp + v[0] * sp) * sa,
    dir[1] * ca + (u[1] * cp + v[1] * sp) * sa,
    dir[2] * ca + (u[2] * cp + v[2] * sp) * sa,
  ]);
}
