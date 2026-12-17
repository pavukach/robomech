/** Design: docs/mechs.md. Numbers: data/mechs.json. */
import chassisJson from "../../data/mechs.json";
import { GAME, hex } from "./data";
import type { MountClass } from "./weapons";

/** hit zones (hitboxes) */
export type Component = "torso" | "larm" | "rarm" | "legs";
/** the parts that have HP. Arms don't: the weapon mounted on an arm is that arm's health. */
export type HpPart = "torso" | "legs";
export const HP_PARTS: HpPart[] = ["torso", "legs"];

export type V3 = [number, number, number];

export interface MountDef {
  id: string;
  name: string;
  cls: MountClass;
  /** component the weapon sits on; destroying it disables the weapon */
  comp: "torso" | "larm" | "rarm";
  /** position relative to the torso pivot, torso-local (+X = left, +Y = up, +Z = forward) */
  offset: V3;
  /** default fire group, 1..GAME.fireGroups */
  group: number;
  /** weapon set (swap chassis): the weapon only works while this set is the active one (default 0) */
  set?: number;
  /**
   * swap chassis: where the weapon goes while its set is stowed (docs/models.md#ability-animation). `offset`: its origin, torso-local
   * like `offset` (an arm weapon's is taken in the arm's frame, so it keeps pitching with the arm); `pitch`: nose up, degrees;
   * `turn`: about its own up axis, degrees, a multiple of 180 (the hit box ignores it otherwise). Without it the weapon stays put.
   */
  stow?: { offset: V3; pitch?: number; turn?: number };
  /** what this hardpoint can host beyond its class, e.g. "shield" (room beside the arm for a shield plate) */
  features?: string[];
  /** a weapon id built into this hardpoint: it can't be changed (the Paladin's shield) */
  fixed?: string;
  /** shield chassis: the weapon is shut down while the ability mode is on */
  offInMode?: boolean;
}

export interface ChassisDims {
  /** hip height (top of legs) */
  legH: number;
  /** lateral distance of each leg from centre */
  legX: number;
  /** legs hitbox half-extents (centred at y = legBox[1]) */
  legBox: V3;
  /** torso pivot height above feet */
  torsoY: number;
  torso: V3;
  /** arm centre offset from torso pivot (x = lateral, y = vertical) */
  armX: number;
  armY: number;
  arm: V3;
  /** movement capsule */
  radius: number;
  height: number;
}

/**
 * Special ability bound to Space. Only some mechs have one.
 * jump: hop up on the ground. dash: short burst of speed. roll / swap / shield / siege / turbo: toggle a mode
 * (`MoveState.mode`), see docs/mechs.md#abilities. For turbo the cooldown is the windup (standing still) and the
 * mode flips when it ends.
 */
export interface AbilityDef {
  id: "jump" | "dash" | "roll" | "swap" | "shield" | "siege" | "turbo";
  name: string;
  cooldown: number; // seconds from activation until ready again
  velocity?: number; // jump: initial upward speed
  speedMul?: number; // dash, roll, shield, siege, turbo: speed multiplier (in the mode)
  duration?: number; // dash: seconds
  inertia?: number; // roll: seconds to reach speed, and to coast to a stop
  turnRate?: number; // roll: how fast the rolling direction swings round to the one pressed, rad / s
  reloadMul?: number; // roll, siege, turbo: reload speed in the mode
}

/** abilities that switch `MoveState.mode` */
export const MODE_ABILITIES: readonly string[] = ["roll", "swap", "shield", "siege", "turbo"];

/** whether the weapon on mount `i` is out (can fire, passives work) in the given ability mode (roll: all retracted into the ball; swap: only the active set; shield: the `offInMode` weapons are shut) */
export function mountActive(c: ChassisDef, i: number, mode: number): boolean {
  const id = c.ability?.id;
  if (id === "swap") return (c.mounts[i].set ?? 0) === mode;
  if (id === "roll") return mode === 0;
  if (id === "shield") return !(mode && c.mounts[i].offInMode);
  return true;
}

export interface ChassisDef {
  id: string;
  name: string;
  speed: number; // units / s
  legTurnRate: number; // rad / s
  /** how fast the torso (and every weapon on it) follows the camera yaw, rad / s */
  torsoTurnRate: number;
  ability?: AbilityDef;
  hp: Record<HpPart, number>;
  dims: ChassisDims;
  mounts: MountDef[];
  color: number;
}

type RawChassis = Omit<ChassisDef, "color"> & { color: string };

export const CHASSIS: ChassisDef[] = (chassisJson as unknown as RawChassis[]).map((c) => ({ ...c, color: hex(c.color) }));

const byId = new Map(CHASSIS.map((c) => [c.id, c]));

export function chassis(id: string): ChassisDef {
  return byId.get(id) ?? CHASSIS[0];
}

export const PITCH_MIN = (GAME.pitchDeg.min * Math.PI) / 180;
export const PITCH_MAX = (GAME.pitchDeg.max * Math.PI) / 180;

export const BARREL: Record<MountClass, number> = GAME.barrel;

/** models are drawn at 1/MECH_SCALE of their real size and scaled up by the renderer */
export const MECH_SCALE = GAME.mechScale;

const designCache = new Map<string, ChassisDef>();

/** the chassis with every length divided by MECH_SCALE: the space models are built and animated in */
export function designChassis(c: ChassisDef): ChassisDef {
  let d = designCache.get(c.id);
  if (d) return d;
  const k = 1 / MECH_SCALE;
  const v = (a: V3): V3 => [a[0] * k, a[1] * k, a[2] * k];
  const s = c.dims;
  d = {
    ...c,
    dims: {
      legH: s.legH * k,
      legX: s.legX * k,
      legBox: v(s.legBox),
      torsoY: s.torsoY * k,
      torso: v(s.torso),
      armX: s.armX * k,
      armY: s.armY * k,
      arm: v(s.arm),
      radius: s.radius * k,
      height: s.height * k,
    },
    mounts: c.mounts.map((m) => ({ ...m, offset: v(m.offset), stow: m.stow && { ...m.stow, offset: v(m.stow.offset) } })),
  };
  designCache.set(c.id, d);
  return d;
}
