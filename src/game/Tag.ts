import * as THREE from "three";
import { h } from "../core/dom";

/** HP level for colouring: the same thresholds as the HUD diagram squares */
export function level(f: number): string {
  return f <= 0 ? "dead" : f < 0.35 ? "crit" : f < 0.7 ? "warn" : "ok";
}

/** tags are drawn out to this distance (m), shrinking from SHRINK_FROM down to MIN_SCALE at the far end */
const TAG_FAR = 700;
const SHRINK_FROM = 120;
const MIN_SCALE = 0.55;

const v = new THREE.Vector3();

/** screen px of a world point, or null when it is behind the camera */
function toScreen(p: THREE.Vector3, camera: THREE.Camera, w: number, hgt: number): [number, number] | null {
  v.copy(p).project(camera);
  if (v.z > 1) return null;
  return [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * hgt];
}

/** a target tag over a mech or NPC: name (+ effect labels), a thin HP bar with a `cur/max` readout, and a chevron pointing down at it */
export class Tag {
  readonly el: HTMLElement;
  private fx = h("span", { class: "tag-fx" });
  /** a green cross while the pilot self-repairs */
  private rep = h("i", { class: "tag-rep hidden" });
  private fill = h("i", { class: "tag-fill" });
  private val = h("span", { class: "tag-v" });
  private last = "";

  constructor(parent: HTMLElement, name: string, side: "enemy" | "friend") {
    this.el = h(
      "div",
      { class: `tag ${side}` },
      h("div", { class: "tag-box" }, h("div", { class: "tag-head" }, this.rep, h("span", { class: "tag-name" }, name), this.fx), h("div", { class: "tag-hp" }, h("div", { class: "tag-bar" }, this.fill), this.val)),
      h("i", { class: "tag-chev" }),
    );
    this.el.style.display = "none";
    parent.append(this.el);
  }

  /** HP, effect labels (e.g. "SLOW MARK") and the repair cross; the DOM is touched only on change */
  set(cur: number, max: number, fx = "", repair = false) {
    const c = Math.max(0, Math.ceil(cur));
    const key = `${c}/${max} ${fx} ${repair}`;
    if (key === this.last) return;
    this.last = key;
    const f = max > 0 ? Math.min(1, c / max) : 0;
    this.fill.style.width = `${Math.round(f * 100)}%`;
    this.el.dataset.level = level(f);
    this.val.textContent = `${c}/${max}`;
    this.fx.textContent = fx;
    this.rep.classList.toggle("hidden", !repair);
  }

  /** `anchor`: the world point the chevron points at (just over the model); hidden when `show` is off, behind the camera or too far */
  place(anchor: THREE.Vector3, camera: THREE.Camera, w: number, hgt: number, show = true) {
    const dist = camera.position.distanceTo(anchor);
    const s = show && dist <= TAG_FAR ? toScreen(anchor, camera, w, hgt) : null;
    if (!s) {
      this.hide();
      return;
    }
    const k = Math.max(MIN_SCALE, Math.min(1, 1 - ((dist - SHRINK_FROM) / (TAG_FAR - SHRINK_FROM)) * (1 - MIN_SCALE)));
    if (this.el.style.display) this.el.style.display = "";
    this.el.style.transform = `translate(${s[0].toFixed(1)}px,${s[1].toFixed(1)}px) translate(-50%,-100%) scale(${k.toFixed(3)})`;
  }

  hide() {
    if (this.el.style.display !== "none") this.el.style.display = "none";
  }

  remove() {
    this.el.remove();
  }
}

/** merge hits on the same target closer together than this (s) into one number */
const MERGE = 0.6;
/** a number stays this long after its last hit, the last FADE of it fading out (s) */
const HOLD = 1;
const FADE = 0.35;
/** how far it rises over its life (px) */
const RISE = 22;

interface Num {
  el: HTMLElement;
  key: number;
  pos: THREE.Vector3;
  sum: number;
  /** since the first hit / since the last hit (s) */
  age: number;
  since: number;
}

/** damage numbers at the hit, on the target: rapid hits on one target add up into one growing number */
export class DamageNumbers {
  private nums: Num[] = [];

  constructor(private parent: HTMLElement) {}

  /** `key` tells targets apart (pilot id, or -1 - NPC id) */
  add(dmg: number, killed: boolean, at: [number, number, number], key: number) {
    let n = this.nums.find((m) => m.key === key && m.since < MERGE && !m.el.classList.contains("kill"));
    if (n) {
      n.sum += dmg;
      n.since = 0;
      n.pos.lerp(v.set(at[0], at[1], at[2]), 0.3); // follow the target a little without jumping with every pellet
    } else {
      n = { el: h("div", { class: "dmg-num" }), key, pos: new THREE.Vector3(at[0], at[1], at[2]), sum: dmg, age: 0, since: 0 };
      this.parent.append(n.el);
      this.nums.push(n);
    }
    n.el.textContent = String(Math.round(n.sum));
    if (killed) n.el.classList.add("kill");
  }

  update(dt: number, camera: THREE.Camera, w: number, hgt: number) {
    for (let i = this.nums.length - 1; i >= 0; i--) {
      const n = this.nums[i];
      n.age += dt;
      n.since += dt;
      if (n.since > HOLD) {
        n.el.remove();
        this.nums.splice(i, 1);
        continue;
      }
      const s = toScreen(n.pos, camera, w, hgt);
      if (!s) {
        n.el.style.display = "none";
        continue;
      }
      n.el.style.display = "";
      n.el.style.opacity = String(Math.min(1, (HOLD - n.since) / FADE));
      n.el.style.transform = `translate(${s[0].toFixed(1)}px,${(s[1] - Math.min(1, n.age / HOLD) * RISE).toFixed(1)}px) translate(-50%,-100%)`;
    }
  }

  dispose() {
    for (const n of this.nums) n.el.remove();
    this.nums = [];
  }
}
