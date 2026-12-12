import type RAPIER from "@dimforge/rapier3d-compat";
import type { ChassisDef } from "../content/mechs";
import { GROUPS_MECH, mechCapsule } from "./physics";
import { angleDiff, approachAngle, wrapAngle } from "./kinematics";

export interface MoveState {
  x: number;
  y: number;
  z: number;
  legYaw: number;
  /** where the torso (and its weapons) actually point; trails the camera yaw at torsoTurnRate */
  torsoYaw: number;
  vy: number;
  grounded: boolean;
  /** seconds until jump is available again */
  jumpCd: number;
}

export interface MoveInput {
  mx: number;
  mz: number;
  y: number; // camera yaw
  jump: boolean;
}

export interface Mover {
  kcc: RAPIER.KinematicCharacterController;
  collider: RAPIER.Collider;
  chassis: ChassisDef;
}

const GRAVITY = 30;

/**
 * Strafe-style movement: input is camera-relative, legs turn toward the
 * movement direction at the chassis leg turn rate. Speed is reduced while
 * the legs are not aligned with where you want to go. Moving roughly
 * opposite to the legs makes the mech walk backwards at reduced speed.
 *
 * Shared by host (authoritative) and client (prediction) – must stay deterministic.
 */
export function stepMove(m: Mover, st: MoveState, inp: MoveInput, legsBroken: boolean, dt: number): number {
  const c = m.chassis;
  st.torsoYaw = approachAngle(st.torsoYaw, wrapAngle(inp.y), c.torsoTurnRate * dt);
  let mx = Math.max(-1, Math.min(1, inp.mx));
  let mz = Math.max(-1, Math.min(1, inp.mz));
  const len = Math.min(1, Math.hypot(mx, mz));
  let vx = 0;
  let vz = 0;
  let speed = 0;
  if (len > 0.01) {
    const n = Math.hypot(mx, mz);
    mx /= n;
    mz /= n;
    // camera basis: forward (sin y, cos y), right (-cos y, sin y)
    const fy = inp.y;
    const wx = Math.sin(fy) * mz - Math.cos(fy) * mx;
    const wz = Math.cos(fy) * mz + Math.sin(fy) * mx;
    const moveYaw = Math.atan2(wx, wz);
    let target = moveYaw;
    let backward = false;
    if (Math.abs(angleDiff(moveYaw, st.legYaw)) > Math.PI * 0.62) {
      target = wrapAngle(moveYaw + Math.PI);
      backward = true;
    }
    st.legYaw = approachAngle(st.legYaw, target, c.legTurnRate * dt);
    const align = Math.cos(angleDiff(target, st.legYaw));
    const factor = (0.3 + 0.7 * Math.max(0, align)) * (backward ? 0.65 : 1) * (legsBroken ? 0.5 : 1);
    speed = c.speed * factor * len;
    vx = wx * speed;
    vz = wz * speed;
  }

  st.vy -= GRAVITY * dt;
  if (st.grounded && st.vy < -2) st.vy = -2;
  st.jumpCd = Math.max(0, st.jumpCd - dt);
  const ab = c.ability;
  if (ab?.id === "jump" && inp.jump && st.grounded && st.jumpCd <= 0 && !legsBroken) {
    st.vy = ab.velocity;
    st.grounded = false;
    st.jumpCd = ab.cooldown;
  }

  const cap = mechCapsule(c);
  m.collider.setTranslation({ x: st.x, y: st.y + cap.centerY, z: st.z });
  m.kcc.computeColliderMovement(m.collider, { x: vx * dt, y: st.vy * dt, z: vz * dt }, undefined, GROUPS_MECH);
  const mv = m.kcc.computedMovement();
  st.x += mv.x;
  st.y += mv.y;
  st.z += mv.z;
  st.grounded = m.kcc.computedGrounded();
  if (st.grounded && st.vy < 0) st.vy = 0;
  if (st.y < -30) {
    st.y = 10;
    st.vy = 0;
  }
  m.collider.setTranslation({ x: st.x, y: st.y + cap.centerY, z: st.z });
  return speed;
}
