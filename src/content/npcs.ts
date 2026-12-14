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
  /** hit box half extents (x width, y height, z length) */
  half: [number, number, number];
  /** a projectile weapon from data/weapons.json: shot visuals and speed come from it */
  weapon: string;
  damageMul: number;
  /** seconds between shots */
  interval: number;
  spread: number;
  /** opens fire inside this distance */
  range: number;
  /** keeps driving until this close */
  hold: number;
  score: number;
  scrap: number;
  weight: number;
  color: number;
  /** the weapon with its damage scaled, and its index in WEAPONS (what travels in the snapshot) */
  def: WeaponDef;
  weaponIdx: number;
}

type RawNpc = Omit<NpcDef, "color" | "def" | "weaponIdx"> & { color: string };

export const NPCS: NpcDef[] = (npcJson as unknown as RawNpc[]).map((n) => {
  const w = weapon(n.weapon);
  return { ...n, color: hex(n.color), def: { ...w, damage: w.damage * n.damageMul }, weaponIdx: WEAPONS.findIndex((x) => x.id === w.id) };
});

export const RAID = raidJson as {
  duration: number;
  firstWave: number;
  waveInterval: number;
  waveSize: [number, number];
  baseAlive: number;
  perPlayer: number;
  dropHeight: number;
  fallSpeed: number;
  playerKill: number;
  playerRemnant: number;
  scrapValue: number;
  scrapLife: number;
  pickupRadius: number;
};
