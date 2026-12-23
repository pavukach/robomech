import { sanitizeSkin, type Skin } from "./cosmetics";
import { GAME } from "./data";
import { CHASSIS, chassis, type MountDef } from "./mechs";
import { weaponOrNull, weaponsForClass, type WeaponDef } from "./weapons";

/** a weapon fits a hardpoint of its own class that has any feature the weapon needs (shields need room beside the arm) */
export const weaponFits = (m: MountDef, w: WeaponDef): boolean =>
  m.fixed ? w.id === m.fixed : w.cls === m.cls && (!w.fit || !!m.features?.includes(w.fit));

/** bit (g - 1) set = the weapon fires when fire group g is active or everything fires (see docs/weapons.md#fire-groups) */
const groupBit = (g: number): number => 1 << (g - 1);

export interface Loadout {
  chassis: string;
  /** weapon id per mount (same order as chassis.mounts); null = empty */
  weapons: (string | null)[];
  /** fire group membership per mount: a bitmask, bit (g - 1) = group g. A weapon can belong to several. */
  groups: number[];
  /** what the mech wears (docs/cosmetics.md); looks only */
  skin?: Skin;
}

export function defaultLoadout(chassisId: string): Loadout {
  const c = chassis(chassisId);
  return {
    chassis: c.id,
    weapons: c.mounts.map((m) => m.fixed ?? weaponsForClass(m.cls).find((w) => weaponFits(m, w))?.id ?? null),
    groups: c.mounts.map((m) => groupBit(m.group)),
  };
}

/** Coerce arbitrary (possibly hostile / stale) data into a valid loadout. */
export function sanitizeLoadout(raw: unknown): Loadout {
  const r = (raw ?? {}) as Partial<Loadout>;
  const c = chassis(typeof r.chassis === "string" ? r.chassis : CHASSIS[0].id);
  const def = defaultLoadout(c.id);
  const weapons = c.mounts.map((m, i) => {
    const id = Array.isArray(r.weapons) ? r.weapons[i] : undefined;
    const w = weaponOrNull(typeof id === "string" ? id : null);
    return w && weaponFits(m, w) ? w.id : def.weapons[i];
  });
  const maxMask = (1 << GAME.fireGroups) - 1;
  const groups = c.mounts.map((m, i) => {
    const g = Array.isArray(r.groups) ? r.groups[i] : undefined;
    return Number.isInteger(g) && g! >= 0 && g! <= maxMask ? g! : groupBit(m.group);
  });
  const skin = sanitizeSkin(c.id, r.skin);
  return { chassis: c.id, weapons, groups, ...(skin ? { skin } : {}) };
}
