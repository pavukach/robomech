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

/** Special ability bound to Space. Only some mechs have one. */
export interface AbilityDef {
  id: "jump";
  name: string;
  velocity: number; // jump: initial upward speed
  cooldown: number; // seconds from activation until ready again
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
