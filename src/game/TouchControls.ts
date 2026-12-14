import { GAME } from "../content/data";
import { h } from "../core/dom";
import { settings } from "../core/settings";
import type { Input } from "./Input";

const STICK_R = 54; // px of drag for full deflection
const DEAD = 0.12;

/**
 * On-screen controls, drawn over the HUD while playing:
 * left half = floating move stick, right half = drag to look,
 * buttons for fire (active group / all groups), ability, reload, fire groups, scores and menu.
 */
export class TouchControls {
  root: HTMLElement;
  private base = h("div", { class: "tc-stick" }, h("i"));
  private knob = this.base.firstElementChild as HTMLElement;
  private fireA = h("button", { class: "tc-btn tc-fire" });
  private fireB = h("button", { class: "tc-btn tc-fire2" });
  private groups: HTMLElement[] = [];
  private jump!: HTMLElement;
  private board = false;
  private stickId = -1;
  private lookId = -1;
  private ox = 0;
  private oy = 0;
  private lx = 0;
  private ly = 0;

  constructor(
    parent: HTMLElement,
    private input: Input,
    ability: string | null,
    onMenu: () => void,
  ) {
    const zone = h("div", { class: "tc-zone" });
    zone.addEventListener("pointerdown", (e) => this.zoneDown(e, zone));
    zone.addEventListener("pointermove", (e) => this.zoneMove(e));
    zone.addEventListener("pointerup", (e) => this.zoneUp(e));
    zone.addEventListener("pointercancel", (e) => this.zoneUp(e));

    const hold = (el: HTMLElement, down: () => void, up: () => void) => {
      let id = -1;
      el.addEventListener("pointerdown", (e) => {
        if (id >= 0) return;
        id = e.pointerId;
        el.setPointerCapture(id);
        el.classList.add("on");
        down();
      });
      const end = (e: PointerEvent) => {
        if (e.pointerId !== id) return;
        id = -1;
        el.classList.remove("on");
        up();
      };
      el.addEventListener("pointerup", end);
      el.addEventListener("pointercancel", end);
    };

    hold(this.fireA, () => input.touchButton(1, true), () => input.touchButton(1, false));
    hold(this.fireB, () => input.touchButton(2, true), () => input.touchButton(2, false));
    const jump = (this.jump = h("button", { class: "tc-btn tc-jump" }, ability ?? "JUMP"));
    if (!ability) jump.classList.add("hidden");
    hold(jump, () => input.touchJump(true), () => input.touchJump(false));
    const reload = h("button", { class: "tc-btn tc-reload" }, "R");
    hold(reload, () => input.touchReload(), () => {});

    for (let n = 1; n <= GAME.fireGroups; n++) {
      const b = h("button", { class: "tc-btn tc-grp" }, String(n));
      hold(b, () => input.touchKey(`Digit${n}`, true), () => {});
      this.groups.push(b);
    }
    const scores = h("button", { class: "tc-btn tc-small" }, "Scores");
    scores.addEventListener("pointerdown", () => {
      this.board = !this.board;
      scores.classList.toggle("lit", this.board);
      input.touchKey("Tab", this.board);
    });
    const menu = h("button", { class: "tc-btn tc-small" }, "Menu");
    menu.addEventListener("pointerdown", onMenu);

    this.root = h(
      "div",
      { class: "touch hidden" },
      zone,
      this.base,
      h("div", { class: "tc-top" }, menu, scores),
      h("div", { class: "tc-groups" }, ...this.groups),
      h("div", { class: "tc-right" }, jump, reload, this.fireB, this.fireA),
    );
    // under the rest of the HUD so its panels stay on top, but above the canvas
    parent.prepend(this.root);
  }

  /** show while playing, hide while a menu is open */
  setActive(on: boolean) {
    this.root.classList.toggle("hidden", !on);
    if (on) {
      // button meaning follows the swap-fire setting (button 1 = LMB)
      this.fireA.textContent = settings.swapFire ? "ALL" : "FIRE";
      this.fireB.textContent = settings.swapFire ? "FIRE" : "ALL";
    } else {
      this.stickId = this.lookId = -1;
      this.input.touchMove.mx = this.input.touchMove.mz = 0;
      this.base.classList.remove("on");
      this.base.style.left = this.base.style.top = "";
      this.root.querySelectorAll(".on").forEach((el) => el.classList.remove("on"));
      if (this.board) {
        this.board = false;
        this.input.touchKey("Tab", false);
        this.root.querySelector(".lit")?.classList.remove("lit");
      }
    }
  }

  /** the ability button follows the chassis (a new preset may have another one, or none) */
  setAbility(name: string | null) {
    this.jump.textContent = name ?? "JUMP";
    this.jump.classList.toggle("hidden", !name);
  }

  setGroup(n: number) {
    this.groups.forEach((g, i) => g.classList.toggle("lit", i + 1 === n));
  }

  private zoneDown(e: PointerEvent, zone: HTMLElement) {
    const left = e.clientX < innerWidth * 0.4;
    if (left && this.stickId < 0) {
      this.stickId = e.pointerId;
      this.ox = e.clientX;
      this.oy = e.clientY;
      this.base.style.left = `${this.ox}px`;
      this.base.style.top = `${this.oy}px`;
      this.base.classList.add("on");
      this.knob.style.transform = "translate(-50%,-50%)";
    } else if (!left && this.lookId < 0) {
      this.lookId = e.pointerId;
      this.lx = e.clientX;
      this.ly = e.clientY;
    } else return;
    zone.setPointerCapture(e.pointerId);
  }

  private zoneMove(e: PointerEvent) {
    if (e.pointerId === this.stickId) {
      let dx = e.clientX - this.ox;
      let dy = e.clientY - this.oy;
      const len = Math.hypot(dx, dy);
      if (len > STICK_R) {
        // drag the origin along so the stick never gets stuck past its limit
        this.ox += (dx / len) * (len - STICK_R);
        this.oy += (dy / len) * (len - STICK_R);
        this.base.style.left = `${this.ox}px`;
        this.base.style.top = `${this.oy}px`;
        dx = (dx / len) * STICK_R;
        dy = (dy / len) * STICK_R;
      }
      this.knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
      const m = Math.hypot(dx, dy) / STICK_R;
      const k = m < DEAD ? 0 : (m - DEAD) / (1 - DEAD) / m;
      this.input.touchMove.mx = (dx / STICK_R) * k;
      this.input.touchMove.mz = (-dy / STICK_R) * k;
    } else if (e.pointerId === this.lookId) {
      this.input.touchLook(e.clientX - this.lx, e.clientY - this.ly);
      this.lx = e.clientX;
      this.ly = e.clientY;
    }
  }

  private zoneUp(e: PointerEvent) {
    if (e.pointerId === this.stickId) {
      this.stickId = -1;
      this.input.touchMove.mx = this.input.touchMove.mz = 0;
      this.base.classList.remove("on");
      this.base.style.left = this.base.style.top = ""; // back to the resting spot
    } else if (e.pointerId === this.lookId) this.lookId = -1;
  }

  dispose() {
    this.root.remove();
  }
}
