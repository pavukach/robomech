import type RAPIER from "@dimforge/rapier3d-compat";
import { GAME } from "../content/data";
import type { ChassisDef } from "../content/mechs";
import { mechCapsule, Q_MOVE, terrainColliders } from "./physics";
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
  /** seconds until the ability (jump, dash, roll, swap) is available again */
  jumpCd: number;
  /** seconds of slow left (IC-S): speed is multiplied by GAME.slowMul */
  slow: number;
  /** ability mode: 1 = rolled up (roll) or second weapon set active (swap) */
  mode: number;
  /** ability key was down on the previous input, for the toggles that act on a press */
  abHeld: boolean;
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

const GRAVITY = GAME.gravity;

/**
 * Strafe-style movement: input is camera-relative, legs turn toward the
 * movement direction at the chassis leg turn rate. Speed is reduced while
 * the legs are not aligned with where you want to go. Moving roughly
 * opposite to the legs makes the mech walk backwards at reduced speed.
 *
 * Shared by host (authoritative) and client (prediction) – must stay deterministic.
 */
export function stepMove(m: Mover, st: MoveState, inp: MoveInput, legsBroken: boolean, dt: number, mods?: { speed: number; turn: number }): number {
  const c = m.chassis;
  const turnK = 1 + (mods?.turn ?? 0);
  // passive speed bonus, and the slow from IC-S hits
  const topSpeed = c.speed * (1 + (mods?.speed ?? 0)) * (st.slow > 0 ? GAME.slowMul : 1);
  st.slow = Math.max(0, st.slow - dt);
  st.torsoYaw = approachAngle(st.torsoYaw, wrapAngle(inp.y), c.torsoTurnRate * turnK * dt);
  let mx = Math.max(-1, Math.min(1, inp.mx));
  let mz = Math.max(-1, Math.min(1, inp.mz));
  const len = Math.min(1, Math.hypot(mx, mz));

  // abilities: roll and swap toggle on a press, dash fires on press, jump is handled below with gravity
  const ab = c.ability;
  st.jumpCd = Math.max(0, st.jumpCd - dt);
  const press = inp.jump && !st.abHeld;
  st.abHeld = inp.jump;
  if (press && st.jumpCd <= 0 && (ab?.id === "roll" || ab?.id === "swap")) {
    st.mode = st.mode ? 0 : 1;
    st.jumpCd = ab.cooldown;
  }
  const rolling = ab?.id === "roll" && st.mode === 1;

  let vx = 0;
  let vz = 0;
  let speed = 0;
  let wx = 0;
  let wz = 0;
  let moveYaw = 0;
  if (len > 0.01) {
    const n = Math.hypot(mx, mz);
    mx /= n;
    mz /= n;
    // camera basis: forward (sin y, cos y), right (-cos y, sin y)
    const fy = inp.y;
    wx = Math.sin(fy) * mz - Math.cos(fy) * mx;
    wz = Math.cos(fy) * mz + Math.sin(fy) * mx;
    moveYaw = Math.atan2(wx, wz);
  }
  if (ab?.id === "dash" && inp.jump && st.jumpCd <= 0 && !legsBroken) {
    st.jumpCd = ab.cooldown;
    st.legYaw = len > 0.01 ? moveYaw : wrapAngle(inp.y);
  }
  if (ab?.id === "dash" && st.jumpCd > ab.cooldown - (ab.duration ?? 0.3)) {
    // dashing: committed to the direction the legs were left pointing
    speed = topSpeed * (ab.speedMul ?? 3) * (legsBroken ? 0.5 : 1);
    vx = Math.sin(st.legYaw) * speed;
    vz = Math.cos(st.legYaw) * speed;
  } else if (len > 0.01) {
    let target = moveYaw;
    let backward = false;
    if (rolling) {
      // a ball has no front: it rolls whichever way it is pushed, at full speed, legs or no legs
      st.legYaw = moveYaw;
      speed = topSpeed * (ab!.speedMul ?? 2) * len;
    } else {
      if (Math.abs(angleDiff(moveYaw, st.legYaw)) > Math.PI * 0.62) {
        target = wrapAngle(moveYaw + Math.PI);
        backward = true;
      }
      st.legYaw = approachAngle(st.legYaw, target, c.legTurnRate * turnK * dt);
      const align = Math.cos(angleDiff(target, st.legYaw));
      const factor = (0.3 + 0.7 * Math.max(0, align)) * (backward ? 0.65 : 1) * (legsBroken ? 0.5 : 1);
      speed = topSpeed * factor * len;
    }
    vx = wx * speed;
    vz = wz * speed;
  }

  st.vy -= GRAVITY * dt;
  if (st.grounded && st.vy < -5) st.vy = -5;
  if (ab?.id === "jump" && inp.jump && st.grounded && st.jumpCd <= 0 && !legsBroken) {
    st.vy = ab.velocity ?? 40;
    st.grounded = false;
    st.jumpCd = ab.cooldown;
  }

  const cap = mechCapsule(c);
  m.collider.setTranslation({ x: st.x, y: st.y + cap.centerY, z: st.z });
  m.kcc.computeColliderMovement(m.collider, { x: vx * dt, y: st.vy * dt, z: vz * dt }, undefined, Q_MOVE);
  // Scramble up sheer crater faces when driving into them. Never climb a building or arena wall.
  if (speed > 0 && st.vy <= 0) {
    for (let i = 0; i < m.kcc.numComputedCollisions(); i++) {
      const hit = m.kcc.computedCollision(i);
      if (!hit?.collider || !terrainColliders.has(hit.collider)) continue;
      const n = hit.normal1;
      if (Math.abs(n.y) > 0.3 || vx * n.x + vz * n.z > -speed * 0.3) continue;
      m.kcc.computeColliderMovement(m.collider, { x: vx * dt, y: speed * dt, z: vz * dt }, undefined, Q_MOVE);
      st.vy = 0;
      break;
    }
  }
  const mv = m.kcc.computedMovement();
  st.x += mv.x;
  st.y += mv.y;
  st.z += mv.z;
  st.grounded = m.kcc.computedGrounded();
  if (st.grounded && st.vy < 0) st.vy = 0;
  if (st.y < -100) {
    st.y = 60;
    st.vy = 0;
  }
  m.collider.setTranslation({ x: st.x, y: st.y + cap.centerY, z: st.z });
  return speed;
}
