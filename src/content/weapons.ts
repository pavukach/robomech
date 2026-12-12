/** Design spec: docs/weapons.md. Keep the roster table there in sync with this file. */

export type MountClass = "light" | "medium" | "heavy";

/**
 * full    – clip empties (or R pressed) -> timed reload refills the whole clip.
 * partial – clip slowly refills while not firing; emptying it completely
 *           overheats the weapon and forces a full reload (reloadTime),
 *           unless `overheat` is false (then it just keeps recharging).
 */
export type ReloadKind = "full" | "partial";

export type WeaponModel = "smg" | "laser" | "seer" | "revolver" | "pod" | "salvo" | "plasma" | "cannon" | "twin" | "rail" | "gatling";

export interface WeaponDef {
  id: string;
  name: string;
  cls: MountClass;
  kind: "hitscan" | "projectile";
  damage: number; // per pellet / projectile, at full strength
  pellets: number; // projectiles or rays per shot
  spread: number; // degrees (cone half-angle)
  fireRate: number; // shots per second (single-shot weapons: just keep it above 1 / reloadTime)
  clip: number;
  reload: ReloadKind;
  /** full: reload duration. partial: forced overheat reload duration. */
  reloadTime: number;
  refillRate?: number; // partial: rounds per second
  refillDelay?: number; // partial: seconds after last shot before refill starts
  /** partial only: emptying the clip forces the full reloadTime (default true) */
  overheat?: boolean;
  /** HUD shows no ammo/reload state: a clip of 1 with a near-instant reload */
  noClip?: boolean;
  /** full damage from `closeRange` up to this distance, then linear falloff */
  optimal: number;
  /** shot ends here; damage at max range is `minMul` of full */
  range: number;
  /** damage multiplier at max range (default MIN_FALLOFF; 1 = no falloff, 0 = hard cutoff) */
  minMul?: number;
  /** below this distance damage ramps up from `closeMul` to full */
  closeRange?: number;
  closeMul?: number;
  projectileSpeed?: number;
  gravity?: number; // projectile drop (units/s^2)
  splash?: number; // splash radius
  structureMul?: number; // damage multiplier vs destructible structures
  /** weapon durability: the mounted weapon wears down with hits on its component (see docs/combat.md) */
  hp: number;
  projSize?: number; // projectile visual radius
  color: number;
  model: WeaponModel;
}

export const MIN_FALLOFF = 0.2;

export const WEAPONS: WeaponDef[] = [
  // ---------- LIGHT ----------
  {
    id: "smg",
    name: "Needler",
    cls: "light",
    kind: "hitscan",
    damage: 5,
    pellets: 1,
    spread: 2.2,
    fireRate: 12,
    clip: 40,
    reload: "full",
    reloadTime: 1.6,
    optimal: 35,
    range: 80,
    hp: 180,
    color: 0xffd27a,
    model: "smg",
  },
  {
    id: "laser",
    name: "Laser",
    cls: "light",
    kind: "hitscan",
    damage: 22,
    pellets: 1,
    spread: 0.1,
    fireRate: 2,
    clip: 1,
    reload: "full",
    reloadTime: 1.1,
    optimal: 110,
    range: 200,
    minMul: 0.4,
    hp: 150,
    color: 0x5cf2ff,
    model: "laser",
  },
  {
    id: "seer-s",
    name: "Seer-S",
    cls: "light",
    kind: "hitscan",
    damage: 2.5,
    pellets: 1,
    spread: 0.3,
    fireRate: 16,
    clip: 32,
    reload: "partial",
    reloadTime: 3,
    refillRate: 10,
    refillDelay: 0.4,
    optimal: 170,
    range: 170,
    minMul: 1,
    hp: 130,
    color: 0x8cffc4,
    model: "seer",
  },
  {
    id: "sling",
    name: "Sling Mk3",
    cls: "light",
    kind: "projectile",
    damage: 26,
    pellets: 1,
    spread: 0.5,
    fireRate: 5,
    clip: 5,
    reload: "full",
    reloadTime: 2,
    optimal: 55,
    range: 120,
    projectileSpeed: 52,
    gravity: 2,
    structureMul: 1.2,
    hp: 170,
    projSize: 0.1,
    color: 0xffc15a,
    model: "revolver",
  },
  // ---------- MEDIUM ----------
  {
    id: "vulkan-l",
    name: "Vulkan-L Mod.C",
    cls: "medium",
    kind: "hitscan",
    damage: 6,
    pellets: 1,
    spread: 2.6,
    fireRate: 15,
    clip: 90,
    reload: "full",
    reloadTime: 3.6,
    optimal: 40,
    range: 95,
    hp: 360,
    color: 0xffe27a,
    model: "gatling",
  },
  {
    id: "laser-mx",
    name: "Laser-MX",
    cls: "medium",
    kind: "hitscan",
    damage: 55,
    pellets: 1,
    spread: 0.1,
    fireRate: 2,
    clip: 1,
    reload: "full",
    reloadTime: 2,
    optimal: 140,
    range: 230,
    minMul: 0.4,
    structureMul: 1.2,
    hp: 330,
    color: 0x5cf2ff,
    model: "laser",
  },
  {
    id: "salvo",
    name: "Salvo",
    cls: "medium",
    kind: "projectile",
    damage: 12,
    pellets: 1,
    spread: 3.5,
    fireRate: 10,
    clip: 8,
    reload: "partial",
    reloadTime: 5.5,
    refillRate: 1,
    refillDelay: 1.2,
    optimal: 22,
    range: 55,
    projectileSpeed: 95,
    gravity: 0,
    splash: 1.5,
    structureMul: 2,
    hp: 340,
    projSize: 0.14,
    color: 0xff8a4a,
    model: "pod",
  },
  {
    id: "seer-m",
    name: "Seer-M",
    cls: "medium",
    kind: "hitscan",
    damage: 4.5,
    pellets: 1,
    spread: 0.3,
    fireRate: 14,
    clip: 42,
    reload: "partial",
    reloadTime: 3.4,
    refillRate: 9,
    refillDelay: 0.5,
    optimal: 240,
    range: 240,
    minMul: 1,
    closeRange: 45,
    closeMul: 0.25,
    hp: 290,
    color: 0x8cffc4,
    model: "seer",
  },
  {
    id: "cooker",
    name: "Cooker-PL",
    cls: "medium",
    kind: "projectile",
    damage: 28,
    pellets: 1,
    spread: 0.4,
    fireRate: 3.5,
    clip: 10,
    reload: "partial",
    reloadTime: 3.6,
    refillRate: 2.2,
    refillDelay: 0.8,
    optimal: 20,
    range: 100,
    minMul: 0.5,
    projectileSpeed: 90,
    gravity: 0,
    splash: 1.8,
    structureMul: 1.2,
    hp: 320,
    projSize: 0.3,
    color: 0xb36bff,
    model: "plasma",
  },
  {
    id: "pnch",
    name: "Pnch",
    cls: "medium",
    kind: "projectile",
    damage: 70,
    pellets: 1,
    spread: 0.3,
    fireRate: 2,
    clip: 1,
    reload: "full",
    reloadTime: 2.8,
    optimal: 65,
    range: 130,
    projectileSpeed: 140,
    gravity: 4,
    structureMul: 1.5,
    hp: 380,
    projSize: 0.14,
    color: 0xffb347,
    model: "cannon",
  },
  // ---------- HEAVY ----------
  {
    id: "vulkan-h",
    name: "Vulkan-H",
    cls: "heavy",
    kind: "hitscan",
    damage: 9,
    pellets: 1,
    spread: 3.5,
    fireRate: 10,
    clip: 1,
    reload: "full",
    reloadTime: 0.08,
    noClip: true,
    optimal: 40,
    range: 100,
    hp: 780,
    color: 0xffd27a,
    model: "gatling",
  },
  {
    id: "laser-hx",
    name: "Laser-HX",
    cls: "heavy",
    kind: "hitscan",
    damage: 110,
    pellets: 1,
    spread: 0.05,
    fireRate: 2,
    clip: 1,
    reload: "full",
    reloadTime: 3,
    optimal: 150,
    range: 260,
    minMul: 0.4,
    structureMul: 1.5,
    hp: 700,
    color: 0x5cf2ff,
    model: "laser",
  },
  {
    id: "burst",
    name: "Burst",
    cls: "heavy",
    kind: "projectile",
    damage: 22,
    pellets: 1,
    spread: 4,
    fireRate: 12,
    clip: 12,
    reload: "partial",
    reloadTime: 7,
    refillRate: 1.2,
    refillDelay: 1.5,
    optimal: 34,
    range: 34,
    minMul: 0,
    projectileSpeed: 90,
    gravity: 0,
    splash: 2.2,
    structureMul: 2,
    hp: 760,
    projSize: 0.18,
    color: 0xff7a3d,
    model: "salvo",
  },
  {
    id: "pnch-s",
    name: "Pnch-S",
    cls: "heavy",
    kind: "projectile",
    damage: 50,
    pellets: 1,
    spread: 0.4,
    fireRate: 3,
    clip: 2,
    reload: "partial",
    overheat: false,
    reloadTime: 0,
    refillRate: 0.7,
    refillDelay: 0.4,
    optimal: 60,
    range: 125,
    projectileSpeed: 140,
    gravity: 4,
    structureMul: 1.5,
    hp: 800,
    projSize: 0.14,
    color: 0xffa040,
    model: "twin",
  },
  {
    id: "pnch-r",
    name: "Pnch-R",
    cls: "heavy",
    kind: "projectile",
    damage: 120,
    pellets: 1,
    spread: 0.05,
    fireRate: 2,
    clip: 1,
    reload: "full",
    reloadTime: 3.4,
    optimal: 150,
    range: 300,
    minMul: 0.5,
    projectileSpeed: 260,
    gravity: 2,
    structureMul: 1.5,
    hp: 720,
    projSize: 0.16,
    color: 0x9fd8ff,
    model: "rail",
  },
];

const byId = new Map(WEAPONS.map((w) => [w.id, w]));

export function weapon(id: string): WeaponDef {
  const w = byId.get(id);
  if (!w) throw new Error(`unknown weapon ${id}`);
  return w;
}

export function weaponOrNull(id: string | null | undefined): WeaponDef | null {
  return id ? byId.get(id) ?? null : null;
}

export function weaponsForClass(cls: MountClass): WeaponDef[] {
  return WEAPONS.filter((w) => w.cls === cls);
}

/** damage multiplier at a given travel distance: near-range ramp, full, then linear falloff to minMul */
export function falloff(w: WeaponDef, dist: number): number {
  const floor = w.minMul ?? MIN_FALLOFF;
  if (dist >= w.range) return floor;
  if (dist > w.optimal) return 1 - ((dist - w.optimal) / (w.range - w.optimal)) * (1 - floor);
  if (w.closeRange && dist < w.closeRange) {
    const c = w.closeMul ?? 1;
    return c + (1 - c) * (dist / w.closeRange);
  }
  return 1;
}

// ---- derived stats (used by the hangar UI and docs) ----

/** damage of one trigger pull at full strength */
export const shotDamage = (w: WeaponDef) => w.damage * w.pellets;

/** damage of a whole clip at full strength */
export const clipDamage = (w: WeaponDef) => shotDamage(w) * w.clip;

/** seconds to get from an empty clip back to a full one */
export function refillTime(w: WeaponDef): number {
  if (w.reload === "partial" && w.overheat === false) return (w.refillDelay ?? 1) + w.clip / (w.refillRate ?? 1);
  return w.reloadTime;
}

/** damage per second while the clip lasts */
export function burstDps(w: WeaponDef): number {
  return w.clip === 1 ? shotDamage(w) / Math.max(w.reloadTime, 1 / w.fireRate) : shotDamage(w) * w.fireRate;
}

/** damage per second over a full cycle: empty the clip, then wait for the refill */
export function sustainedDps(w: WeaponDef): number {
  if (w.reload === "partial" && w.overheat === false) return shotDamage(w) * Math.min(w.fireRate, w.refillRate ?? 1);
  if (w.clip === 1) return burstDps(w); // every shot is followed by its own reload
  const empty = (w.clip - 1) / w.fireRate;
  return clipDamage(w) / (empty + w.reloadTime);
}
