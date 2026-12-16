import { GAME } from "../content/data";
import type { AbilityDef } from "../content/mechs";
import { h } from "../core/dom";
import { settings } from "../core/settings";
import type { Input } from "./Input";

const STICK_R = 54; // px of drag for full deflection
const DEAD = 0.12;
/** fire buttons double as an aim stick: px from where the finger landed for full turn speed, and the dead zone */
const AIM_R = 70;
const AIM_DEAD = 10;
/** full-deflection turn speed, in look px per second (the same units as a drag, so sensitivity applies) */
const AIM_RATE = 900;

/** stroke icons, 24 px grid: names on the buttons would be letters, these read at a glance */
const ICONS: Record<string, string> = {
  fire: '<circle cx="12" cy="12" r="6"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>',
  all: '<circle cx="12" cy="12" r="4"/><path d="M12 6v3M12 15v3M6 12h3M15 12h3M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5"/>',
  reload: '<path d="M19 12a7 7 0 1 1-2.05-4.95"/><path d="M19 3v5h-5"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  scores: '<path d="M4 20V11h5v9M9 20V5h6v15M15 20v-7h5v7"/>',
  jump: '<path d="M6 13l6-6 6 6M6 19l6-6 6 6"/>',
  dash: '<path d="M5 6l6 6-6 6M12 6l6 6-6 6"/>',
  roll: '<circle cx="12" cy="12" r="8"/><path d="M12 4v16M4 12h16"/>',
  swap: '<path d="M4 8h14l-4-4M20 16H6l4 4"/>',
};
const icon = (name: string) => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.innerHTML = ICONS[name] ?? "";
  return s;
};

/** a finger on a fire button: held while down, and turns the view at a speed set by how far it has slid */
type Aim = { id: number; x: number; y: number; rx: number; ry: number };

/**
 * On-screen controls, drawn over the HUD while playing:
 * left = fixed move stick, right = drag to look,
 * buttons for fire (active group / all groups, both also aim), ability, reload, fire groups, scores and menu.
 */
export class TouchControls {
  root: HTMLElement;
  private base = h("div", { class: "tc-stick" }, h("i"));
  private knob = this.base.firstElementChild as HTMLElement;
  private aimRing = h("div", { class: "tc-aim hidden" }, h("i"));
  private aimDot = this.aimRing.firstElementChild as HTMLElement;
  private fireA = h("button", { class: "tc-btn tc-fire" });
  private fireB = h("button", { class: "tc-btn tc-fire2" });
  private groups: HTMLElement[] = [];
  private jump = h("button", { class: "tc-btn tc-jump hidden" });
  private jumpFill = h("i", { class: "cd" });
  private board = false;
  private stickId = -1;
  private lookId = -1;
  private lx = 0;
  private ly = 0;
  private aims: Aim[] = [];

  constructor(
    parent: HTMLElement,
    private input: Input,
    ability: AbilityDef | null,
    onMenu: () => void,
  ) {
    const zone = h("div", { class: "tc-zone" });
    zone.addEventListener("pointerdown", (e) => this.zoneDown(e, zone));
    zone.addEventListener("pointermove", (e) => this.zoneMove(e));
    zone.addEventListener("pointerup", (e) => this.zoneUp(e));
    zone.addEventListener("pointercancel", (e) => this.zoneUp(e));

    const hold = (el: HTMLElement, down: (e: PointerEvent) => void, up: (e: PointerEvent) => void, move?: (e: PointerEvent) => void) => {
      let id = -1;
      el.addEventListener("pointerdown", (e) => {
        if (id >= 0) return;
        id = e.pointerId;
        el.setPointerCapture(id);
        el.classList.add("on");
        down(e);
      });
      if (move) el.addEventListener("pointermove", (e) => e.pointerId === id && move(e));
      const end = (e: PointerEvent) => {
        if (e.pointerId !== id) return;
        id = -1;
        el.classList.remove("on");
        up(e);
      };
      el.addEventListener("pointerup", end);
      el.addEventListener("pointercancel", end);
      el.addEventListener("lostpointercapture", end);
    };

    // fire buttons: held as long as the finger is down, wherever it slides; sliding off the landing point turns
    const fire = (el: HTMLElement, bit: number) =>
      hold(
        el,
        (e) => {
          input.touchButton(bit, true);
          this.aims.push({ id: e.pointerId, x: e.clientX, y: e.clientY, rx: 0, ry: 0 });
        },
        (e) => {
          input.touchButton(bit, false);
          this.aims = this.aims.filter((a) => a.id !== e.pointerId);
          this.drawAim();
        },
        (e) => this.aimMove(e),
      );
    fire(this.fireA, 1);
    fire(this.fireB, 2);
    this.jump.append(this.jumpFill);
    this.setAbility(ability);
    hold(this.jump, () => input.touchJump(true), () => input.touchJump(false));
    const reload = h("button", { class: "tc-btn tc-reload" }, icon("reload"));
    hold(reload, () => input.touchReload(), () => {});

    for (let n = 1; n <= GAME.fireGroups; n++) {
      const b = h("button", { class: "tc-btn tc-grp" }, String(n));
      hold(b, () => input.touchKey(`Digit${n}`, true), () => {});
      this.groups.push(b);
    }
    const scores = h("button", { class: "tc-btn tc-small" }, icon("scores"));
    scores.addEventListener("pointerdown", () => {
      this.board = !this.board;
      scores.classList.toggle("lit", this.board);
      input.touchKey("Tab", this.board);
    });
    const menu = h("button", { class: "tc-btn tc-small" }, icon("menu"));
    menu.addEventListener("pointerdown", onMenu);

    this.root = h(
      "div",
      { class: "touch hidden" },
      zone,
      this.base,
      this.aimRing,
      h("div", { class: "tc-top" }, menu, scores),
      h("div", { class: "tc-groups" }, ...this.groups),
      h("div", { class: "tc-right" }, this.jump, reload, this.fireB, this.fireA),
    );
    // a long press must not open the context menu or start a selection: Android cancels the pointer when it does
    this.root.addEventListener("contextmenu", (e) => e.preventDefault());
    this.root.addEventListener("touchstart", (e) => e.cancelable && e.preventDefault(), { passive: false });
    // under the rest of the HUD so its panels stay on top, but above the canvas
    parent.prepend(this.root);
  }

  /** show while playing, hide while a menu is open */
  setActive(on: boolean) {
    this.root.classList.toggle("hidden", !on);
    if (on) {
      // button meaning follows the swap-fire setting (button 1 = LMB = the big button: all weapons unless swapped)
      this.fireA.replaceChildren(icon(settings.swapFire ? "fire" : "all"));
      this.fireB.replaceChildren(icon(settings.swapFire ? "all" : "fire"));
    } else {
      this.stickId = this.lookId = -1;
      this.aims = [];
      this.drawAim();
      this.input.touchMove.mx = this.input.touchMove.mz = 0;
      this.base.classList.remove("on");
      this.knob.style.transform = "";
      this.root.querySelectorAll(".on").forEach((el) => el.classList.remove("on"));
      if (this.board) {
        this.board = false;
        this.input.touchKey("Tab", false);
        this.root.querySelector(".lit")?.classList.remove("lit");
      }
    }
  }

  /** the ability button follows the chassis (a new preset may have another one, or none) */
  setAbility(a: AbilityDef | null) {
    this.jump.replaceChildren(icon(a?.id ?? "jump"), this.jumpFill);
    this.jump.classList.toggle("hidden", !a);
  }

  /** cooldown on the ability button: fills while recharging, amber while a toggle is on */
  abilityState(progress: number, ready: boolean, active: boolean) {
    this.jumpFill.style.height = ready ? "0" : `${Math.round((1 - Math.max(0, Math.min(1, progress))) * 100)}%`;
    this.jump.classList.toggle("lit", active);
  }

  setGroup(n: number) {
    this.groups.forEach((g, i) => g.classList.toggle("lit", i + 1 === n));
  }

  /** per frame: a fire finger slid off its landing point turns the view */
  update(dt: number) {
    const a = this.aims[this.aims.length - 1];
    if (a && (a.rx || a.ry)) this.input.touchLook(a.rx * AIM_RATE * dt, a.ry * AIM_RATE * dt);
  }

  private aimMove(e: PointerEvent) {
    const a = this.aims.find((x) => x.id === e.pointerId);
    if (!a) return;
    const dx = e.clientX - a.x;
    const dy = e.clientY - a.y;
    const len = Math.hypot(dx, dy);
    // past the dead zone the rate grows with the square of the offset: fine aim near the middle, fast turns at the rim
    const m = len <= AIM_DEAD ? 0 : Math.min(1, (len - AIM_DEAD) / (AIM_R - AIM_DEAD));
    a.rx = len ? (dx / len) * m * m : 0;
    a.ry = len ? (dy / len) * m * m : 0;
    this.drawAim();
  }

  /** a ring where the fire finger landed and a dot at its offset, while it is off the middle */
  private drawAim() {
    const a = this.aims[this.aims.length - 1];
    if (!a || (!a.rx && !a.ry)) return this.aimRing.classList.add("hidden");
    const len = Math.hypot(a.rx, a.ry);
    const r = Math.sqrt(len) * AIM_R;
    this.aimRing.classList.remove("hidden");
    this.aimRing.style.left = `${a.x}px`;
    this.aimRing.style.top = `${a.y}px`;
    this.aimDot.style.transform = `translate(calc(-50% + ${(a.rx / len) * r}px), calc(-50% + ${(a.ry / len) * r}px))`;
  }

  /** the stick sits still: its centre is the resting spot, wherever in the left part the thumb lands */
  private stickCentre() {
    const r = this.base.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }

  private zoneDown(e: PointerEvent, zone: HTMLElement) {
    const left = e.clientX < innerWidth * 0.4;
    if (left && this.stickId < 0) {
      this.stickId = e.pointerId;
      this.base.classList.add("on");
      this.stickTo(e);
    } else if (!left && this.lookId < 0) {
      this.lookId = e.pointerId;
      this.lx = e.clientX;
      this.ly = e.clientY;
    } else return;
    zone.setPointerCapture(e.pointerId);
  }

  private stickTo(e: PointerEvent) {
    const c = this.stickCentre();
    let dx = e.clientX - c.x;
    let dy = e.clientY - c.y;
    const len = Math.hypot(dx, dy);
    if (len > STICK_R) {
      dx = (dx / len) * STICK_R;
      dy = (dy / len) * STICK_R;
    }
    this.knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    const m = Math.hypot(dx, dy) / STICK_R;
    const k = m < DEAD ? 0 : (m - DEAD) / (1 - DEAD) / m;
    this.input.touchMove.mx = (dx / STICK_R) * k;
    this.input.touchMove.mz = (-dy / STICK_R) * k;
  }

  private zoneMove(e: PointerEvent) {
    if (e.pointerId === this.stickId) this.stickTo(e);
    else if (e.pointerId === this.lookId) {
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
      this.knob.style.transform = "";
    } else if (e.pointerId === this.lookId) this.lookId = -1;
  }

  dispose() {
    this.root.remove();
  }
}
