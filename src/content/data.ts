/**
 * Tunable numbers live in /data/*.json (chassis, weapons, game constants). Edit them there;
 * the code only reads them. Docs describe direction, not values.
 */
import gameJson from "../../data/game.json";
import destructionJson from "../../data/destruction.json";

export interface GameData {
  /** number of fire groups a weapon can be assigned to */
  fireGroups: number;
  respawnTime: number;
  /** default damage multiplier at max range */
  minFalloff: number;
  /** speed multiplier while slowed (IC-S) */
  slowMul: number;
  /** mech models are drawn at this fraction of their real size and scaled up (docs/models.md) */
  mechScale: number;
  /** downward acceleration (m/s²) for mechs and debris */
  gravity: number;
  /** barrel length (muzzle distance) per weapon class */
  barrel: { light: number; medium: number; heavy: number };
  pitchDeg: { min: number; max: number };
  /** shots converge on the aim point while the torso is within fullDeg of the camera, not at all beyond noneDeg */
  converge: { fullDeg: number; noneDeg: number; minDist: number };
  rewindMaxTicks: number;
}

export const GAME: GameData = gameJson;

export interface DestructionData {
  damageScale: number;
  /** target fracture spacing in metres */
  pieceMax: number;
  /** HP of one piece, by material; `pieceMax` overrides the default piece size for that material */
  materials: Record<string, { hp: number; pieceMax?: number }>;
  terrain: {
    /** ground chunk size (m): the average spacing of the irregular fracture regions */
    tile: number;
    /** raster cell (m) the ground surface is sampled on */
    cell: number;
    crater: { depth: number; maxDepth: number; radius: number };
    /** the one flat elevation (m) of the bedrock under everything: below the deepest ravine, so any hill can be dug down to it */
    bedrock: number;
    /** decorative ground extends this far (m) past the arena walls, out to the fog line */
    margin: number;
    /** raster cell (m) of that far ground */
    outerCell: number;
    /** flat ground kept around every structure (m) */
    flatMargin: number;
    /** distance (m) over which hills rise from flat ground */
    blend: number;
    /** flat radius (m) around spawns */
    spawnFlat: number;
  };
  /** a hit on a piece also wears its neighbours by `amount × min(max, amount / ref)`: the more damage per shot, the bigger the share (it never reduces what the hit shard takes) */
  bleed: { ref: number; max: number };
  /** client-only fragments: lifetime and fade (s), cap, burst speed (m/s), explosion push (m/s) */
  debris: { life: number; fade: number; max: number; speed: number; push: number };
}

export const DESTRUCTION: DestructionData = destructionJson;

/** "#rrggbb" -> 0xrrggbb */
export const hex = (s: string): number => parseInt(s.slice(1), 16);
