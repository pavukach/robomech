/** Design spec: docs/mechs.md. Keep the chassis table there in sync with this file. */
import type { MountClass } from "./weapons";

export type Component = "torso" | "larm" | "rarm" | "legs";
export const COMPONENTS: Component[] = ["torso", "larm", "rarm", "legs"];
export const COMPONENT_NAMES: Record<Component, string> = {
  torso: "Torso",
  larm: "Left Arm",
  rarm: "Right Arm",
  legs: "Legs",
};

export type V3 = [number, number, number];

export interface MountDef {
  id: string;
  name: string;
  cls: MountClass;
  /** component the weapon sits on; destroying it disables the weapon */
  comp: "torso" | "larm" | "rarm";
  /** position relative to the torso pivot, torso-local (+X = left, +Y = up, +Z = forward) */
  offset: V3;
  /** default fire group: 1 = LMB, 2 = RMB */
  group: 1 | 2;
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
  hp: Record<Component, number>;
  dims: ChassisDims;
  mounts: MountDef[];
  color: number;
}

export const CHASSIS: ChassisDef[] = [
  {
    id: "wisp",
    name: "WISP",
    speed: 15,
    legTurnRate: 7,
    torsoTurnRate: 5.5,
    ability: { id: "jump", name: "Jump", velocity: 22, cooldown: 5 },
    hp: { torso: 1300, larm: 600, rarm: 600, legs: 900 },
    dims: {
      legH: 3.2,
      legX: 0.7,
      legBox: [1.0, 1.6, 0.8],
      torsoY: 4.1,
      torso: [1.1, 0.9, 1.0],
      armX: 1.6,
      armY: -0.1,
      arm: [0.4, 0.75, 0.7],
      radius: 1.1,
      height: 5.0,
    },
    mounts: [
      { id: "la", name: "Left Arm", cls: "light", comp: "larm", offset: [1.6, -0.5, 0.8], group: 1 },
      { id: "ra", name: "Right Arm", cls: "light", comp: "rarm", offset: [-1.6, -0.5, 0.8], group: 1 },
      { id: "rs", name: "Right Shoulder", cls: "medium", comp: "torso", offset: [-0.8, 1.2, 0.2], group: 2 },
    ],
    color: 0x8fa3b8,
  },
  {
    id: "bastion",
    name: "BASTION",
    speed: 11,
    legTurnRate: 3.8,
    torsoTurnRate: 3.4,
    hp: { torso: 2100, larm: 1000, rarm: 1000, legs: 1500 },
    dims: {
      legH: 3.6,
      legX: 0.95,
      legBox: [1.4, 1.8, 1.0],
      torsoY: 4.9,
      torso: [1.6, 1.2, 1.3],
      armX: 2.3,
      armY: -0.2,
      arm: [0.55, 1.0, 0.9],
      radius: 1.5,
      height: 6.2,
    },
    mounts: [
      { id: "la", name: "Left Arm", cls: "medium", comp: "larm", offset: [2.3, -0.8, 1.0], group: 1 },
      { id: "ra", name: "Right Arm", cls: "medium", comp: "rarm", offset: [-2.3, -0.8, 1.0], group: 1 },
      { id: "ls", name: "Left Shoulder", cls: "light", comp: "torso", offset: [1.1, 1.55, 0.3], group: 2 },
      { id: "rs", name: "Right Shoulder", cls: "light", comp: "torso", offset: [-1.1, 1.55, 0.3], group: 2 },
    ],
    color: 0x9a9480,
  },
  {
    id: "goliath",
    name: "GOLIATH",
    speed: 7.5,
    legTurnRate: 1.9,
    torsoTurnRate: 2.2,
    hp: { torso: 3300, larm: 1600, rarm: 1600, legs: 2400 },
    dims: {
      legH: 3.8,
      legX: 1.3,
      legBox: [1.9, 1.9, 1.3],
      torsoY: 5.5,
      torso: [2.2, 1.5, 1.7],
      armX: 3.1,
      armY: -0.3,
      arm: [0.8, 1.2, 1.2],
      radius: 2.0,
      height: 7.2,
    },
    mounts: [
      { id: "la", name: "Left Arm", cls: "heavy", comp: "larm", offset: [3.1, -1.0, 1.3], group: 1 },
      { id: "ra", name: "Right Arm", cls: "heavy", comp: "rarm", offset: [-3.1, -1.0, 1.3], group: 1 },
      { id: "ls", name: "Left Shoulder", cls: "medium", comp: "torso", offset: [1.5, 1.95, 0.0], group: 2 },
      { id: "rs", name: "Right Shoulder", cls: "medium", comp: "torso", offset: [-1.5, 1.95, 0.0], group: 2 },
      { id: "ct", name: "Chest", cls: "light", comp: "torso", offset: [0, -0.2, 1.8], group: 2 },
    ],
    color: 0x7f8a6e,
  },
];

const byId = new Map(CHASSIS.map((c) => [c.id, c]));

export function chassis(id: string): ChassisDef {
  return byId.get(id) ?? CHASSIS[0];
}

export const PITCH_MIN = (-35 * Math.PI) / 180;
export const PITCH_MAX = (45 * Math.PI) / 180;

export const BARREL: Record<MountClass, number> = { light: 1.2, medium: 1.6, heavy: 2.3 };
