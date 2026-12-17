import { GAME } from "../content/data";
import { CHASSIS, HP_PARTS, type ChassisDef } from "../content/mechs";
import { MIN_FALLOFF, burstDps, clipDamage, fires, refillTime, shotDamage, sustainedDps, WEAPONS, type WeaponDef } from "../content/weapons";
import type { CarouselItem, StatDef } from "./Carousel";

const maxOf = (f: (w: WeaponDef) => number) => Math.max(...WEAPONS.map(f));
export const WEAPON_STATS: StatDef[] = [
  { key: "shot", label: "Damage", max: maxOf(shotDamage), better: "high", fmt: (v) => (v < 10 ? String(+v.toFixed(1)) : v.toFixed(0)) },
  { key: "burst", label: "Burst DPS", max: maxOf(burstDps), better: "high", fmt: (v) => v.toFixed(0) },
  { key: "dps", label: "DPS", max: maxOf(sustainedDps), better: "high", fmt: (v) => v.toFixed(0) },
  { key: "clip", label: "Clip", max: maxOf((w) => w.clip), better: "high" },
  { key: "alpha", label: "Clip dmg", max: maxOf((w) => (fires(w) && w.clip > 1 ? clipDamage(w) : 0)), better: "high", fmt: (v) => v.toFixed(0) },
  { key: "empty", label: "Empties s", max: maxOf((w) => (fires(w) && w.clip > 1 ? w.clip / w.fireRate : 0)), better: "low", fmt: (v) => v.toFixed(1) },
  { key: "reload", label: "Reload s", max: maxOf(refillTime), better: "low", fmt: (v) => v.toFixed(1) },
  { key: "optimal", label: "Optimal m", max: maxOf((w) => w.optimal), better: "high" },
  { key: "range", label: "Max m", max: maxOf((w) => w.range), better: "high" },
  { key: "deadzone", label: "Dead zone m", max: maxOf((w) => w.lock?.min ?? 0), better: "low" },
  { key: "velocity", label: "Speed m/s", max: maxOf((w) => (w.kind === "projectile" ? w.projectileSpeed ?? 0 : 0)), better: "high" },
  { key: "splash", label: "Splash m", max: maxOf((w) => w.splash ?? 0), better: "high" },
  // the rows below only exist on the weapons that have them; the carousel hides the rest
  { key: "shield", label: "Shield pts", max: maxOf((w) => (w.kind === "barrier" ? w.clip : 0)), better: "high" },
  { key: "slow", label: "Slow s", max: maxOf((w) => w.slow ?? 0), better: "high", fmt: (v) => v.toFixed(1) },
  { key: "mark", label: "Mark dmg %", max: maxOf((w) => ((w.mark?.mul ?? 1) - 1) * 100), better: "high", fmt: (v) => v.toFixed(0) },
  { key: "armour", label: "Armour %", max: maxOf((w) => (w.passive?.armour ?? 0) * 100), better: "high", fmt: (v) => v.toFixed(0) },
  { key: "dmgBonus", label: "Damage %", max: maxOf((w) => (w.passive?.damage ?? 0) * 100), better: "high", fmt: (v) => v.toFixed(0) },
  { key: "speedBonus", label: "Speed %", max: maxOf((w) => (w.passive?.speed ?? 0) * 100), better: "high", fmt: (v) => v.toFixed(0) },
  { key: "turnBonus", label: "Turn %", max: maxOf((w) => (w.passive?.turn ?? 0) * 100), better: "high", fmt: (v) => v.toFixed(0) },
  { key: "reloadBonus", label: "Reload speed %", max: maxOf((w) => (w.passive?.reload ?? 0) * 100), better: "high", fmt: (v) => v.toFixed(0) },
  { key: "regen", label: "Regen %/s", max: maxOf((w) => (w.passive?.regen ?? 0) * 100), better: "high", fmt: (v) => v.toFixed(1) },
  { key: "leech", label: "Leech %", max: maxOf((w) => (w.leech ?? 0) * 100), better: "high", fmt: (v) => v.toFixed(0) },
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

const pct = (v: number | undefined) => (v ? v * 100 : null);
const n0 = (v: number) => String(Math.round(v));

/** the effects of a weapon, in words */
function effectFacts(w: WeaponDef): [string, string][] {
  const f: [string, string][] = [];
  if (w.slow) f.push(["Slow", `-${n0((1 - GAME.slowMul) * 100)}% speed for ${w.slow} s per hit`]);
  if (w.mark) f.push(["Mark", `+${n0((w.mark.mul - 1) * 100)}% of your damage to it for ${w.mark.time} s`]);
  if (w.lockBoost) f.push(["Lock speed", `a hit makes your lock on it ${w.lockBoost.mul}× faster for ${w.lockBoost.time} s`]);
  if (w.leech) f.push(["Leech", `${n0(w.leech * 100)}% of damage dealt repairs you`]);
  if (w.splash) f.push(["Splash", `${w.splash} m, fading with distance`]);
  if (w.kind === "shield") f.push(["Shield", `a wall along the mech's side; hits from that side land on it until its ${w.hp} durability runs out`]);
  if (w.kind === "barrier") f.push(["Barrier", `a bubble round the mech that soaks ${w.clip} damage before anything else; empty: ${w.reloadTime} s down`]);
  const p = w.passive;
  if (p?.armour) f.push(["Armour", `-${n0(p.armour * 100)}% damage to weapons and legs, -${n0(p.armour * GAME.armourTorso * 100)}% to torso`]);
  if (p?.damage) f.push(["Damage", `+${n0(p.damage * 100)}% on every weapon`]);
  if (p?.reload) f.push(["Reload", `${n0(p.reload * 100)}% faster reloads and recharges, not fire rate`]);
  if (p?.regen) f.push(["Regen", `${+(p.regen * 100).toFixed(1)}% of max per second to the most damaged part, ${GAME.regenDelay} s after the last hit`]);
  if (p?.speed || p?.turn) f.push(["Mobility", `+${n0((p.speed ?? 0) * 100)}% speed, +${n0((p.turn ?? 0) * 100)}% turning`]);
  return f;
}

export function weaponItem(w: WeaponDef): CarouselItem<string> {
  const shoots = fires(w);
  return {
    value: w.id,
    name: w.name,
    tag: { text: w.cls, cls: `cls-${w.cls}` },
    stats: {
      shot: shoots ? shotDamage(w) : null,
      burst: shoots ? burstDps(w) : null,
      dps: shoots ? sustainedDps(w) : null,
      clip: shoots ? w.clip : null,
      alpha: shoots && w.clip > 1 ? clipDamage(w) : null,
      empty: shoots && w.clip > 1 ? w.clip / w.fireRate : null,
      reload: shoots || w.kind === "barrier" ? refillTime(w) : null,
      optimal: shoots ? w.optimal : null,
      range: shoots ? w.range : null,
      deadzone: w.lock?.min ?? null,
      velocity: w.kind === "projectile" ? w.projectileSpeed ?? null : null,
      splash: shoots && w.splash ? w.splash : null,
      shield: w.kind === "barrier" ? w.clip : null,
      slow: w.slow ?? null,
      mark: w.mark ? (w.mark.mul - 1) * 100 : null,
      armour: pct(w.passive?.armour),
      dmgBonus: pct(w.passive?.damage),
      speedBonus: pct(w.passive?.speed),
      turnBonus: pct(w.passive?.turn),
      reloadBonus: pct(w.passive?.reload),
      regen: pct(w.passive?.regen),
      leech: pct(w.leech),
      hp: w.hp,
    },
    facts: [
      ...(shoots
        ? ([
            ["Reload", reloadFact(w)],
            ["Falloff", falloffFact(w)],
            ["Delivery", w.kind === "hitscan" ? "Instant" : w.lock ? "Homing missile" : "Projectile"],
            ...(w.lock ? [["Lock-on", `fires after a ${GAME.lock.time} s lock, terrain is ignored${w.lock.min ? `; no damage inside the dead zone` : ""}`]] : []),
          ] as [string, string][])
        : ([
            ["Type", w.kind === "shield" ? "Shield" : w.kind === "barrier" ? "Barrier" : "Passive"],
            ...(w.kind === "barrier" ? [["Recharge", `${w.refillRate}/s after ${w.refillDelay} s`]] : []),
            ...(w.fit ? [["Fits", "Shield mounts"]] : []),
          ] as [string, string][])),
      // what the weapon does besides damage, spelled out: the stat rows only give a bare number
      ...effectFacts(w),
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
  { key: "armour", label: "Total HP", max: cmax(armour), better: "high" },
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
