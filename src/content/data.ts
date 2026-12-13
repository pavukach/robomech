/**
 * Tunable numbers live in /data/*.json (chassis, weapons, game constants). Edit them there;
 * the code only reads them. Docs describe direction, not values.
 */
import gameJson from "../../data/game.json";

export interface GameData {
  /** number of fire groups a weapon can be assigned to */
  fireGroups: number;
  respawnTime: number;
  /** default damage multiplier at max range */
  minFalloff: number;
  /** barrel length (muzzle distance) per weapon class */
  barrel: { light: number; medium: number; heavy: number };
  pitchDeg: { min: number; max: number };
  /** shots converge on the aim point while the torso is within fullDeg of the camera, not at all beyond noneDeg */
  converge: { fullDeg: number; noneDeg: number; minDist: number };
  rewindMaxTicks: number;
}

export const GAME: GameData = gameJson;

/** "#rrggbb" -> 0xrrggbb */
export const hex = (s: string): number => parseInt(s.slice(1), 16);
