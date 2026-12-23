import * as THREE from "three";
import { h } from "../core/dom";
import { Spinner } from "../render/Spinner";
import { CHASSIS, chassis } from "../content/mechs";
import type { Loadout } from "../content/loadout";
import { saveSettings, settings, SLOT_COUNT } from "../core/settings";
import { dressed } from "../core/wardrobe";
import { MechModel, PLAYER_COLORS } from "../render/MechModel";
import type { Showpiece } from "./Carousel";

/** a loadout as a carousel piece: the whole mech with its weapons, in what the pilot has it wear (or `lo.skin`, to try something on) */
export function mechPiece(raw: Loadout): Showpiece {
  const lo = raw.skin ? raw : dressed(raw);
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

const slotName = (i: number) => `${i + 1} · ${chassis(settings.slots[i].chassis).name}`;
const SIDE_SCALE = 0.72;

/** offset of slot `i` from the selected one, in -SLOT_COUNT/2 .. SLOT_COUNT/2 */
const sideOf = (i: number) => {
  const d = (((i - settings.selectedSlot) % SLOT_COUNT) + SLOT_COUNT) % SLOT_COUNT;
  return d > SLOT_COUNT / 2 ? d - SLOT_COUNT : d;
};

interface RailPiece {
  piece: Showpiece;
  holder: THREE.Group;
  /** the loadout it was built from, to rebuild only what changed */
  key: string;
  /** where it is now, in places from the middle (eased towards sideOf) */
  pos: number;
}

/**
 * Preset choice: the selected preset's mech in the middle with the previous and next beside it, smaller and set back,
 * and a row with every preset's name. Every preset's mech is built and sits on a rail: moving the selection slides
 * them along it like a carousel (one leaving shrinks away past the side, one arriving grows in); none is rebuilt.
 * There is no screen for it: the hangar and the redeploy panel just have it. `group` goes into a 3D scene,
 * `el` (arrows and the name chips, left / right keys) into the page. Picking saves the selection.
 */
export class PresetRail {
  readonly group = new THREE.Group();
  readonly el: HTMLElement;
  private pieces: RailPiece[] = [];
  /** framing, the same for every preset (sized for the tallest chassis), so the view and podium never change */
  readonly size = Math.max(...CHASSIS.map((c) => c.dims.height));
  readonly center = this.size * 0.55;
  private spacing = this.size * 1.25;
  /** world x of the middle mech */
  offset = 0;
  /** the arrow keys move the selection (off while something else is on top) */
  keys = true;
  private onKey = (e: KeyboardEvent) => {
    if (!this.keys) return;
    if (e.key === "ArrowLeft") this.go(-1);
    else if (e.key === "ArrowRight") this.go(1);
    else return;
    e.preventDefault();
  };

  constructor(private onChange?: () => void) {
    this.el = h("div", { class: "preset-rail" });
    window.addEventListener("keydown", this.onKey);
    this.refresh();
  }

  /** (re)build the models whose preset changed, and the labels */
  refresh() {
    for (let i = 0; i < SLOT_COUNT; i++) {
      const lo = dressed(settings.slots[i]);
      const key = JSON.stringify(lo);
      const old = this.pieces[i];
      if (old?.key === key) continue;
      old?.piece.dispose();
      old?.holder.removeFromParent();
      const piece = mechPiece(lo);
      const holder = new THREE.Group();
      holder.add(piece.root);
      this.group.add(holder);
      this.pieces[i] = { piece, holder, key, pos: old?.pos ?? sideOf(i) };
    }
    this.el.replaceChildren(
      h("button", { class: "btn rail-btn", onclick: () => this.go(-1) }, "◀"),
      ...Array.from({ length: SLOT_COUNT }, (_, i) =>
        h("button", { class: `chip rail-chip ${i === settings.selectedSlot ? "sel" : ""}`, onclick: () => this.go(sideOf(i)) }, slotName(i)),
      ),
      h("button", { class: "btn rail-btn", onclick: () => this.go(1) }, "▶"),
    );
  }

  /** move the selection `d` places; the mechs slide (one leaving past an end comes in at the other) */
  go(d: number) {
    if (!d) return;
    settings.selectedSlot = (((settings.selectedSlot + d) % SLOT_COUNT) + SLOT_COUNT) % SLOT_COUNT;
    saveSettings();
    this.pieces.forEach((p, i) => {
      const want = sideOf(i);
      if (Math.abs(want - p.pos) > SLOT_COUNT / 2) p.pos += Math.sign(want - p.pos) * SLOT_COUNT;
    });
    this.refresh();
    this.onChange?.();
  }

  /** `yaw`: the middle mech's turntable angle */
  update(dt: number, yaw: number) {
    this.group.position.x = this.offset;
    const k = Math.min(1, dt * 8);
    this.pieces.forEach((p, i) => {
      p.pos += (sideOf(i) - p.pos) * k;
      const a = Math.abs(p.pos);
      const side = Math.sign(p.pos);
      // only the middle and its two neighbours show: the neighbours smaller and set back, and one moving past them
      // keeps going outward while it shrinks away (or grows in, arriving)
      p.holder.position.set(p.pos * this.spacing, 0, -Math.min(1, a) * this.spacing * 0.4);
      const s = a <= 1 ? 1 + (SIDE_SCALE - 1) * a : SIDE_SCALE * Math.max(0, 2 - a);
      p.holder.scale.setScalar(Math.max(1e-3, s));
      p.holder.visible = a < 1.98;
      // the middle one spins with the turntable, the others face it
      const rest = 0.6 - side * 0.5;
      const f = Math.min(1, a);
      p.piece.setYaw(yaw + Math.atan2(Math.sin(rest - yaw), Math.cos(rest - yaw)) * f);
    });
  }

  dispose() {
    window.removeEventListener("keydown", this.onKey);
    for (const p of this.pieces) p.piece.dispose();
    this.pieces = [];
    this.group.removeFromParent();
  }
}

/** a small 3D view of a PresetRail on its own canvas, for panels over the game (the redeploy panel) */
export class PresetStage {
  readonly el: HTMLElement;
  readonly rail: PresetRail;
  private canvas = h("canvas", { class: "car-canvas" });
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1, 0.1, 400);
  private spinner: Spinner;
  private view: HTMLElement;

  constructor() {
    this.rail = new PresetRail();
    this.view = h("div", { class: "stage-view" }, this.canvas);
    this.el = h("div", { class: "preset-stage" }, this.view, this.rail.el);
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
    this.scene.add(key, rim, this.rail.group);
    this.spinner = new Spinner(this.canvas, 0.35, 0.5);
  }

  update(dt: number) {
    const w = this.view.clientWidth;
    const hgt = this.view.clientHeight;
    if (!w || !hgt) return;
    const size = this.renderer.getSize(new THREE.Vector2());
    if (size.x !== w || size.y !== hgt) {
      this.renderer.setSize(w, hgt, false);
      this.camera.aspect = w / hgt;
      this.camera.updateProjectionMatrix();
    }
    this.spinner.update(dt);
    this.rail.update(dt, this.spinner.yaw);
    const r = this.rail;
    this.camera.position.set(0, r.center + r.size * 0.25, r.size * 2.3 + 2);
    this.camera.lookAt(0, r.center, 0);
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.spinner.dispose();
    this.rail.dispose();
    this.renderer.dispose();
    this.el.remove();
  }
}
