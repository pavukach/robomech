/**
 * The pilot's credits, what they bought and what each chassis wears, in localStorage (docs/cosmetics.md). Every change
 * re-reads the storage first, so two open tabs don't undo each other's purchases.
 */
import { itemAt, priceAt, sanitizeSkin, START_CREDITS, type Place, type Skin } from "../content/cosmetics";
import { CHASSIS } from "../content/mechs";
import type { Loadout } from "../content/loadout";

const KEY = "robomech.wardrobe.v1";

interface Wardrobe {
  credits: number;
  /** `<chassis>/<place>/<item>` */
  owned: string[];
  /** by chassis id */
  skins: Record<string, Skin>;
}

const key = (chassisId: string, p: Place, item: string) => `${chassisId}/${p.id}/${item}`;

function load(): Wardrobe {
  const w: Wardrobe = { credits: START_CREDITS, owned: [], skins: {} };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Wardrobe> | null;
    if (!raw) return w;
    if (Number.isFinite(raw.credits)) w.credits = Math.max(0, Math.floor(raw.credits!));
    if (Array.isArray(raw.owned)) w.owned = raw.owned.filter((x) => typeof x === "string");
    for (const c of CHASSIS) {
      const s = sanitizeSkin(c.id, raw.skins?.[c.id]);
      if (s) w.skins[c.id] = s;
    }
  } catch {
    /* unreadable: start over */
  }
  return w;
}

let w = load();

function change(fn: () => void) {
  w = load();
  fn();
  localStorage.setItem(KEY, JSON.stringify(w));
}

export const credits = (): number => w.credits;
export const skinOf = (chassisId: string): Skin | undefined => w.skins[chassisId];
export const owns = (chassisId: string, p: Place, item: string): boolean => w.owned.includes(key(chassisId, p, item));

export function earn(n: number): void {
  if (n > 0) change(() => (w.credits += n));
}

/** put an item on (null: take it off), buying it first if it is new; false if there is not enough credit */
export function wear(chassisId: string, p: Place, item: string | null): boolean {
  let ok = true;
  change(() => {
    const skin: Skin = { ...w.skins[chassisId] };
    if (item === null) delete skin[p.id];
    else {
      const def = itemAt(p, item);
      if (!def) return void (ok = false);
      if (!owns(chassisId, p, item)) {
        const price = priceAt(p, def);
        if (price > w.credits) return void (ok = false);
        w.credits -= price;
        w.owned.push(key(chassisId, p, item));
      }
      skin[p.id] = item;
    }
    w.skins[chassisId] = skin;
  });
  return ok;
}

/** the loadout as this pilot fields it: with what its chassis wears */
export function dressed(lo: Loadout): Loadout {
  const { skin: _old, ...rest } = lo;
  const skin = sanitizeSkin(lo.chassis, skinOf(lo.chassis));
  return skin ? { ...rest, skin } : rest;
}
