/** Lock-on and missile guidance, shared by the host, the predicting client and the effects. Design: docs/weapons.md#lock-on. */
import { GAME } from "../content/data";
import type { LockDef, WeaponDef } from "../content/weapons";
import type { ChassisDef, V3 } from "../content/mechs";
import { dirFrom, normalize } from "./kinematics";

/** a target key: a pilot's id, or -1 - the NPC's id. This is "no target". */
export const NO_LOCK = -1e9;

/** a pilot's lock: who, how many seconds it has built up (more with a lock-speed tag), how far the target is */
export interface LockState {
  key: number;
  t: number;
  dist: number;
}

export const newLock = (): LockState => ({ key: NO_LOCK, t: 0, dist: 0 });

/**
 * The camera ray the pilot looks along, rebuilt from the chassis and the input's yaw and pitch: its origin and direction.
 * Terrain never enters into it (the real camera is pulled in by walls, and the aim point lands on them; a lock must not
 * care), so what is under the crosshair is what gets locked, wall or no wall. Matches the camera in GameScene.
 */
export function lockRay(c: ChassisDef, pos: V3, yaw: number, pitch: number): { origin: V3; dir: V3 } {
  const dir = dirFrom(yaw, pitch);
  const d = c.dims;
  const dist = d.height * 1.5 + 10;
  const side = d.torso[0] + d.arm[0] * 2 + 1.5;
  const pivotY = pos[1] + d.torsoY + d.torso[1] + 5.5;
  return { origin: [pos[0] - Math.cos(yaw) * side - dir[0] * dist, pivotY - dir[1] * dist, pos[2] + Math.sin(yaw) * side - dir[2] * dist], dir };
}

/** whether a weapon may fire at this lock: held for the lock time (`lock.time` in data/game.json), target in range and outside the deadzone */
export function canFire(def: WeaponDef, lock: LockState | null): boolean {
  const l = def.lock;
  if (!l) return true;
  return !!lock && lock.key !== NO_LOCK && lock.t >= GAME.lock.time && lock.dist <= def.range && lock.dist >= (l.min ?? 0);
}

/** where a missile leaves the rail: the torso's heading, tilted up by the weapon's launch angle */
export function launchDir(fwd: V3, l: LockDef): V3 {
  const a = (l.angle * Math.PI) / 180;
  const h = normalize([fwd[0], 0, fwd[2]]);
  return [h[0] * Math.cos(a), Math.sin(a), h[2] * Math.cos(a)];
}

export interface Missile {
  /** height at which it stops climbing and dives onto the target */
  climbTo: number;
  diving: boolean;
}

/** a missile launched from `origin` at a target `dist` away: it climbs at most half way there */
export function newMissile(origin: V3, dist: number, l: LockDef): Missile {
  return { climbTo: origin[1] + Math.min(l.climb, dist * 0.5), diving: false };
}

/** the longest path a missile flies */
export const flightLimit = (def: WeaponDef): number => def.range * GAME.lock.flight;

/**
 * One step of the guidance: the velocity turns (at most `turn` rad/s) towards a climb heading, then towards the target.
 * `vel` keeps its length. Pure maths on its arguments, so the host and the drawn missile fly the same way.
 */
export function steer(m: Missile, pos: V3, vel: V3, target: V3, l: LockDef, dt: number): void {
  const speed = Math.hypot(vel[0], vel[1], vel[2]);
  if (speed < 1e-6) return;
  if (!m.diving && pos[1] >= m.climbTo) m.diving = true;
  let want: V3;
  if (m.diving) want = normalize([target[0] - pos[0], target[1] - pos[1], target[2] - pos[2]]);
  else {
    // keep climbing at the launch angle, heading for the target's side
    const a = (l.angle * Math.PI) / 180;
    const h = normalize([target[0] - pos[0], 0, target[2] - pos[2]]);
    want = [h[0] * Math.cos(a), Math.sin(a), h[2] * Math.cos(a)];
  }
  const cur: V3 = [vel[0] / speed, vel[1] / speed, vel[2] / speed];
  const dot = Math.max(-1, Math.min(1, cur[0] * want[0] + cur[1] * want[1] + cur[2] * want[2]));
  const ang = Math.acos(dot);
  // in the dive, the nearer the target the harder it may turn (up to 8×), so a missile never circles a target closer than its turn radius
  let turn = l.turn;
  if (m.diving) {
    const dist = Math.hypot(target[0] - pos[0], target[1] - pos[1], target[2] - pos[2]);
    turn *= Math.min(8, Math.max(1, (3 * speed) / (l.turn * Math.max(dist, 1))));
  }
  const step = turn * dt;
  const k = ang <= step || ang < 1e-6 ? 1 : step / ang;
  const n = normalize([cur[0] + (want[0] - cur[0]) * k, cur[1] + (want[1] - cur[1]) * k, cur[2] + (want[2] - cur[2]) * k]);
  vel[0] = n[0] * speed;
  vel[1] = n[1] * speed;
  vel[2] = n[2] * speed;
}
