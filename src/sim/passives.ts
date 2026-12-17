import { mountActive, type ChassisDef } from "../content/mechs";
import type { WeaponState } from "./weaponState";
import { WState } from "./weaponState";

/** summed bonuses of a mech's online passive weapons (docs/weapons.md#support-weapons) */
export interface Mods {
  armour: number;
  damage: number;
  speed: number;
  turn: number;
  reload: number;
  regen: number;
}

export const MAX_ARMOUR = 0.5;

/** shared by host and predicting client: depends only on the loadout, weapon durability and the ability mode */
export function mods(c: ChassisDef, weapons: (WeaponState | null)[], mode: number): Mods {
  const m: Mods = { armour: 0, damage: 0, speed: 0, turn: 0, reload: 0, regen: 0 };
  weapons.forEach((w, i) => {
    const p = w?.def.passive;
    if (!w || !p || w.hp <= 0 || !mountActive(c, i, mode)) return;
    m.armour += p.armour ?? 0;
    m.damage += p.damage ?? 0;
    m.speed += p.speed ?? 0;
    m.turn += p.turn ?? 0;
    m.reload += p.reload ?? 0;
    m.regen += p.regen ?? 0;
  });
  m.armour = Math.min(MAX_ARMOUR, m.armour);
  return m;
}

/** the barrier (SH-HD) that is up: online, stowed weapons don't count, and it still has charge */
export function barrier(c: ChassisDef, weapons: (WeaponState | null)[], mode: number): WeaponState | null {
  for (let i = 0; i < weapons.length; i++) {
    const w = weapons[i];
    if (w && w.def.kind === "barrier" && w.hp > 0 && w.state === WState.Ready && w.ammo > 0 && mountActive(c, i, mode)) return w;
  }
  return null;
}
