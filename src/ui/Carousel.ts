import * as THREE from "three";
import { h } from "../core/dom";
import { Spinner } from "../render/Spinner";

export interface StatDef {
  key: string;
  label: string;
  /** bar scale (value at full bar) */
  max: number;
  better: "high" | "low";
  fmt?: (v: number) => string;
}

export interface CarouselItem<T> {
  value: T;
  name: string;
  tag?: { text: string; cls: string };
  /** numeric stats by StatDef key; null = not applicable */
  stats: Record<string, number | null>;
  /** non-numeric facts */
  facts?: [string, string][];
  /** can be looked at but not picked: the reason, e.g. "Incompatible" */
  disabled?: string;
  /** what the pick button says (default "Equip") */
  action?: string;
}

/** A 3D model shown in the carousel. */
export interface Showpiece {
  root: THREE.Object3D;
  /** characteristic size used for framing */
  size: number;
  /** vertical centre of the model */
  center: number;
  setYaw(yaw: number): void;
  dispose(): void;
}

export interface CarouselOpts<T> {
  title: string;
  items: CarouselItem<T>[];
  index: number;
  equipped: CarouselItem<T> | null;
  stats: StatDef[];
  build: (v: T) => Showpiece;
  /** optional extra graphic in the stats panel (candidate, equipped) */
  chart?: (v: T, equipped: T | null) => Element | null;
  /** turntable angle to start from, to show another side first */
  yaw?: number;
  onPick: (v: T) => void;
  onClose?: () => void;
}

const fmtDefault = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

/** Stat table with value, difference vs. a reference, and a bar showing both. */
export function statTable(defs: StatDef[], cur: Record<string, number | null>, ref: Record<string, number | null> | null): HTMLElement {
  return h(
    "div",
    { class: "stats" },
    ...defs.map((d) => {
      const v = cur[d.key];
      const r = ref ? ref[d.key] : null;
      const fmt = d.fmt ?? fmtDefault;
      const vv = v ?? 0;
      const rr = r ?? vv;
      const delta = ref && r !== null && v !== null ? vv - r : 0;
      const improves = d.better === "high" ? delta > 0 : delta < 0;
      const diffCls = Math.abs(delta) < 1e-6 ? "" : improves ? "up" : "down";
      const pct = (x: number) => `${Math.max(0, Math.min(100, (x / d.max) * 100))}%`;
      const lo = Math.min(vv, rr);
      const hi = Math.max(vv, rr);
      return h(
        "div",
        { class: "stat-row" },
        h("span", { class: "stat-label" }, d.label),
        h("span", { class: "stat-val" }, v === null ? "—" : fmt(vv)),
        h("span", { class: `stat-diff ${diffCls}` }, ref && Math.abs(delta) > 1e-6 ? `${delta > 0 ? "+" : "−"}${fmt(Math.abs(delta))}` : ""),
        h(
          "div",
          { class: "stat-bar" },
          h("div", { class: "seg base", style: `width:${pct(lo)}` }),
          hi > lo ? h("div", { class: `seg delta ${diffCls}`, style: `left:${pct(lo)};width:calc(${pct(hi)} - ${pct(lo)})` }) : null,
        ),
      );
    }),
  );
}

const SIDE_SCALE = 0.75;

/**
 * Full-screen carousel: candidate in the centre (rotatable), previous / next
 * smaller at the sides, stats panel below. The owner must call
 * update(dt) every frame.
 */
export class CarouselOverlay<T> {
  private el: HTMLElement;
  private stage: HTMLElement;
  private canvas = h("canvas", { class: "car-canvas" });
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1, 0.1, 400);
  private rail = new THREE.Group();
  private spinner: Spinner;
  private pieces: { piece: Showpiece; holder: THREE.Group; side: number }[] = [];
  private idx: number;
  private slide = 0;
  private spacing = 8;
  private camSize = 0;
  private camCenter = 0;
  private headEl = h("div", { class: "car-head" });
  private statsEl = h("div", { class: "car-stats panel" });
  private stripEl = h("div", { class: "car-strip" });
  private pickBtn = h("button", { class: "btn primary", onclick: () => this.pick() }, "Equip");
  private closed = false;
  private onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowLeft" || e.key === "a") this.go(-1);
    else if (e.key === "ArrowRight" || e.key === "d") this.go(1);
    else if (e.key === "Enter") this.pick();
    else if (e.key === "Escape") this.close();
    else return;
    e.preventDefault();
  };

  constructor(
    parent: HTMLElement,
    private o: CarouselOpts<T>,
  ) {
    this.idx = Math.max(0, Math.min(o.items.length - 1, o.index));
    this.stage = h(
      "div",
      { class: "car-stage" },
      this.canvas,
      h("button", { class: "btn car-arrow left", onclick: () => this.go(-1) }, "◀"),
      h("button", { class: "btn car-arrow right", onclick: () => this.go(1) }, "▶"),
    );
    this.el = h(
      "div",
      { class: "screen car-overlay" },
      h("div", { class: "car-title-row" }, h("span", { class: "label" }, o.title), this.headEl),
      this.stage,
      this.statsEl,
      h(
        "div",
        { class: "car-foot" },
        this.stripEl,
        h("button", { class: "btn", onclick: () => this.close() }, "Cancel"),
        this.pickBtn,
      ),
    );
    parent.append(this.el);

    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, alpha: true, antialias: true });
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene.add(new THREE.HemisphereLight(0xd8d4c4, 0x1a1712, 1.1));
    const key = new THREE.DirectionalLight(0xffe2c0, 2.2);
    key.position.set(8, 14, 12);
    const rim = new THREE.DirectionalLight(0xb8c2c8, 0.9);
    rim.position.set(-10, 6, -8);
    this.scene.add(key, rim, this.rail);

    // drag rotates the centre model; a plain click on a side navigates
    this.spinner = new Spinner(this.canvas, 0.35, o.yaw ?? 0.5);
    this.canvas.addEventListener("pointerup", (e) => {
      if (this.spinner.dragged) return;
      const r = this.canvas.getBoundingClientRect();
      const fx = (e.clientX - r.left) / r.width;
      if (fx < 0.3) this.go(-1);
      else if (fx > 0.7) this.go(1);
    });
    window.addEventListener("keydown", this.onKey);
    this.rebuild();
  }

  private at(i: number) {
    const n = this.o.items.length;
    return this.o.items[((i % n) + n) % n];
  }

  private rebuild() {
    for (const p of this.pieces) p.piece.dispose();
    this.pieces = [];
    const n = this.o.items.length;
    const sides = n >= 3 ? [-1, 0, 1] : n === 2 ? [0, 1] : [0];
    for (const side of sides) {
      const piece = this.o.build(this.at(this.idx + side).value);
      const holder = new THREE.Group();
      holder.add(piece.root);
      this.rail.add(holder);
      this.pieces.push({ piece, holder, side });
    }
    const c = this.pieces.find((p) => p.side === 0)!.piece;
    this.spacing = c.size * 1.7;
    if (!this.camSize) {
      this.camSize = c.size;
      this.camCenter = c.center;
    }
    this.renderInfo();
  }

  private renderInfo() {
    const it = this.at(this.idx);
    const eq = this.o.equipped;
    const isEq = !!eq && it.name === eq.name;
    this.headEl.replaceChildren(
      h("b", null, it.name),
      it.tag ? h("span", { class: `badge ${it.tag.cls}` }, it.tag.text) : h("span", null),
      isEq ? h("span", { class: "lamp on" }, "Equipped") : it.disabled ? h("span", { class: "lamp warn" }, it.disabled) : h("span", null),
      h("span", { class: "car-count mono" }, `${this.idx + 1}/${this.o.items.length}`),
    );
    const ref = eq && !isEq ? eq.stats : null;
    this.pickBtn.disabled = !!it.disabled;
    this.pickBtn.textContent = it.disabled ?? it.action ?? "Equip";
    // only the stats this item has: a shield has no damage row to compare
    const defs = this.o.stats.filter((d) => it.stats[d.key] !== null && it.stats[d.key] !== undefined);
    const half = Math.ceil(defs.length / 2);
    const chart = this.o.chart?.(it.value, eq?.value ?? null) ?? null;
    const left = h("div", null, statTable(defs.slice(0, half), it.stats, ref));
    if (it.facts?.length) left.append(h("div", { class: "facts" }, ...it.facts.map(([k, v]) => h("div", null, h("span", { class: "stat-label" }, k), h("span", null, v)))));
    const cols = h("div", { class: `car-stats-cols ${chart ? "with-chart" : ""}` }, left, statTable(defs.slice(half), it.stats, ref));
    if (chart) cols.append(h("div", { class: "chart" }, h("div", { class: "stat-label" }, "Damage / distance m"), chart as unknown as Node));
    this.statsEl.replaceChildren(cols);
    this.stripEl.replaceChildren(
      ...this.o.items.map((x, i) =>
        h(
          "button",
          {
            class: `chip ${i === this.idx ? "sel" : ""} ${eq && x.name === eq.name ? "eq" : ""} ${x.disabled ? "dis" : ""}`,
            onclick: () => {
              const d = i - this.idx;
              if (d) this.go(d);
            },
          },
          x.name,
        ),
      ),
    );
  }

  private go(d: number) {
    const n = this.o.items.length;
    this.idx = (((this.idx + d) % n) + n) % n;
    this.slide = Math.sign(d) * this.spacing;
    this.rebuild();
  }

  private pick() {
    const it = this.at(this.idx);
    if (it.disabled) return;
    const v = it.value;
    this.teardown();
    this.o.onPick(v);
  }

  close() {
    if (this.closed) return;
    this.teardown();
    this.o.onClose?.();
  }

  private teardown() {
    this.closed = true;
    window.removeEventListener("keydown", this.onKey);
    this.spinner.dispose();
    for (const p of this.pieces) p.piece.dispose();
    this.pieces = [];
    this.renderer.dispose();
    this.el.remove();
  }

  get isOpen() {
    return !this.closed;
  }

  update(dt: number) {
    if (this.closed) return;
    const w = this.stage.clientWidth;
    const hgt = this.stage.clientHeight;
    if (!w || !hgt) return;
    const size = this.renderer.getSize(new THREE.Vector2());
    if (size.x !== w || size.y !== hgt) {
      this.renderer.setSize(w, hgt, false);
      this.camera.aspect = w / hgt;
      this.camera.updateProjectionMatrix();
    }
    this.spinner.update(dt);
    this.slide *= Math.exp(-dt * 10);
    if (Math.abs(this.slide) < 0.01) this.slide = 0;
    this.rail.position.x = this.slide;

    const center = this.pieces.find((p) => p.side === 0)?.piece;
    if (center) {
      const k = Math.min(1, dt * 6);
      this.camSize += (center.size - this.camSize) * k;
      this.camCenter += (center.center - this.camCenter) * k;
    }
    for (const p of this.pieces) {
      // sides sit further back so the centre dominates
      p.holder.position.set(p.side * this.spacing, 0, p.side ? -this.spacing * 0.45 : 0);
      p.holder.scale.setScalar(p.side ? SIDE_SCALE : 1);
      p.piece.setYaw(p.side ? 0.6 - p.side * 0.5 : this.spinner.yaw);
    }
    const d = this.camSize * 2.3 + 2;
    this.camera.position.set(0, this.camCenter + this.camSize * 0.25, d);
    this.camera.lookAt(0, this.camCenter, 0);
    this.renderer.render(this.scene, this.camera);
  }
}
