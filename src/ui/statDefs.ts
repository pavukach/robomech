import { CHASSIS, HP_PARTS, type ChassisDef } from "../content/mechs";
import { MIN_FALLOFF, burstDps, refillTime, shotDamage, sustainedDps, WEAPONS, type WeaponDef } from "../content/weapons";
import type { CarouselItem, StatDef } from "./Carousel";

const maxOf = (f: (w: WeaponDef) => number) => Math.max(...WEAPONS.map(f));
export const WEAPON_STATS: StatDef[] = [
  { key: "shot", label: "Damage", max: maxOf(shotDamage), better: "high", fmt: (v) => (v < 10 ? String(+v.toFixed(1)) : v.toFixed(0)) },
  { key: "burst", label: "Burst DPS", max: maxOf(burstDps), better: "high", fmt: (v) => v.toFixed(0) },
  { key: "dps", label: "DPS", max: maxOf(sustainedDps), better: "high", fmt: (v) => v.toFixed(0) },
  { key: "clip", label: "Clip", max: maxOf((w) => w.clip), better: "high" },
  { key: "reload", label: "Reload s", max: maxOf(refillTime), better: "low", fmt: (v) => v.toFixed(1) },
  { key: "optimal", label: "Optimal m", max: maxOf((w) => w.optimal), better: "high" },
  { key: "range", label: "Max m", max: maxOf((w) => w.range), better: "high" },
  { key: "splash", label: "Splash m", max: maxOf((w) => w.splash ?? 0), better: "high" },
  { key: "hp", label: "Durability", max: maxOf((w) => w.hp), better: "high" },
];

function reloadFact(w: WeaponDef): string {
  if (w.reload === "full") return w.clip === 1 ? "Single shot" : "Full clip";
  return `Recharge ${w.refillRate}/s · ${w.overheat === false ? "no overheat" : "overheat"}`;
}

function falloffFact(w: WeaponDef): string {
  const min = w.minMul ?? MIN_FALLOFF;
  const far = min >= 1 ? "None" : min <= 0 ? "Cutoff" : `to ${Math.round(min * 100)}%`;
  return w.closeRange ? `${far} · ${Math.round((w.closeMul ?? 1) * 100)}% under ${w.closeRange} m` : far;
}

export function weaponItem(w: WeaponDef): CarouselItem<string> {
  return {
    value: w.id,
    name: w.name,
    tag: { text: w.cls, cls: `cls-${w.cls}` },
    stats: {
      shot: shotDamage(w),
      burst: burstDps(w),
      dps: sustainedDps(w),
      clip: w.clip,
      reload: refillTime(w),
      optimal: w.optimal,
      range: w.range,
      splash: w.splash ?? 0,
      hp: w.hp,
    },
    facts: [
      ["Reload", reloadFact(w)],
      ["Falloff", falloffFact(w)],
      ["Delivery", w.kind === "hitscan" ? "Instant" : `Projectile ${w.projectileSpeed} m/s`],
    ],
  };
}

const armour = (c: ChassisDef) => HP_PARTS.reduce((s, k) => s + c.hp[k], 0);
const cmax = (f: (c: ChassisDef) => number) => Math.max(...CHASSIS.map(f));

export const CHASSIS_STATS: StatDef[] = [
  { key: "height", label: "Height m", max: cmax((c) => c.dims.height), better: "low", fmt: (v) => v.toFixed(1) },
  { key: "speed", label: "Speed m/s", max: cmax((c) => c.speed), better: "high" },
  { key: "turn", label: "Leg turn °/s", max: cmax((c) => (c.legTurnRate * 180) / Math.PI), better: "high", fmt: (v) => v.toFixed(0) },
  { key: "torsoTurn", label: "Torso turn °/s", max: cmax((c) => (c.torsoTurnRate * 180) / Math.PI), better: "high", fmt: (v) => v.toFixed(0) },
  { key: "torso", label: "Torso", max: cmax((c) => c.hp.torso), better: "high" },
  { key: "legs", label: "Legs", max: cmax((c) => c.hp.legs), better: "high" },
  { key: "armour", label: "Armour", max: cmax(armour), better: "high" },
  { key: "mounts", label: "Hardpoints", max: cmax((c) => c.mounts.length), better: "high" },
];

export function chassisItem(c: ChassisDef): CarouselItem<string> {
  const n = { light: 0, medium: 0, heavy: 0 };
  c.mounts.forEach((m) => n[m.cls]++);
  return {
    value: c.id,
    name: c.name,
    stats: {
      height: c.dims.height,
      speed: c.speed,
      turn: (c.legTurnRate * 180) / Math.PI,
      torsoTurn: (c.torsoTurnRate * 180) / Math.PI,
      torso: c.hp.torso,
      legs: c.hp.legs,
      armour: armour(c),
      mounts: c.mounts.length,
    },
    facts: [
      ["Mounts", (["light", "medium", "heavy"] as const).filter((k) => n[k]).map((k) => `${n[k]} ${k}`).join(" · ")],
      ...(c.ability ? [["Ability", `${c.ability.name} · ${c.ability.cooldown}s cooldown`] as [string, string]] : []),
    ],
  };
}
