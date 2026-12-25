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
  /** seconds between a match ending (the score screen) and the next one starting in the same room */
  nextMatch: number;
  /** a public room is topped up with AI pilots to this many pilots in all */
  publicPilots: number;
  /** default damage multiplier at max range */
  minFalloff: number;
  /** speed multiplier while slowed (IC-S) */
  slowMul: number;
  /** self-repair (docs/combat.md#repair): hold `charge` s to start, then everything comes back to full over `time` s;
   *  from the first second held to the end, speed and reload speed are multiplied by these */
  repair: { charge: number; time: number; speedMul: number; reloadMul: number };
  /** turbo jet flames are drawn at this fraction of the size of the other abilities' */
  turboFlame: number;
  /** a regeneration passive (RGN-M) works only this many seconds after the last hit taken */
  regenDelay: number;
  /** lock-on (docs/weapons.md#lock-on): held `time` s, the lock lets every launcher fire; a target within `coneDeg` of the aim point can be locked; lost progress drains at `loss` s per second;
   *  a missile may fly `flight` times its weapon's range along its path */
  lock: { time: number; coneDeg: number; loss: number; flight: number };
  /** share of passive armour that applies to hits on the torso (weapons and legs get all of it) */
  armourTorso: number;
  /** mech models are drawn at this fraction of their real size and scaled up (docs/models.md) */
  mechScale: number;
  /** downward acceleration (m/s²) for mechs and debris */
  gravity: number;
  /** barrel length (muzzle distance) per weapon class */
  barrel: { light: number; medium: number; heavy: number };
  /** weapon models' cross-sections are drawn this much bigger than their class scale (docs/models.md#fit-rules) */
  weaponScale: number;
  /** weapon hit box per class: half width and height (m), and how far it reaches behind the hardpoint; the front is the muzzle (docs/combat.md#damage) */
  weaponBox: Record<"light" | "medium" | "heavy", { half: number[]; back: number }>;
  pitchDeg: { min: number; max: number };
  /** the tutorial (docs/tutorial.md): its map, the mech it gives (groups are bitmasks: 1 = group 1, 2 = group 2), the look markers
   *  as [yaw, pitch] degrees from where the pilot faces and how far away they hang, how close to the camera's dot (degrees) counts as
   *  looking at one, how close to the marker arrives, and the share of torso and legs HP the repair step takes */
  tutorial: {
    map: string;
    loadout: { chassis: string; weapons: string[]; groups: number[] };
    /** the AI pilot of the last step: its mech, and the share of its HP it has left (every second weapon is offline) */
    bot: { chassis: string; weapons: string[]; share: number };
    marks: [number, number][];
    markRange: number;
    aimDeg: number;
    /** where the pilot deploys: x, z and the yaw (degrees) they face; the look markers hang around this point */
    start: [number, number, number];
    /** x, z of the two targets, the walk marker, the bulky target and the AI pilot */
    spots: Record<"far" | "walk" | "near" | "bulky" | "bot", [number, number]>;
    arrive: number;
    /** "too far" is past a weapon's full-damage distance plus this share of its falloff */
    reach: number;
    hurt: number;
  };
  /** shots converge on the aim point while the torso is within fullDeg of the camera, not at all beyond noneDeg */
  converge: { fullDeg: number; noneDeg: number; minDist: number };
  rewindMaxTicks: number;
  /** render settings per tier, and the adaptive resolution (src/core/quality.ts) */
  quality: { high: QualityTier; low: QualityTier; adaptive: { slowMs: number; fastMs: number; hold: number; step: number; minScale: number } };
}

export interface QualityTier {
  /** cap on device pixels per CSS pixel */
  pixelRatio: number;
  antialias: boolean;
  /** sun shadow map size (px) and half the size of the shadow box round the player (m) */
  shadowMap: number;
  shadowBox: number;
  /** most debris fragments alive at once (also capped by destruction.json) */
  debris: number;
}

export const GAME: GameData = gameJson as GameData;

export interface DestructionData {
  damageScale: number;
  /** target fracture spacing in metres */
  pieceMax: number;
  /** HP of one piece, by material; `pieceMax` overrides the default piece size for that material */
  materials: Record<string, { hp: number; pieceMax?: number }>;
  terrain: {
    /** ground cell size across (m): the horizontal spacing of the 3D Voronoi sites */
    tile: number;
    /** raster cell (m) the ground surface is sampled on */
    cell: number;
    /** the bedrock floor is flat, this deep (m) below the base level y = 0 (lower if a ravine needs it, see minShell) */
    shell: number;
    /** cells stacked through `shell` metres of ground: sets the cell height, so deeper ground (under hills) gets more layers */
    layers: number;
    /** ground (m) always left over the floor, under the lowest point of the map */
    minShell: number;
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
  /** ground damage is compressed: the wear a hit puts on a ground shard is \`ref × (amount / ref)^exp\`, so a weak weapon digs almost as well as a strong one (exp 1 = no compression) */
  terrainDamage: { ref: number; exp: number };
  /** client-only fragments: longest lifetime (s; they go sooner, once under the ground), cap, burst speed (m/s), explosion push (m/s), the small shove every new fragment gets (m/s) */
  debris: { life: number; max: number; speed: number; push: number; kick: number };
}

export const DESTRUCTION: DestructionData = destructionJson;

/** "#rrggbb" -> 0xrrggbb */
export const hex = (s: string): number => parseInt(s.slice(1), 16);
