/** Design: docs/raid.md. Numbers: data/npcs.json (enemies) and data/raid.json (the mode). */
import npcJson from "../../data/npcs.json";
import raidJson from "../../data/raid.json";
import { hex } from "./data";
import { WEAPONS, weapon, type WeaponDef } from "./weapons";

/** the hulls (src/models/npcs.ts): what they look like, where their turret sits and what hit boxes they have */
export type NpcModel = "tank" | "scout" | "siege" | "sniper" | "hover" | "drone" | "bot" | "bomber" | "hauler";

/** ground: drives with gravity; hover: floats `hover` m over the ground and crosses holes; fly: floats too and moves in any direction */
export type NpcMove = "ground" | "hover" | "fly";

export interface NpcDef {
  id: string;
  name: string;
  hp: number;
  speed: number;
  turn: number;
  /** turret and gun turn rate, rad/s (armed only) */
  turretTurn: number;
  /** gun elevation limits in degrees: [down, up] (armed only) */
  pitch: [number, number];
  /** hull hit box half extents (x width, y height, z length); the box stands on the ground point (or `hover` above it) */
  half: [number, number, number];
  model: NpcModel;
  move: NpcMove;
  /** hover and fly: clearance under the hull (m) */
  hover: number;
  /** a projectile weapon from data/weapons.json: shot visuals and speed come from it. Absent: no gun */
  weapon?: string;
  damageMul: number;
  /** seconds between shots (between volleys, with a burst) */
  interval: number;
  /** shots per volley, and the seconds between them (1 shot: no burst) */
  burst: number;
  burstGap: number;
  spread: number;
  /** opens fire (or, for a suicide NPC, starts hunting) inside this distance */
  range: number;
  /** keeps driving until this close */
  hold: number;
  /** drives into a pilot and blows up: the blast's radius and the damage at its centre */
  suicide?: { radius: number; damage: number };
  score: number;
  /** a repair pack on the ground where it dies */
  drop?: "heal";
  /** fraction of its speed it keeps while a target is inside `range` (flyers: they all but stop to shoot) */
  attackSpeed: number;
  /** ground: its own steepest slope (degrees) and highest ledge (m), instead of RAID's */
  climb?: number;
  step?: number;
  /** at most this many alive at once with one pilot (half as many more for each further pilot) */
  max?: number;
  /** how much of the NPC cap it takes (small ones are cheap), and how many come at once */
  cost: number;
  pack: number;
  weight: number;
  color: number;
  /** the weapon with its overrides and its damage scaled, and its index in WEAPONS (what travels in the snapshot) */
  def: WeaponDef | null;
  weaponIdx: number;
  /** a suicide NPC's explosion as a weapon, for the host's splash code */
  blast: WeaponDef | null;
}

type Opt = "damageMul" | "interval" | "spread" | "range" | "turretTurn" | "pitch" | "move" | "hover" | "cost" | "pack" | "burst" | "burstGap" | "attackSpeed";
type RawGun = Partial<Omit<WeaponDef, "color">> & { color?: string };
type RawNpc = Omit<NpcDef, "color" | "def" | "weaponIdx" | "blast" | Opt> & Partial<Pick<NpcDef, Opt>> & { color: string; gun?: RawGun };

export const NPCS: NpcDef[] = (npcJson as unknown as RawNpc[]).map((r) => {
  const { gun, ...n } = r;
  const base = { damageMul: 1, interval: 1, burst: 1, burstGap: 0.2, spread: 0, range: 0, turretTurn: 0, pitch: [0, 0] as [number, number], move: "ground" as NpcMove, hover: 0, cost: 1, pack: 1, attackSpeed: 1, ...n, color: hex(n.color) };
  let def: WeaponDef | null = null;
  let weaponIdx = -1;
  if (n.weapon) {
    const w = weapon(n.weapon);
    // `gun` overrides how the shots look and fly (the clients read it too, so they draw the same shots)
    const { color, ...over } = gun ?? {};
    const merged = { ...w, ...over, ...(color ? { color: hex(color) } : {}) };
    def = { ...merged, damage: merged.damage * base.damageMul };
    weaponIdx = WEAPONS.findIndex((x) => x.id === w.id);
  }
  // the blast is a short-lived splash weapon: the host's splash does 60 % of `damage` at the centre
  const blast: WeaponDef | null = n.suicide ? { ...weapon("cooker"), id: `blast-${n.id}`, damage: n.suicide.damage / 0.6, splash: n.suicide.radius, structureMul: 1.5, minMul: 1, optimal: 9999, range: 9999 } : null;
  return { ...base, def, weaponIdx, blast };
});

export type V3 = [number, number, number];

/**
 * The turret and gun of an armed hull, from its hit box (shared by the sim's muzzle and hit boxes and by the model,
 * docs/models.md#npc-models). All proportions of the hull's half extents.
 *  `ring`: the turret's yaw pivot, hull-local (origin on the ground, +Z forward).
 *  `turret`: its hit box, turret-local (the turret yaws about the ring).
 *  `trunnion`: the gun's pitch pivot, turret-local; it sits above the turret roof so the breech clears it at full elevation.
 *  `gun`: trunnion to muzzle along the barrel; `gunHalf`: the barrel box's half width.
 */
export interface NpcRig {
  ring: V3;
  turret: { at: V3; half: V3 };
  trunnion: V3;
  gun: number;
  gunHalf: number;
}

/** null for hulls without a turret */
export function npcRig(n: NpcDef): NpcRig | null {
  const [hx, hy, hz] = n.half;
  switch (n.model) {
    case "tank":
      return { ring: [0, hy * 2, -hz * 0.1], turret: { at: [0, hy * 0.3, 0], half: [hx * 0.52, hy * 0.3, hz * 0.4] }, trunnion: [0, hy * 1.0, hz * 0.3], gun: hz * 1.05, gunHalf: hx * 0.1 };
    case "scout":
      return { ring: [0, hy * 2, -hz * 0.15], turret: { at: [0, hy * 0.32, 0], half: [hx * 0.42, hy * 0.32, hz * 0.3] }, trunnion: [0, hy * 1.05, hz * 0.22], gun: hz * 0.95, gunHalf: hx * 0.085 };
    case "siege":
      return { ring: [0, hy * 2, -hz * 0.05], turret: { at: [0, hy * 0.34, -hz * 0.04], half: [hx * 0.5, hy * 0.34, hz * 0.4] }, trunnion: [0, hy * 1.1, hz * 0.3], gun: hz * 1.0, gunHalf: hx * 0.1 };
    case "sniper":
      return { ring: [0, hy * 2, -hz * 0.25], turret: { at: [0, hy * 0.3, -hz * 0.05], half: [hx * 0.42, hy * 0.3, hz * 0.32] }, trunnion: [0, hy * 1.0, hz * 0.15], gun: hz * 1.9, gunHalf: hx * 0.07 };
    case "hover":
      return { ring: [0, hy * 2, 0], turret: { at: [0, hy * 0.3, 0], half: [hx * 0.5, hy * 0.3, hz * 0.38] }, trunnion: [0, hy * 1.0, hz * 0.28], gun: hz * 0.95, gunHalf: hx * 0.09 };
    case "drone":
      // a chin turret under the body: the gun hangs out in front of it
      return { ring: [0, hy * 0.62, hz * 0.15], turret: { at: [0, -hy * 0.28, 0], half: [hx * 0.3, hy * 0.28, hz * 0.3] }, trunnion: [0, -hy * 0.4, hz * 0.1], gun: hz * 0.85, gunHalf: hx * 0.09 };
    case "bot":
      return { ring: [0, hy * 1.75, 0], turret: { at: [0, hy * 0.25, 0], half: [hx * 0.5, hy * 0.25, hz * 0.4] }, trunnion: [0, hy * 0.85, hz * 0.2], gun: hz * 0.9, gunHalf: hx * 0.16 };
    default:
      return null;
  }
}

export const RAID = raidJson as {
  duration: number;
  firstWave: number;
  waveInterval: number;
  /** a wave spawns this much NPC cost (a random amount in the range), see `cost` on each NPC */
  waveCost: [number, number];
  baseAlive: number;
  /** most NPCs alive at once whatever they cost (so cheap ones cannot pile up): this plus `headPerPlayer` per pilot */
  headCap: number;
  headPerPlayer: number;
  perPlayer: number;
  dropHeight: number;
  fallSpeed: number;
  /** NPCs on the ground: steepest slope they drive up (degrees), highest ledge they drive over (m) */
  climb: number;
  step: number;
  /** hover vehicles and flyers: the spring and damping that hold the hull at the NPC's `hover` height over the ground */
  hoverSpring: number;
  hoverDamp: number;
  playerKill: number;
  playerRemnant: number;
  /** a repair pack restores this share of every pilot HP pool */
  healShare: number;
  pickupLife: number;
  pickupRadius: number;
};
