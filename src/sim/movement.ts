import type RAPIER from "@dimforge/rapier3d-compat";
import { GAME } from "../content/data";
import { HP_PARTS, MODE_ABILITIES, type ChassisDef, type HpPart } from "../content/mechs";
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
  /** seconds until the ability is available again (turbo: the switch under way) */
  jumpCd: number;
  /** seconds of slow left (IC-S): speed is multiplied by GAME.slowMul */
  slow: number;
  /** self-repair: seconds since the key was pressed (0 = off). Charging up to GAME.repair.charge, then it repairs on its own until
   *  everything is full (at most charge + time). Another press, a hit taken or a shot fired sets it to 0 (the host and the prediction both). */
  rep: number;
  /** ability mode: 1 = rolled up (roll), second weapon set (swap), shield forward, sieged, turbo on */
  mode: number;
  /** ability key was down on the previous input, for the toggles that act on a press */
  abHeld: boolean;
  /** rolled ball: the velocity it carries (it speeds up and slows down over `ability.inertia`) */
  rx: number;
  rz: number;
}

export interface MoveInput {
  mx: number;
  mz: number;
  y: number; // camera yaw
  jump: boolean;
  /** the repair key was pressed this tick: starts a self-repair, or cancels one under way */
  repair: boolean;
  /** something is damaged (`needsRepair`): without it a repair neither charges nor goes on */
  damaged: boolean;
}

export interface Mover {
  kcc: RAPIER.KinematicCharacterController;
  collider: RAPIER.Collider;
  chassis: ChassisDef;
}

const GRAVITY = GAME.gravity;

/** a part with durability: a weapon's state fits */
interface Durable {
  hp: number;
  def: { hp: number };
}

/** whether anything (torso, legs, any weapon) is below its max HP, so a repair has something to do */
export function needsRepair(c: ChassisDef, hp: Record<HpPart, number>, weapons: (Durable | null)[]): boolean {
  return HP_PARTS.some((k) => hp[k] < c.hp[k]) || weapons.some((w) => !!w && w.hp < w.def.hp);
}

/** how repaired everything is, 0..1: every part's share of its max, averaged (the weapons count as much as the torso) */
export function healthShare(c: ChassisDef, hp: Record<HpPart, number>, weapons: (Durable | null)[]): number {
  const shares = [...HP_PARTS.map((k) => hp[k] / c.hp[k]), ...weapons.flatMap((w) => (w ? [w.hp / w.def.hp] : []))];
  return shares.reduce((s, v) => s + v, 0) / shares.length;
}

/**
 * self-repair progress (docs/combat.md#repair): a press starts the charge (another cancels), then it repairs on its own until everything is full.
 * Nothing damaged: no charge, and a repair under way ends.
 */
export function stepRepair(st: MoveState, toggle: boolean, damaged: boolean, dt: number): void {
  const { charge, time } = GAME.repair;
  if (!damaged || (toggle && st.rep > 0)) st.rep = 0;
  else if (toggle || st.rep > 0) st.rep += dt;
  if (st.rep >= charge + time) st.rep = 0;
}

/** in the repair phase (after the charge): the host restores HP this tick */
export const repairing = (st: MoveState): boolean => st.rep >= GAME.repair.charge;

/** seconds a jump's jets show flames after takeoff (cosmetic) */
const JUMP_JET = 0.45;

/**
 * The ability is visibly at work (docs/models.md#ability-animation): turbo switching on or off, a dash under way, a jump's
 * takeoff. Display only; others learn it from a snapshot flag.
 */
export function abilityBurst(c: ChassisDef, st: MoveState): boolean {
  const ab = c.ability;
  if (!ab || st.jumpCd <= 0) return false;
  if (ab.id === "turbo") return true;
  if (ab.id === "dash") return st.jumpCd > ab.cooldown - (ab.duration ?? 0.3);
  if (ab.id === "jump") return st.jumpCd > ab.cooldown - JUMP_JET;
  return false;
}

/** a contact this close to vertical (|normal.y| at most this, about 70° and steeper) is a wall the ball can't climb */
const WALL_NY = 0.35;

/** input (normalised) pointing further back than this walks backwards; above it is a strafe, stick wobble included */
const BACKWARD_MZ = -0.38;

/**
 * Strafe-style movement: input is camera-relative, legs turn toward the
 * movement direction at the chassis leg turn rate. Speed is reduced while
 * the legs are not aligned with where you want to go. Only pressing back
 * walks backwards (legs facing the view), at reduced speed.
 *
 * Shared by host (authoritative) and client (prediction) – must stay deterministic.
 */
export function stepMove(m: Mover, st: MoveState, inp: MoveInput, legsBroken: boolean, dt: number, mods?: { speed: number; turn: number }): number {
  const c = m.chassis;
  const turnK = 1 + (mods?.turn ?? 0);
  // passive speed bonus, the slow from IC-S hits, and self-repair
  let topSpeed = c.speed * (1 + (mods?.speed ?? 0)) * (st.slow > 0 ? GAME.slowMul : 1) * (st.rep > 0 ? GAME.repair.speedMul : 1);
  st.slow = Math.max(0, st.slow - dt);
  stepRepair(st, inp.repair, inp.damaged, dt);
  st.torsoYaw = approachAngle(st.torsoYaw, wrapAngle(inp.y), c.torsoTurnRate * turnK * dt);
  let mx = Math.max(-1, Math.min(1, inp.mx));
  let mz = Math.max(-1, Math.min(1, inp.mz));
  const len = Math.min(1, Math.hypot(mx, mz));

  // abilities: roll and swap toggle on a press, dash fires on press, jump is handled below with gravity
  const ab = c.ability;
  const cd = st.jumpCd;
  st.jumpCd = Math.max(0, cd - dt);
  // turbo: standing still while the cooldown runs; the mode flips when it ends
  if (ab?.id === "turbo" && cd > 0 && st.jumpCd <= 0) st.mode = st.mode ? 0 : 1;
  const press = inp.jump && !st.abHeld;
  st.abHeld = inp.jump;
  if (press && st.jumpCd <= 0 && ab && MODE_ABILITIES.includes(ab.id)) {
    if (ab.id !== "turbo") st.mode = st.mode ? 0 : 1;
    st.jumpCd = ab.cooldown;
  }
  const rolling = ab?.id === "roll" && st.mode === 1;
  // guard (slower), siege (rooted), turbo (faster; rooted while switching)
  if (ab?.id === "turbo" && st.jumpCd > 0) topSpeed = 0;
  else if (st.mode && (ab?.id === "shield" || ab?.id === "siege" || ab?.id === "turbo")) topSpeed *= ab.speedMul ?? 1;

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
  if (rolling) {
    // the keys pick the direction to roll in; the ball's heading swings round to it at `turnRate`, and it rolls
    // along its heading, getting up to speed (and slowing when let go) over `inertia`. Legs or no legs.
    if (len > 0.01) st.legYaw = approachAngle(st.legYaw, moveYaw, (ab!.turnRate ?? 2.5) * turnK * dt);
    const top = topSpeed * (ab!.speedMul ?? 2);
    const a = (top / Math.max(0.05, ab!.inertia ?? 0.3)) * dt;
    const dx = (len > 0.01 ? Math.sin(st.legYaw) * top * len : 0) - st.rx;
    const dz = (len > 0.01 ? Math.cos(st.legYaw) * top * len : 0) - st.rz;
    const dl = Math.hypot(dx, dz);
    const k = dl > a ? a / dl : 1;
    st.rx += dx * k;
    st.rz += dz * k;
    vx = st.rx;
    vz = st.rz;
    speed = Math.hypot(vx, vz);
  } else if (ab?.id === "dash" && st.jumpCd > ab.cooldown - (ab.duration ?? 0.3)) {
    // dashing: committed to the direction the legs were left pointing
    speed = topSpeed * (ab.speedMul ?? 3) * (legsBroken ? 0.5 : 1);
    vx = Math.sin(st.legYaw) * speed;
    vz = Math.cos(st.legYaw) * speed;
  } else if (len > 0.01) {
    // by the keys, not by where the legs happen to point: forward after looking behind turns the legs round
    const backward = mz < BACKWARD_MZ;
    const target = backward ? wrapAngle(moveYaw + Math.PI) : moveYaw;
    st.legYaw = approachAngle(st.legYaw, target, c.legTurnRate * turnK * dt);
    const align = Math.cos(angleDiff(target, st.legYaw));
    const factor = (0.3 + 0.7 * Math.max(0, align)) * (backward ? 0.65 : 1) * (legsBroken ? 0.5 : 1);
    speed = topSpeed * factor * len;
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
  // Scramble up sheer pit walls when driving into them. Never climb a building or arena wall.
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
  if (rolling) {
    // A wall takes the speed going into it. Slopes and seams don't: the ball keeps its speed while the controller
    // climbs or slides over them (taking the speed it actually moved stalled it on any hill).
    for (let i = 0; i < m.kcc.numComputedCollisions(); i++) {
      const n = m.kcc.computedCollision(i)?.normal1;
      if (!n || Math.abs(n.y) > WALL_NY) continue;
      const nl = Math.hypot(n.x, n.z);
      const into = (st.rx * n.x + st.rz * n.z) / nl;
      if (into * into < 1e-6) continue;
      st.rx -= (n.x / nl) * into;
      st.rz -= (n.z / nl) * into;
    }
  } else {
    st.rx = 0;
    st.rz = 0;
  }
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
