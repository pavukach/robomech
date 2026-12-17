/** Design: docs/weapons.md. Numbers: data/weapons.json. */
import { GAME, hex } from "./data";
import weaponsJson from "../../data/weapons.json";

export type MountClass = "light" | "medium" | "heavy";

/**
 * full    – clip empties (or R pressed) -> timed reload refills the whole clip.
 * partial – clip slowly refills while not firing; emptying it completely
 *           overheats the weapon and forces a full reload (reloadTime),
 *           unless `overheat` is false (then it just keeps recharging).
 */
export type ReloadKind = "full" | "partial";

export type WeaponModel =
  | "smg" | "laser" | "laserMx" | "laserHx" | "laserHy" | "leech" | "seer" | "seerM" | "revolver" | "pod" | "salvo"
  | "plasma" | "cannon" | "twin" | "longCannon" | "gatling" | "gatlingH" | "shield" | "dome" | "cryo" | "cryoL" | "lock"
  | "plate" | "servo" | "fcs" | "loader" | "regen" | "ml1" | "ml2" | "ml3" | "ml1b" | "ml4" | "ml1j";

/**
 * hitscan / projectile: shoot. shield: no fire, a plate that covers an arm's side and soaks hits with its durability.
 * barrier: no fire, a passive bubble: incoming damage drains its ammo first. passive: no fire, a flat bonus while it is online.
 */
export type WeaponKind = "hitscan" | "projectile" | "shield" | "barrier" | "passive";

/** bonuses of an online passive weapon, as fractions (0.06 = 6 %). Summed over all of a mech's passives. */
export interface Passive {
  armour?: number; // damage taken
  damage?: number; // damage dealt
  speed?: number; // movement speed
  turn?: number; // leg and torso turn rates
  reload?: number; // reload and recharge speed
  regen?: number; // share of a part's max HP per second, to the most damaged part (paused after a hit)
}

/**
 * Lock-on missile (docs/weapons.md#lock-on). The weapon fires only while the pilot's lock has been held the lock time
 * (`lock.time` in data/game.json, the same for every launcher) on a target between `min` (the deadzone) and the weapon's
 * `range`; inside the deadzone its missiles deal no damage either. The missile climbs `climb` m (at most half way to the
 * target) at `angle` degrees, then dives onto the target, turning at most `turn` rad/s.
 */
export interface LockDef {
  min?: number;
  climb: number;
  angle: number;
  turn: number;
}

export interface WeaponDef {
  id: string;
  name: string;
  cls: MountClass;
  kind: WeaponKind;
  /** hardpoint feature this weapon needs (see MountDef.features); without it the weapon does not fit */
  fit?: string;
  /** shield: a box outboard of the arm that hits land on first. `out` = distance from the arm centre, `half` = half extents */
  cover?: { out: number; half: [number, number, number] };
  /** a hit slows the target for this many seconds (refreshed by every hit) */
  slow?: number;
  /** a hit marks the target: this mech's damage to it is multiplied for `time` seconds */
  mark?: { time: number; mul: number };
  passive?: Passive;
  /** a lock-on missile launcher: fires only when locked and in range */
  lock?: LockDef;
  /** a hit tags the target for `time` seconds: this pilot's lock on it builds `mul` times faster */
  lockBoost?: { time: number; mul: number };
  /** this share of the damage it deals comes back as repair to the shooter's most damaged part */
  leech?: number;
  damage: number; // per pellet / projectile, at full strength
  pellets: number; // projectiles or rays per shot
  spread: number; // degrees (cone half-angle)
  fireRate: number; // shots per second (single-shot weapons: just keep it above 1 / reloadTime)
  clip: number;
  reload: ReloadKind;
  /** full: reload duration. partial: forced overheat reload duration. */
  reloadTime: number;
  refillRate?: number; // partial: rounds per second
  refillDelay?: number; // partial: seconds after last shot before refill starts
  /** partial only: emptying the clip forces the full reloadTime (default true) */
  overheat?: boolean;
  /** full damage from `closeRange` up to this distance, then linear falloff */
  optimal: number;
  /** shot ends here; damage at max range is `minMul` of full */
  range: number;
  /** damage multiplier at max range (default MIN_FALLOFF; 1 = no falloff, 0 = hard cutoff) */
  minMul?: number;
  /** below this distance damage ramps up from `closeMul` to full */
  closeRange?: number;
  closeMul?: number;
  projectileSpeed?: number;
  gravity?: number; // projectile drop (units/s^2)
  splash?: number; // splash radius
  structureMul?: number; // damage multiplier vs destructible structures
  /** weapon durability: the mounted weapon wears down with hits on its component (see docs/combat.md) */
  hp: number;
  projSize?: number; // projectile visual radius
  color: number;
  model: WeaponModel;
}

export const MIN_FALLOFF = GAME.minFalloff;

type RawWeapon = Omit<WeaponDef, "color"> & { color: string };

export const WEAPONS: WeaponDef[] = (weaponsJson as unknown as RawWeapon[]).map((w) => ({ ...w, color: hex(w.color) }));

const byId = new Map(WEAPONS.map((w) => [w.id, w]));

export function weapon(id: string): WeaponDef {
  const w = byId.get(id);
  if (!w) throw new Error(`unknown weapon ${id}`);
  return w;
}

export function weaponOrNull(id: string | null | undefined): WeaponDef | null {
  return id ? byId.get(id) ?? null : null;
}

/** shoots (as opposed to shield, barrier, passive) */
export const fires = (w: WeaponDef): boolean => w.kind === "hitscan" || w.kind === "projectile";

export function weaponsForClass(cls: MountClass): WeaponDef[] {
  return WEAPONS.filter((w) => w.cls === cls);
}

/** damage multiplier at a given travel distance: near-range ramp, full, then linear falloff to minMul */
export function falloff(w: WeaponDef, dist: number): number {
  // a missile is not armed inside its launcher's deadzone
  if (w.lock?.min && dist < w.lock.min) return 0;
  const floor = w.minMul ?? MIN_FALLOFF;
  if (dist >= w.range) return floor;
  if (dist > w.optimal) return 1 - ((dist - w.optimal) / (w.range - w.optimal)) * (1 - floor);
  if (w.closeRange && dist < w.closeRange) {
    const c = w.closeMul ?? 1;
    return c + (1 - c) * (dist / w.closeRange);
  }
  return 1;
}

// ---- derived stats (used by the hangar UI and docs) ----

/** damage of one trigger pull at full strength */
export const shotDamage = (w: WeaponDef) => w.damage * w.pellets;

/** damage of a whole clip at full strength */
export const clipDamage = (w: WeaponDef) => shotDamage(w) * w.clip;

/** seconds to get from an empty clip back to a full one */
export function refillTime(w: WeaponDef): number {
  if (w.reload === "partial" && w.overheat === false) return (w.refillDelay ?? 1) + w.clip / (w.refillRate ?? 1);
  return w.reloadTime;
}

/** damage per second while the clip lasts */
export function burstDps(w: WeaponDef): number {
  return w.clip === 1 ? shotDamage(w) / Math.max(w.reloadTime, 1 / w.fireRate) : shotDamage(w) * w.fireRate;
}

/** damage per second over a full cycle: empty the clip, then wait for the refill */
export function sustainedDps(w: WeaponDef, speed = 1): number {
  // `speed`: the loader bonus (LDR-M), which speeds up reloads and recharges but not the rate of fire
  if (w.reload === "partial" && w.overheat === false) return shotDamage(w) * Math.min(w.fireRate, (w.refillRate ?? 1) * speed);
  if (w.clip === 1) return shotDamage(w) / Math.max(w.reloadTime / speed, 1 / w.fireRate); // every shot is followed by its own reload
  const empty = (w.clip - 1) / w.fireRate;
  return clipDamage(w) / (empty + w.reloadTime / speed);
}
