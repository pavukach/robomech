import { h } from "../core/dom";
import { GAME } from "../content/data";
import { mountActive, type ChassisDef } from "../content/mechs";
import { burstDps, clipDamage, falloff, fires, sustainedDps, weaponOrNull, type WeaponDef } from "../content/weapons";
import { MAX_ARMOUR } from "../sim/passives";

const NS = "http://www.w3.org/2000/svg";
const svgEl = (tag: string, attrs: Record<string, string | number>): SVGElement => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
};

/** what a mech brings to a fight with one weapon set out (docs/ui-design.md#loadout-summary) */
export interface SetSummary {
  /** the guns that fire, with their sustained DPS (passives included) */
  guns: { def: WeaponDef; dps: number }[];
  dps: number;
  burst: number;
  alpha: number;
  /** DPS against a target marked by an LKR (only with one) */
  marked: number | null;
  /** distances between which the total is at least `SWEET` of its peak */
  sweet: [number, number];
  torso: number;
  legs: number;
  /** barrier points */
  barrier: number;
  /** shield plate durability */
  plate: number;
  armour: number;
  speed: number;
  turn: number;
}

const SWEET = 0.8;

/** DPS of the set at a distance: every gun at its sustained rate times its falloff there */
const dpsAt = (guns: SetSummary["guns"], d: number) => guns.reduce((s, g) => s + (d <= g.def.range ? g.dps * falloff(g.def, d) : 0), 0);

export function summarise(c: ChassisDef, ids: (string | null)[], mode: number): SetSummary {
  const out = (i: number) => mountActive(c, i, mode);
  const defs = ids.map(weaponOrNull);
  const sum = { armour: 0, damage: 0, speed: 0, turn: 0, reload: 0 };
  let barrier = 0;
  let plate = 0;
  let mark = 1;
  defs.forEach((w, i) => {
    if (!w || !out(i)) return;
    for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += w.passive?.[k] ?? 0;
    if (w.kind === "barrier") barrier += w.clip;
    if (w.kind === "shield") plate += w.hp;
    if (w.mark) mark = Math.max(mark, w.mark.mul);
  });
  sum.armour = Math.min(MAX_ARMOUR, sum.armour);
  const dmg = 1 + sum.damage;
  const guns = defs.flatMap((w, i) => (w && out(i) && fires(w) ? [{ def: w, dps: sustainedDps(w, 1 + sum.reload) * dmg }] : []));
  const dps = guns.reduce((s, g) => s + g.dps, 0);

  // the sweet spot: sample the total, keep where it is within SWEET of the peak
  const xMax = Math.max(0, ...guns.map((g) => g.def.range));
  let peak = 0;
  for (let d = 0; d <= xMax; d += 1) peak = Math.max(peak, dpsAt(guns, d));
  let lo = -1;
  let hi = -1;
  for (let d = 0; d <= xMax; d += 1)
    if (dpsAt(guns, d) >= peak * SWEET) {
      if (lo < 0) lo = d;
      hi = d;
    }

  return {
    guns,
    dps,
    burst: guns.reduce((s, g) => s + burstDps(g.def) * dmg, 0),
    alpha: guns.reduce((s, g) => s + clipDamage(g.def) * dmg, 0),
    marked: mark > 1 ? dps * mark : null,
    sweet: [Math.max(0, lo), Math.max(0, hi)],
    torso: c.hp.torso / (1 - sum.armour * GAME.armourTorso) + barrier,
    legs: c.hp.legs / (1 - sum.armour),
    barrier,
    plate,
    armour: sum.armour,
    speed: c.speed * (1 + sum.speed),
    turn: (c.legTurnRate * (1 + sum.turn) * 180) / Math.PI,
  };
}

/** total DPS over distance, stacked by weapon in the weapon's own colour */
function chart(s: SetSummary): SVGSVGElement {
  const W = 320;
  const H = 130;
  const pad = { l: 34, r: 10, t: 10, b: 20 };
  const pw = W - pad.l - pad.r;
  const ph = H - pad.t - pad.b;
  const xMax = Math.ceil((Math.max(...s.guns.map((g) => g.def.range)) * 1.05) / 20) * 20;
  // the total has kinks at every weapon's optimal and max range and a cliff just past the latter
  const xs = new Set<number>();
  for (let i = 0; i <= 80; i++) xs.add((xMax / 80) * i);
  for (const g of s.guns) for (const d of [g.def.closeRange ?? 0, g.def.optimal, g.def.range, g.def.range + 0.01]) xs.add(Math.min(xMax, d));
  const pts = [...xs].sort((a, b) => a - b);
  const yMax = Math.max(...pts.map((d) => dpsAt(s.guns, d))) * 1.1 || 1;
  const X = (d: number) => pad.l + (d / xMax) * pw;
  const Y = (v: number) => pad.t + ph - (v / yMax) * ph;

  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, class: "dmg-curve" }) as SVGSVGElement;
  svg.append(svgEl("rect", { x: X(s.sweet[0]), y: pad.t, width: Math.max(1, X(s.sweet[1]) - X(s.sweet[0])), height: ph, class: "zone full" }));
  svg.append(svgEl("line", { x1: pad.l, y1: pad.t + ph, x2: W - pad.r, y2: pad.t + ph, class: "axis" }));
  svg.append(svgEl("line", { x1: pad.l, y1: pad.t, x2: pad.l, y2: pad.t + ph, class: "axis" }));
  for (let i = 0; i <= 4; i++) {
    const t = svgEl("text", { x: X((xMax / 4) * i), y: H - 6, class: "tick", "text-anchor": "middle" });
    t.textContent = String(Math.round((xMax / 4) * i));
    svg.append(t);
  }
  for (const v of [0, yMax / 1.1]) {
    const t = svgEl("text", { x: pad.l - 4, y: Y(v) + 3, class: "tick", "text-anchor": "end" });
    t.textContent = String(Math.round(v));
    svg.append(t);
  }

  // stacked layers: each gun between the running total before it and after it
  const below = pts.map(() => 0);
  for (const g of s.guns) {
    const top = pts.map((d, i) => below[i] + (d <= g.def.range ? g.dps * falloff(g.def, d) : 0));
    const up = pts.map((d, i) => `${i ? "L" : "M"} ${X(d)} ${Y(top[i])}`).join(" ");
    const down = pts.map((d, i) => `L ${X(pts[pts.length - 1 - i])} ${Y(below[pts.length - 1 - i])}`).join(" ");
    const layer = svgEl("path", { d: `${up} ${down} Z`, class: "layer", style: `fill:#${g.def.color.toString(16).padStart(6, "0")}` });
    svg.append(layer);
    top.forEach((v, i) => (below[i] = v));
  }
  svg.append(svgEl("path", { d: pts.map((d, i) => `${i ? "L" : "M"} ${X(d)} ${Y(below[i])}`).join(" "), class: "curve cur" }));
  return svg as SVGSVGElement;
}

const n0 = (v: number) => String(Math.round(v));

function row(label: string, value: string, hint?: string) {
  return h("div", { class: "sum-row", title: hint }, h("span", null, label), h("b", null, value));
}

/** one weapon set: stats, the DPS-over-distance graph and its legend */
export function summaryView(c: ChassisDef, ids: (string | null)[], mode: number, title?: string): HTMLElement {
  const s = summarise(c, ids, mode);
  const legend = new Map<string, { def: WeaponDef; n: number }>();
  for (const g of s.guns) legend.set(g.def.id, { def: g.def, n: (legend.get(g.def.id)?.n ?? 0) + 1 });
  return h(
    "div",
    { class: "sum" },
    title ? h("div", { class: "label sub" }, title) : null,
    row("DPS", n0(s.dps), "sustained: the whole clip, then the wait for the refill"),
    row("Burst DPS", n0(s.burst), "while the clips last"),
    row("Clip damage", n0(s.alpha), "everything in the clips, at full strength"),
    s.marked ? row("DPS marked", n0(s.marked), "against a target marked by your designator") : null,
    s.guns.length ? row("Best range", `${n0(s.sweet[0])}–${n0(s.sweet[1])} m`, "where the total is within a fifth of its peak") : null,
    row("Torso", n0(s.torso), "torso HP with armour and barrier counted"),
    row("Legs", n0(s.legs)),
    s.plate ? row("Shield plates", n0(s.plate)) : null,
    row("Speed", `${s.speed.toFixed(1)} m/s`),
    row("Turn", `${n0(s.turn)}°/s`),
    s.guns.length ? chart(s) : null,
    s.guns.length
      ? h(
          "div",
          { class: "sum-legend" },
          ...[...legend.values()].map(({ def, n }) =>
            h("span", null, h("i", { style: `background:#${def.color.toString(16).padStart(6, "0")}` }), `${n > 1 ? `${n}× ` : ""}${def.name}`),
          ),
        )
      : null,
  );
}
