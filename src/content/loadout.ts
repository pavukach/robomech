import { GAME } from "./data";
import { CHASSIS, chassis } from "./mechs";
import { weaponOrNull, weaponsForClass } from "./weapons";

export interface Loadout {
  chassis: string;
  /** weapon id per mount (same order as chassis.mounts); null = empty */
  weapons: (string | null)[];
  /** fire group per mount, 1..GAME.fireGroups */
  groups: number[];
}

export function defaultLoadout(chassisId: string): Loadout {
  const c = chassis(chassisId);
  return {
    chassis: c.id,
    weapons: c.mounts.map((m) => weaponsForClass(m.cls)[0]?.id ?? null),
    groups: c.mounts.map((m) => m.group),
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
    return w && w.cls === m.cls ? w.id : def.weapons[i];
  });
  const groups = c.mounts.map((m, i) => {
    const g = Array.isArray(r.groups) ? r.groups[i] : undefined;
    return Number.isInteger(g) && g! >= 1 && g! <= GAME.fireGroups ? g! : m.group;
  });
  return { chassis: c.id, weapons, groups };
}
