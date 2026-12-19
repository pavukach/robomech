import type { Loadout } from "../content/loadout";
import { mountActive, type ChassisDef, type V3 } from "../content/mechs";
import { fires } from "../content/weapons";
import { mods } from "./passives";
import { canFire, launchDir, type LockState } from "./lock";
import { GAME } from "../content/data";
import type { WeaponDef } from "../content/weapons";
import { hashRand } from "../core/rng";
import { F_RELOAD, type InputCmd } from "../net/protocol";
import { angleDiff, applySpread, dirFrom, mountMuzzle, normalize, type Pose } from "./kinematics";
import type { WeaponState } from "./weaponState";

export interface Shot {
  mount: number;
  pellet: number; // unique within (seq, mount)
  def: WeaponDef;
  origin: V3;
  dir: V3;
  /** lock-on missile: the locked target's key (sim/lock.ts) and the distance to it at launch */
  target?: number;
  dist?: number;
}

export function projId(pid: number, seq: number, mount: number, pellet: number): string {
  return `${pid}.${seq}.${mount}.${pellet}`;
}

// Weapons converge on the aim point (so shots land on the crosshair despite arm offsets), but only
// while the torso is lined up with the camera; as it lags behind they fade to firing straight ahead.
const CONVERGE_FULL = (GAME.converge.fullDeg * Math.PI) / 180; // torso within this of the camera yaw: full convergence
const CONVERGE_NONE = (GAME.converge.noneDeg * Math.PI) / 180; // beyond this: none

/**
 * Direction a weapon fires: its torso-forward `fwd`, pulled toward the aim point `to`
 * (vector from the weapon to the aim point) unless the aim point is too close or behind it.
 * `yawErr` = |camera yaw - torso yaw|. Shared by the sim and the HUD so the crosshair never lies.
 */
export function weaponAim(fwd: V3, to: V3, yawErr: number): V3 {
  const dist = Math.hypot(to[0], to[1], to[2]);
  if (dist <= GAME.converge.minDist) return fwd;
  const nd = normalize(to);
  if (nd[0] * fwd[0] + nd[1] * fwd[1] + nd[2] * fwd[2] <= 0.5) return fwd;
  const w = Math.max(0, Math.min(1, (CONVERGE_NONE - yawErr) / (CONVERGE_NONE - CONVERGE_FULL)));
  if (w >= 1) return nd;
  return normalize([fwd[0] + (nd[0] - fwd[0]) * w, fwd[1] + (nd[1] - fwd[1]) * w, fwd[2] + (nd[2] - fwd[2]) * w]);
}

/**
 * Step all weapons for one input and produce the resulting shots.
 * Deterministic: the predicting client and the host produce identical shots.
 * `mode` is the ability mode (MoveState.mode): which weapons are out.
 */
export function stepWeapons(
  c: ChassisDef,
  loadout: Loadout,
  weapons: (WeaponState | null)[],
  pose: Pose,
  cmd: InputCmd,
  pid: number,
  dt: number,
  out: Shot[] | null,
  mode = 0,
  /** self-repair under way: reloads at GAME.repair.reloadMul */
  repair = false,
  /** the pilot's lock-on: missile launchers fire only while it holds (sim/lock.ts). The host decides it; the client uses the host's last word */
  lock: LockState | null = null,
): boolean {
  let fired = false;
  const reload = (cmd.f & F_RELOAD) !== 0;
  const yawErr = Math.abs(angleDiff(cmd.y, pose.torsoYaw));
  const reloadSpeed = (1 + mods(c, weapons, mode).reload) * (mode ? c.ability?.reloadMul ?? 1 : 1) * (repair ? GAME.repair.reloadMul : 1);
  for (let i = 0; i < weapons.length; i++) {
    const w = weapons[i];
    if (!w) continue;
    if (!mountActive(c, i, mode)) {
      // stowed (swap): inert, and it comes back unloaded
      if (c.ability?.id === "swap") w.armed = false;
      // retracted (roll): can't fire, but keeps reloading (slower)
      else w.step(dt, false, reload, w.hp <= 0, reloadSpeed);
      continue;
    }
    if (!w.armed) {
      w.armed = true;
      w.unload();
    }
    const groups = loadout.groups[i] ?? 1;
    // a missile launcher fires only while the lock holds: held long enough, target in range and outside its deadzone
    const trigger = fires(w.def) && (cmd.f & groups) !== 0 && canFire(w.def, lock);
    const n = w.step(dt, trigger, reload, w.hp <= 0, reloadSpeed);
    if (n) fired = true;
    if (!n || !out) continue;
    const origin = mountMuzzle(c, i, pose);
    const fwd = dirFrom(pose.torsoYaw, pose.pitch);
    if (w.def.lock && lock) {
      // missiles leave tilted up and find the target on their own
      for (let s = 0; s < n; s++) out.push({ mount: i, pellet: s * 16, def: w.def, origin, dir: launchDir(fwd, w.def.lock), target: lock.key, dist: lock.dist });
      continue;
    }
    const to: V3 = [cmd.a[0] - origin[0], cmd.a[1] - origin[1], cmd.a[2] - origin[2]];
    const base = weaponAim(fwd, to, yawErr);
    for (let s = 0; s < n; s++) {
      for (let p = 0; p < w.def.pellets; p++) {
        const pellet = s * 16 + p;
        const r1 = hashRand(pid, cmd.s, i, pellet, 1);
        const r2 = hashRand(pid, cmd.s, i, pellet, 2);
        out.push({ mount: i, pellet, def: w.def, origin, dir: applySpread(base, w.def.spread, r1, r2) });
      }
    }
  }
  return fired;
}
