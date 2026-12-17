import { falloff, type WeaponDef } from "../content/weapons";

const NS = "http://www.w3.org/2000/svg";

function el(tag: string, attrs: Record<string, string | number>, text?: string): SVGElement {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

const shot = (w: WeaponDef) => w.damage * w.pellets;

/**
 * Damage per shot over distance, straight from the weapon's falloff(): a launcher's deadzone (nothing), optional near-range
 * ramp, full damage, linear falloff to the max-range multiplier, nothing beyond (the shot ends).
 * The equipped weapon (if different) is drawn as a dashed reference.
 */
export function damageCurve(w: WeaponDef, ref: WeaponDef | null): SVGSVGElement {
  const W = 320;
  const H = 150;
  const pad = { l: 34, r: 10, t: 14, b: 22 };
  const pw = W - pad.l - pad.r;
  const ph = H - pad.t - pad.b;
  const xMax = Math.ceil((Math.max(w.range, ref?.range ?? 0) * 1.15) / 20) * 20;
  const yMax = Math.max(shot(w), ref ? shot(ref) : 0) * 1.15;
  const X = (d: number) => pad.l + (d / xMax) * pw;
  const Y = (v: number) => pad.t + ph - (v / yMax) * ph;

  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, class: "dmg-curve" }) as SVGSVGElement;

  // zones for the candidate weapon
  const dead = w.lock?.min ?? 0;
  const near = Math.max(dead, w.closeRange ?? 0);
  const zone = (a: number, b: number, cls: string) => b > a && svg.append(el("rect", { x: X(a), y: pad.t, width: X(b) - X(a), height: ph, class: `zone ${cls}` }));
  zone(0, dead, "none");
  zone(dead, w.closeRange ?? 0, "falloff");
  zone(near, w.optimal, "full");
  zone(w.optimal, w.range, "falloff");
  zone(w.range, xMax, "none");

  // axes + ticks
  svg.append(el("line", { x1: pad.l, y1: pad.t + ph, x2: W - pad.r, y2: pad.t + ph, class: "axis" }));
  svg.append(el("line", { x1: pad.l, y1: pad.t, x2: pad.l, y2: pad.t + ph, class: "axis" }));
  for (let i = 0; i <= 4; i++) {
    const d = (xMax / 4) * i;
    svg.append(el("text", { x: X(d), y: H - 6, class: "tick", "text-anchor": "middle" }, `${Math.round(d)}`));
  }
  svg.append(el("text", { x: pad.l - 4, y: Y(shot(w)) + 3, class: "tick", "text-anchor": "end" }, `${Math.round(shot(w))}`));
  svg.append(el("text", { x: pad.l - 4, y: Y(0) + 3, class: "tick", "text-anchor": "end" }, "0"));

  const path = (x: WeaponDef) => {
    const d = shot(x);
    const pts: string[] = [];
    // sample densely; the curve is piecewise linear with kinks only at closeRange / optimal / range
    const dz = x.lock?.min ?? 0;
    const kinks = [...(dz ? [0, dz - 1e-6] : []), dz, Math.max(dz, x.closeRange ?? 0), x.optimal, Math.max(0, x.range - 1e-6)];
    for (const k of kinks) pts.push(`${pts.length ? "L" : "M"} ${X(k)} ${Y(d * falloff(x, k))}`);
    pts.push(`L ${X(x.range)} ${Y(d * falloff(x, x.range))}`, `L ${X(x.range)} ${Y(0)}`, `L ${X(xMax)} ${Y(0)}`);
    return pts.join(" ");
  };
  if (ref && ref.id !== w.id) svg.append(el("path", { d: path(ref), class: "curve ref" }));
  svg.append(el("path", { d: path(w), class: "curve cur" }));

  // range markers (OPT and MAX coincide for weapons without falloff or with a hard cutoff)
  const marks: [number, string][] = [
    ...(dead ? [[dead, "MIN"] as [number, string]] : []),
    ...(w.optimal === w.range ? [[w.range, "MAX"] as [number, string]] : [[w.optimal, "OPT"], [w.range, "MAX"]] as [number, string][]),
  ];
  for (const [d, label] of marks) {
    svg.append(el("line", { x1: X(d), y1: pad.t, x2: X(d), y2: pad.t + ph, class: "marker" }));
    svg.append(el("text", { x: X(d) + 3, y: pad.t + 9, class: "marker-label", ...(X(d) > W - 70 ? { "text-anchor": "end", dx: -6 } : {}) }, `${label} ${d}`));
  }
  return svg;
}
