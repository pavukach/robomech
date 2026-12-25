import * as THREE from "three";
import { h } from "../core/dom";
import { GAME } from "../content/data";
import type { HostSim } from "../sim/HostSim";
import type { RoomHost } from "../net/RoomHost";
import { WState, type WeaponState } from "../sim/weaponState";

/** what the tutorial needs from the match it runs in (docs/tutorial.md); the scene supplies it */
export interface TutorialCtx {
  camera: THREE.PerspectiveCamera;
  size(): [number, number];
  /** the pilot's feet */
  me(): { x: number; y: number; z: number };
  /** the host's sim: a tutorial is an offline match, so it is right here */
  sim(): HostSim | null;
  host(): RoomHost | null;
  /** the mech's ability (null: none), and whether it has been used (its cooldown runs) */
  ability(): { name: string; used: boolean } | null;
  myId: number;
  activeGroup(): number;
  weapons(): (WeaponState | null)[];
  /** anything of ours below full (the repair would start) */
  damaged(): boolean;
  touch: boolean;
  swapFire(): boolean;
  /** every step done */
  onDone(): void;
}

const T = GAME.tutorial;
const RAD = Math.PI / 180;
/** where the pilot's eye is over their feet, for the markers that hang around them (m) */
const EYE = 12;
/** a finished step stays up this long before the next one comes (s) */
const GAP = 0.9;

/** a marker over a point in the world: a diamond, with an arrow at the screen edge when it is off screen, and optionally the distance */
class Mark {
  readonly el: HTMLElement;
  private arrow = h("i", { class: "tut-arrow" });
  private dist = h("span", { class: "tut-dist" });
  constructor(
    parent: HTMLElement,
    public at: THREE.Vector3,
    private showDist: boolean,
  ) {
    this.el = h("div", { class: "tut-mark" }, this.arrow, h("i", { class: "tut-dia" }), this.dist);
    parent.append(this.el);
  }

  place(cam: THREE.Camera, w: number, hgt: number, from: THREE.Vector3) {
    const p = this.at.clone().project(cam);
    let nx = p.x;
    let ny = p.y;
    const behind = p.z > 1;
    if (behind) {
      nx = -nx;
      ny = -ny;
      if (Math.hypot(nx, ny) < 0.05) ny = -1;
    }
    const mx = 0.92;
    const my = 0.86;
    const off = behind || Math.abs(nx) > mx || Math.abs(ny) > my;
    if (off) {
      const k = Math.max(Math.abs(nx) / mx, Math.abs(ny) / my, 1e-4);
      nx /= k;
      ny /= k;
    }
    this.el.style.transform = `translate(${((nx + 1) / 2) * w}px, ${((1 - ny) / 2) * hgt}px)`;
    this.el.classList.toggle("off", off);
    if (off) this.arrow.style.transform = `rotate(${Math.atan2(-ny * hgt, nx * w)}rad)`;
    if (this.showDist) this.dist.textContent = `${Math.round(from.distanceTo(this.at))} M`;
  }

  remove() {
    this.el.remove();
  }
}

interface Step {
  /** what to do and with which control, as an uppercase line; `[X]` is drawn as a key */
  text(): string;
  enter(): void;
  /** true once the step is done */
  check(): boolean;
  /** a note that asks for nothing: shown for `secs` seconds, then the next step comes */
  secs?: number;
  /** drawn markers' cleanup etc. when the step ends */
  leave?(): void;
}

/**
 * The tutorial (docs/tutorial.md): one action at a time, each shown as a line saying what to do with which control and, where there is
 * something to look at or reach, a marker. Runs in an offline match (session.startPractice with `tutorial`) whose host has
 * no waves: the targets are put there by hand.
 */
export class Tutorial {
  done = false;
  private readonly root = h("div", { class: "tut" });
  private readonly count = h("span", { class: "tut-n" });
  private readonly text = h("span", { class: "tut-t" });
  private readonly marksEl = h("div", { class: "hud-tags tut-marks" });
  private steps: Step[];
  private i = -1;
  /** the step that selects group 2: before it the selected group cannot be changed */
  private readonly switchAt: number;
  private gap = 0;
  /** seconds in the current step */
  private t = 0;
  private marks: Mark[] = [];
  private target = -1;
  private waypoint: THREE.Vector3 | null = null;
  private seenDamaged = false;
  /** what the pilot fired last: a group (the active-group button), or everything */
  private lastFire: number | "all" | null = null;
  private reloaded = false;
  private reloadOn = false;
  /** the strip's note after a rolled-back kill */
  private note = "";
  private noteT = 0;
  private botId = -1;
  /** what is to be destroyed now, and with which group (0: all): the pilot is told when it gets out of reach */
  private foe: { at: [number, number]; group: number; reached: boolean } | null = null;
  private shown = "";
  private readonly from = new THREE.Vector3();

  constructor(
    hudRoot: HTMLElement,
    private ctx: TutorialCtx,
  ) {
    this.root.append(this.count, this.text);
    hudRoot.prepend(this.marksEl);
    hudRoot.append(this.root);
    this.root.classList.add("hidden");
    const switchGroup = this.switchGroup();
    this.steps = [
      this.look(),
      this.shoot(),
      this.note_("Destroying machines and pilots scores points. When a match's time runs out, the pilot with the most score wins."),
      this.walk(),
      switchGroup,
      this.close(),
      this.bulky(),
      this.ability(),
      this.note_("Torso HP is your life. Legs slow you down when they are gone. Every weapon wears down and goes offline at zero."),
      this.heal(),
      this.reload(),
      this.note_("A destroyed pilot leaves a remnant worth score. Drive over it to take it."),
      this.bot(),
    ];
    this.switchAt = this.steps.indexOf(switchGroup);
  }

  canSelectGroup(): boolean {
    return this.i >= this.switchAt;
  }

  // ------------------------------------------------------------------ steps

  /** a note: says something about the game, asks for nothing */
  private note_(text: string, secs = 7): Step {
    return { text: () => text, enter: () => {}, check: () => this.t >= secs, secs };
  }

  /** hang markers around the start point; they go as the camera's dot passes over them */
  private look(): Step {
    return {
      text: () => `${this.ctx.touch ? "DRAG THE RIGHT SIDE OF THE SCREEN" : "MOVE THE MOUSE"} TO LOOK AROUND. PUT THE CENTRE DOT ON EACH MARKER ${T.marks.length - this.marks.length}/${T.marks.length}`,
      enter: () => {
        const [x, z, deg] = T.start;
        const y = (this.ctx.sim()?.groundY(x, z) ?? 0) + EYE;
        for (const [yaw, pitch] of T.marks) {
          const a = (deg + yaw) * RAD;
          const p = pitch * RAD;
          const r = T.markRange;
          this.marks.push(new Mark(this.marksEl, new THREE.Vector3(x + Math.sin(a) * Math.cos(p) * r, y + Math.sin(p) * r, z + Math.cos(a) * Math.cos(p) * r), false));
        }
      },
      check: () => {
        const cam = this.ctx.camera;
        const fwd = cam.getWorldDirection(new THREE.Vector3());
        const to = new THREE.Vector3();
        this.marks = this.marks.filter((m) => {
          to.copy(m.at).sub(cam.position).normalize();
          const hit = fwd.angleTo(to) < T.aimDeg * RAD;
          if (hit) m.remove();
          return !hit;
        });
        return this.marks.length === 0;
      },
    };
  }

  /** how to fire the selected group, or every weapon (settings can swap the mouse buttons; touch has a switch) */
  private fireGroup() {
    if (this.ctx.touch) return "TAP THE CROSSHAIR SWITCH SO IT IS LIT, THEN HOLD THE BIG FIRE BUTTON";
    return `HOLD [${this.ctx.swapFire() ? "LMB" : "RMB"}]`;
  }
  private fireAll() {
    if (this.ctx.touch) return "TAP THE CROSSHAIR SWITCH SO IT IS NOT LIT, THEN HOLD THE BIG FIRE BUTTON";
    return `HOLD [${this.ctx.swapFire() ? "RMB" : "LMB"}]`;
  }

  /**
   * A target that has to fall to one kind of fire: the active group's button (`group` selected) or fire-all. If it falls to
   * the other, it is rolled back: another one stands up and the strip says which button it is about.
   */
  private killStep(how: "active" | "all", group: number, spot: keyof typeof T.spots): Pick<Step, "enter" | "check" | "leave"> {
    const put = () => {
      this.lastFire = null;
      this.foe = { at: T.spots[spot], group, reached: true };
      this.putTarget(spot);
    };
    return {
      enter: put,
      check: () => {
        if (!this.targetGone()) return false;
        // the last button decides: an earlier wrong one (the rolled-back target's) does not count against this kill
        if (this.lastFire === (how === "active" ? group : "all")) return true;
        this.clearMarks();
        this.note = how === "active" ? `TRY AGAIN WITH GROUP ${group} ONLY: ${this.fireGroup()}` : `TRY AGAIN WITH ALL WEAPONS AT ONCE: ${this.fireAll()}`;
        this.noteT = 4;
        put();
        return false;
      },
      leave: () => {
        this.foe = null;
        this.clearMarks();
      },
    };
  }

  private shoot(): Step {
    return {
      text: () => `DESTROY THE TARGET WITH YOUR SELECTED WEAPON GROUP (1): AIM AT IT AND ${this.fireGroup()}`,
      ...this.killStep("active", 1, "far"),
    };
  }

  private walk(): Step {
    return {
      text: () => (this.ctx.touch ? "DRAG THE STICK ON THE LEFT TO WALK TO THE MARKER" : "WALK TO THE MARKER WITH [W] [A] [S] [D]; TURN WITH THE MOUSE"),
      enter: () => {
        const [x, z] = T.spots.walk;
        const g = this.ctx.sim()?.groundY(x, z) ?? this.ctx.me().y;
        this.waypoint = new THREE.Vector3(x, g + 10, z);
        this.marks.push(new Mark(this.marksEl, this.waypoint, true));
      },
      check: () => {
        const me = this.ctx.me();
        return Math.hypot(me.x - this.waypoint!.x, me.z - this.waypoint!.z) < T.arrive;
      },
      leave: () => this.clearMarks(),
    };
  }

  private switchGroup(): Step {
    return {
      text: () => `${this.ctx.touch ? "TAP BUTTON 2 AT THE BOTTOM" : "PRESS [2]"} TO SELECT WEAPON GROUP 2, YOUR CLOSE-RANGE WEAPON`,
      enter: () => {},
      check: () => this.ctx.activeGroup() === 2,
    };
  }

  /** group 2 is the close-range weapon: same button, another group */
  private close(): Step {
    return {
      text: () => {
        const select = this.ctx.activeGroup() === 2 ? "" : `${this.ctx.touch ? "TAP BUTTON 2" : "PRESS [2]"}, `;
        return `DESTROY THE TARGET WITH WEAPON GROUP 2: ${select}AIM AT IT AND ${this.fireGroup()}`;
      },
      ...this.killStep("active", 2, "near"),
    };
  }

  /** a bulky target: everything at once */
  private bulky(): Step {
    return {
      text: () => `DESTROY THE BULKY TARGET WITH ALL WEAPONS AT ONCE: AIM AT IT AND ${this.fireAll()}`,
      ...this.killStep("all", 0, "bulky"),
    };
  }

  private ability(): Step {
    return {
      text: () => `${this.ctx.touch ? "TAP THE DOUBLE-ARROW BUTTON" : "PRESS [SPACE]"} TO USE YOUR MECH'S ABILITY: ${this.ctx.ability()?.name.toUpperCase() ?? ""}`,
      enter: () => {},
      check: () => !this.ctx.ability() || this.ctx.ability()!.used,
    };
  }

  /** the last: walk to a marker again, where a half-wrecked AI pilot stands, and destroy it */
  private bot(): Step {
    return {
      text: () => `WALK TO THE MARKER AND DESTROY THE ENEMY PILOT: AIM AT IT AND ${this.fireAll()}`,
      enter: () => {
        const [x, z] = T.spots.bot;
        this.foe = { at: T.spots.bot, group: 0, reached: false };
        this.botId = this.ctx.host()?.tutorialBot(x, z) ?? -1;
        this.marks.push(new Mark(this.marksEl, new THREE.Vector3(x, (this.ctx.sim()?.groundY(x, z) ?? 0) + 24, z), true));
      },
      check: () => {
        const m = this.ctx.sim()?.mechView(this.botId);
        return !m || !m.alive;
      },
      leave: () => {
        this.foe = null;
        this.clearMarks();
      },
    };
  }

  private heal(): Step {
    return {
      text: () => `YOU ARE DAMAGED. ${this.ctx.touch ? "TAP THE + BUTTON" : "PRESS [H]"} AND WAIT FOR THE REPAIR TO FINISH WITHOUT FIRING`,
      enter: () => {
        this.seenDamaged = false;
        this.ctx.sim()?.hurt(this.ctx.myId, T.hurt);
      },
      // damaged (the host's word has to arrive first), then back to full
      check: () => {
        const damaged = this.ctx.damaged();
        if (damaged) this.seenDamaged = true;
        return this.seenDamaged && !damaged;
      },
    };
  }

  /** `R` reloads by hand a weapon that has fired (they also reload by themselves once empty) */
  private reload(): Step {
    return {
      text: () => {
        const press = this.ctx.touch ? "TAP THE ROUND-ARROW BUTTON" : "PRESS [R]";
        return this.lowWeapon() ? `${press} TO RELOAD BY HAND` : `FIRE A FEW SHOTS (${this.ctx.touch ? "THE BIG FIRE BUTTON" : this.fireAll()}), THEN ${press} TO RELOAD`;
      },
      enter: () => {
        this.reloaded = false;
        this.reloadOn = true;
      },
      leave: () => (this.reloadOn = false),
      // asked for with R while a weapon was low, and the weapons have started (or finished) reloading
      check: () => this.reloaded && (this.ctx.weapons().some((w) => w?.state === WState.Reloading) || !this.lowWeapon()),
    };
  }

  // ---------------------------------------------------------------- helpers

  /** a weapon that took a shot and would start a reload on `R` */
  private lowWeapon(): boolean {
    return this.ctx.weapons().some((w) => !!w && w.hp > 0 && w.def.reload === "full" && w.state === WState.Ready && w.ammo < w.def.clip);
  }

  /** the line that calls the pilot back, when the longest-reaching weapon for the job is too far to do much */
  private tooFar(): string | null {
    const foe = this.foe;
    if (!foe) return null;
    const reach = Math.max(
      0,
      ...this.ctx.weapons().map((w, i) => (w && w.hp > 0 && (!foe.group || T.loadout.groups[i] & (1 << (foe.group - 1))) ? w.def.optimal + (w.def.range - w.def.optimal) * T.reach : 0)),
    );
    const me = this.ctx.me();
    if (!reach) return null;
    if (Math.hypot(me.x - foe.at[0], me.z - foe.at[1]) <= reach) {
      foe.reached = true;
      return null;
    }
    // the bot starts out of reach: its own line already says to walk there
    if (!foe.reached) return null;
    return `TOO FAR: ${this.ctx.touch ? "DRAG THE LEFT STICK" : "USE [W] [A] [S] [D]"} TO GET BACK WITHIN ${Math.round(reach)} M OF THE TARGET`;
  }

  private putTarget(spot: keyof typeof T.spots) {
    const raid = this.ctx.sim()?.raid;
    if (!raid) return;
    const [x, z] = T.spots[spot];
    const n = raid.spawnTarget(x, z, spot === "bulky" ? "dummy" : "hauler");
    this.target = n.id;
    this.marks.push(new Mark(this.marksEl, new THREE.Vector3(x, n.y + 14, z), true));
  }

  private targetGone(): boolean {
    return !this.ctx.sim()?.raid?.npcs.has(this.target);
  }

  private clearMarks() {
    for (const m of this.marks) m.remove();
    this.marks = [];
  }

  // ------------------------------------------------------------------- run

  /** the pilot pressed reload (called from the input tick) */
  pressedReload() {
    if (this.reloadOn && this.lowWeapon()) this.reloaded = true;
  }

  /** the pilot fired the active group's button while `group` was active (called from the input tick) */
  pressedActiveFire(group: number) {
    this.lastFire = group;
  }

  /** the pilot fired everything (called from the input tick) */
  pressedAllFire() {
    this.lastFire = "all";
  }

  update(dt: number) {
    if (this.done) return;
    this.t += dt;
    this.root.classList.remove("hidden");
    if (this.i < 0) this.next();
    else if (this.gap > 0) {
      this.gap -= dt;
      if (this.gap <= 0) this.next();
    } else if (this.steps[this.i].check()) {
      this.steps[this.i].leave?.();
      this.root.classList.add("ok");
      if (this.i === this.steps.length - 1) {
        this.done = true;
        this.root.classList.add("hidden");
        this.ctx.onDone();
        return;
      }
      this.gap = GAP;
    }
    this.draw();
  }

  private next() {
    this.i++;
    this.t = 0;
    this.root.classList.remove("ok");
    this.steps[this.i].enter();
  }

  private draw() {
    const step = this.steps[this.i];
    if (!step) return;
    const actions = this.steps.filter((x) => x.secs === undefined);
    this.count.textContent = step.secs !== undefined ? "NOTE" : `${actions.indexOf(step) + 1}/${actions.length}`;
    this.root.classList.toggle("info", step.secs !== undefined);
    if (this.noteT > 0) this.noteT -= 1 / 60;
    const text = this.noteT > 0 ? this.note : (this.tooFar() ?? step.text());
    if (text !== this.shown) {
      this.shown = text;
      // odd parts are the `[X]` keys
      this.text.replaceChildren(...text.split(/\[([^\]]+)\]/).map((part, i) => (i % 2 ? h("span", { class: "key" }, part) : part)));
    }
    const [w, hgt] = this.ctx.size();
    const cam = this.ctx.camera;
    cam.updateMatrixWorld();
    this.from.copy(cam.position);
    for (const m of this.marks) m.place(cam, w, hgt, this.from);
  }

  dispose() {
    this.clearMarks();
    this.marksEl.remove();
    this.root.remove();
  }
}
