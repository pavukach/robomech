import { chassis, HP_PARTS } from "../content/mechs";
import { fires, sustainedDps, weaponOrNull } from "../content/weapons";
import type { Loadout } from "../content/loadout";
import { settings, SLOT_COUNT } from "../core/settings";
import { MechModel, PLAYER_COLORS } from "../render/MechModel";
import type { CarouselItem, Showpiece, StatDef } from "./Carousel";

/** a loadout as a carousel piece: the whole mech with its weapons */
export function mechPiece(lo: Loadout): Showpiece {
  const c = chassis(lo.chassis);
  const m = new MechModel(c, lo, PLAYER_COLORS[0]);
  return {
    root: m.root,
    size: c.dims.height,
    center: c.dims.height * 0.55,
    setYaw: (y) => m.update({ x: 0, y: 0, z: 0, legYaw: y, torsoYaw: y, pitch: 0 }, 0, 0),
    dispose: () => m.dispose(),
  };
}

const dps = (lo: Loadout) => lo.weapons.reduce((s, id) => {
  const w = weaponOrNull(id);
  return s + (w && fires(w) ? sustainedDps(w) : 0);
}, 0);

const armour = (lo: Loadout) => HP_PARTS.reduce((s, k) => s + chassis(lo.chassis).hp[k], 0);

export const PRESET_STATS: StatDef[] = [
  { key: "armour", label: "Armour", max: 5700, better: "high" },
  { key: "speed", label: "Speed m/s", max: 45, better: "high" },
  { key: "dps", label: "DPS", max: 500, better: "high", fmt: (v) => v.toFixed(0) },
  { key: "mounts", label: "Hardpoints", max: 5, better: "high" },
];

/** the five saved presets as carousel items; the value is the slot index as a string */
export function presetItems(): CarouselItem<string>[] {
  return Array.from({ length: SLOT_COUNT }, (_, i) => {
    const lo = settings.slots[i];
    const c = chassis(lo.chassis);
    return {
      value: String(i),
      name: `${i + 1} · ${c.name}`,
      stats: { armour: armour(lo), speed: c.speed, dps: dps(lo), mounts: c.mounts.length },
      facts: [
        ["Weapons", lo.weapons.map((id) => weaponOrNull(id)?.name ?? "—").join(" · ")],
        ...(c.ability ? ([["Ability", c.ability.name]] as [string, string][]) : []),
      ],
    };
  });
}
