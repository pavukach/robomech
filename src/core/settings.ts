import { sanitizeLoadout, type Loadout } from "../content/loadout";

const KEY = "robomech.settings.v2";
const OLD_KEY = "robomech.settings.v1";

export const SLOT_COUNT = 5;

export interface Settings {
  name: string;
  sensitivity: number; // 0.2 .. 3
  invertY: boolean;
  /** swap the fire buttons: by default LMB (the big touch button) fires every weapon and RMB only the active group; swapped, the reverse */
  swapFire: boolean;
  /** render tier: auto picks low on touch devices and weak CPUs (src/core/quality.ts) */
  quality: "auto" | "low" | "high";
  /** the tutorial was offered (and answered, either way): it is not offered again */
  tutorial: boolean;
  selectedSlot: number;
  slots: Loadout[];
}

const DEFAULT_SLOTS: Partial<Loadout>[] = [
  { chassis: "wisp", weapons: ["smg", "smg", "cooker"] },
  { chassis: "bastion", weapons: ["vulkan-l", "pnch", "sling", "sling"] },
  { chassis: "goliath", weapons: ["pnch-s", "vulkan-h", "salvo", "salvo", "smg"] },
  { chassis: "wisp", weapons: ["laser", "seer-s", "laser-mx"] },
  { chassis: "bastion", weapons: ["cooker", "seer-m", "seer-s", "smg"] },
];

function defaults(): Settings {
  return {
    name: "Pilot" + Math.floor(Math.random() * 900 + 100),
    sensitivity: 1,
    invertY: false,
    swapFire: false,
    quality: "auto",
    tutorial: false,
    selectedSlot: 0,
    slots: DEFAULT_SLOTS.map((s) => sanitizeLoadout(s)),
  };
}

function load(): Settings {
  const d = defaults();
  try {
    let raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (!raw) {
      // migrate v1: per-chassis loadouts become the first slots
      const old = JSON.parse(localStorage.getItem(OLD_KEY) ?? "null");
      if (!old) return d;
      const migrated = Object.values(old.loadouts ?? {}) as Loadout[];
      raw = { ...old, slots: [...migrated, ...d.slots.slice(migrated.length)] };
    }
    const s: Settings = { ...d, ...raw };
    s.name = String(s.name || d.name).slice(0, 16);
    s.sensitivity = Math.min(3, Math.max(0.2, Number(s.sensitivity) || 1));
    s.invertY = !!s.invertY;
    s.swapFire = !!s.swapFire;
    s.tutorial = !!s.tutorial;
    if (!["auto", "low", "high"].includes(s.quality)) s.quality = "auto";
    s.slots = Array.from({ length: SLOT_COUNT }, (_, i) => sanitizeLoadout(Array.isArray(raw.slots) && raw.slots[i] ? raw.slots[i] : d.slots[i]));
    s.selectedSlot = Math.max(0, Math.min(SLOT_COUNT - 1, Math.floor(Number(s.selectedSlot) || 0)));
    return s;
  } catch {
    return d;
  }
}

export const settings: Settings = load();

export function saveSettings(): void {
  localStorage.setItem(KEY, JSON.stringify(settings));
}

export function currentLoadout(): Loadout {
  return settings.slots[settings.selectedSlot];
}
