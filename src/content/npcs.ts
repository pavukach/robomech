/** Design: docs/raid.md. Numbers: data/npcs.json (enemies) and data/raid.json (the mode). */
import npcJson from "../../data/npcs.json";
import raidJson from "../../data/raid.json";
import { hex } from "./data";
import { WEAPONS, weapon, type WeaponDef } from "./weapons";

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
  /** hit box half extents (x width, y height, z length) */
  half: [number, number, number];
  /** which hull to build (src/models/npcs.ts) */
  model: "tank" | "hauler";
  /** a projectile weapon from data/weapons.json: shot visuals and speed come from it. Absent: harmless, it only wanders */
  weapon?: string;
  damageMul: number;
  /** seconds between shots */
  interval: number;
  spread: number;
  /** opens fire inside this distance */
  range: number;
  /** keeps driving until this close */
  hold: number;
  score: number;
  /** a repair pack on the ground where it dies */
  drop?: "heal";
  /** at most this many alive at once */
  max?: number;
  weight: number;
  color: number;
  /** the weapon with its damage scaled, and its index in WEAPONS (what travels in the snapshot) */
  def: WeaponDef | null;
  weaponIdx: number;
}

type Opt = "damageMul" | "interval" | "spread" | "range" | "turretTurn" | "pitch";
type RawNpc = Omit<NpcDef, "color" | "def" | "weaponIdx" | Opt> & Partial<Pick<NpcDef, Opt>> & { color: string };

export const NPCS: NpcDef[] = (npcJson as unknown as RawNpc[]).map((n) => {
  const base = { damageMul: 1, interval: 1, spread: 0, range: 0, turretTurn: 0, pitch: [0, 0] as [number, number], ...n, color: hex(n.color) };
  if (!n.weapon) return { ...base, def: null, weaponIdx: -1 };
  const w = weapon(n.weapon);
  return { ...base, def: { ...w, damage: w.damage * base.damageMul }, weaponIdx: WEAPONS.findIndex((x) => x.id === w.id) };
});

/** Where a tank's turret and gun pivot, from its hit box (shared by the sim's muzzle and the model, docs/models.md#npc-models).
 *  `ring`: the turret's yaw pivot, hull-local (origin on the ground, +Z forward). `trunnion`: the gun's pitch pivot, turret-local.
 *  `gun`: trunnion to muzzle along the barrel. */
export function npcRig(n: NpcDef): { ring: [number, number, number]; trunnion: [number, number, number]; gun: number } {
  const [, hy, hz] = n.half;
  return { ring: [0, hy * 1.35, -hz * 0.1], trunnion: [0, hy * 0.27, hz * 0.3], gun: hz * 1.05 };
}

export const RAID = raidJson as {
  duration: number;
  firstWave: number;
  waveInterval: number;
  waveSize: [number, number];
  baseAlive: number;
  perPlayer: number;
  dropHeight: number;
  fallSpeed: number;
  /** NPCs on the ground: steepest slope they drive up (degrees), highest ledge they drive over (m) */
  climb: number;
  step: number;
  playerKill: number;
  playerRemnant: number;
  /** a repair pack restores this share of every pilot HP pool */
  healShare: number;
  pickupLife: number;
  pickupRadius: number;
};
