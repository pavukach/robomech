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
  /** the pilot's feet, and the camera's yaw */
  me(): { x: number; y: number; z: number; yaw: number };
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
  /** the instruction, as a short uppercase line */
  text(): string;
  /** the controls it uses (hidden on touch) */
  keys(): string[];
  enter(): void;
  /** true once the step is done */
  check(): boolean;
  /** a note that asks for nothing: shown for `secs` seconds, then the next step comes */
  secs?: number;
  /** drawn markers' cleanup etc. when the step ends */
  leave?(): void;
}

/**
 * The tutorial (docs/tutorial.md): one action at a time, each shown as a short line with its keys and, where there is
 * something to look at or reach, a marker. Runs in an offline match (session.startPractice with `tutorial`) whose host has
 * no waves: the targets are put there by hand.
 */
export class Tutorial {
  done = false;
  private readonly root = h("div", { class: "tut" });
  private readonly count = h("span", { class: "tut-n" });
  private readonly text = h("span", { class: "tut-t" });
  private readonly keys = h("span", { class: "tut-keys" });
  private readonly marksEl = h("div", { class: "hud-tags tut-marks" });
  private steps: Step[];
  private i = -1;
  private gap = 0;
  /** seconds in the current step */
  private t = 0;
  private marks: Mark[] = [];
  private target = -1;
  private waypoint: THREE.Vector3 | null = null;
  private seenDamaged = false;
  private firedActive = false;
  private reloaded = false;
  private reloadOn = false;
  private firedAll = false;
  /** the fire group a kill must be made with (0: any) and the strip's note after a rolled-back kill */
  private need = 0;
  private note = "";
  private noteT = 0;
  private botId = -1;
  private shown = "";
  private readonly from = new THREE.Vector3();

  constructor(
    hudRoot: HTMLElement,
    private ctx: TutorialCtx,
  ) {
    this.root.append(this.count, this.text, this.keys);
    hudRoot.prepend(this.marksEl);
    hudRoot.append(this.root);
    this.root.classList.add("hidden");
    this.steps = [
      this.look(),
      this.shoot(),
      this.note_("Destroying machines and pilots scores points. When the time runs out, the pilot with the most score wins."),
      this.walk(),
      this.switchGroup(),
      this.close(),
      this.bulky(),
      this.ability(),
      this.note_("Torso HP is your life. Legs slow you down when they are gone. Every weapon wears down and goes offline at zero."),
      this.heal(),
      this.reload(),
      this.note_("A destroyed pilot leaves a remnant worth score. Drive over it to take it."),
      this.bot(),
    ];
  }

  // ------------------------------------------------------------------ steps

  /** a note: says something about the game, asks for nothing */
  private note_(text: string, secs = 7): Step {
    return { text: () => text, keys: () => [], enter: () => {}, check: () => this.t >= secs, secs };
  }

  /** hang markers around the pilot; they go as the camera's dot passes over them */
  private look(): Step {
    return {
      text: () => `LOOK AT THE MARKERS ${T.marks.length - this.marks.length}/${T.marks.length}`,
      keys: () => [],
      enter: () => {
        const me = this.ctx.me();
        for (const [yaw, pitch] of T.marks) {
          const a = me.yaw + yaw * RAD;
          const p = pitch * RAD;
          const r = T.markRange;
          this.marks.push(new Mark(this.marksEl, new THREE.Vector3(me.x + Math.sin(a) * Math.cos(p) * r, me.y + EYE + Math.sin(p) * r, me.z + Math.cos(a) * Math.cos(p) * r), false));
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

  /** the button that fires the active group, and the one that fires everything (settings can swap them) */
  private activeBtn() {
    return this.ctx.swapFire() ? "LMB" : "RMB";
  }
  private allBtn() {
    return this.ctx.swapFire() ? "RMB" : "LMB";
  }

  /**
   * A target that has to fall to one kind of fire: the active group's button (`group` selected) or fire-all. If it falls to
   * the other, it is rolled back: another one stands up and the strip says which button it is about.
   */
  private killStep(how: "active" | "all", group: number, dist: number, bulky = false): Pick<Step, "enter" | "check" | "leave"> {
    const put = () => {
      this.need = how === "active" ? group : 0;
      this.firedActive = false;
      this.firedAll = false;
      this.putTarget(dist, bulky);
    };
    return {
      enter: put,
      check: () => {
        if (!this.targetGone()) return false;
        if (how === "active" ? this.firedActive && !this.firedAll : this.firedAll) return true;
        this.clearMarks();
        this.note = how === "active" ? `${this.activeBtn()} FIRES ONE GROUP, NOT ${this.allBtn()}` : `${this.allBtn()} FIRES EVERY GROUP`;
        this.noteT = 4;
        put();
        return false;
      },
      leave: () => this.clearMarks(),
    };
  }

  private shoot(): Step {
    return { text: () => "DESTROY THE TARGET: ONE FIRE GROUP", keys: () => [this.activeBtn()], ...this.killStep("active", 1, T.farTarget) };
  }

  private walk(): Step {
    return {
      text: () => "REACH THE MARKER",
      keys: () => ["W", "A", "S", "D"],
      enter: () => {
        const me = this.ctx.me();
        const [x, z] = this.spot(T.walk);
        const g = this.ctx.sim()?.groundY(x, z) ?? me.y;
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
      text: () => "SELECT FIRE GROUP 2",
      keys: () => ["2"],
      enter: () => {},
      check: () => this.ctx.activeGroup() === 2,
    };
  }

  /** group 2 is the close-range weapon: same button, another group */
  private close(): Step {
    return { text: () => "DESTROY THE TARGET: GROUP 2", keys: () => [this.activeBtn()], ...this.killStep("active", 2, T.nearTarget) };
  }

  /** a bulky target: everything at once */
  private bulky(): Step {
    return { text: () => "DESTROY THE BULKY TARGET: ALL GROUPS", keys: () => [this.allBtn()], ...this.killStep("all", 0, T.nearTarget * 1.5, true) };
  }

  private ability(): Step {
    return {
      text: () => `USE ${this.ctx.ability()?.name.toUpperCase() ?? "ABILITY"}`,
      keys: () => ["SPACE"],
      enter: () => {},
      check: () => !this.ctx.ability() || this.ctx.ability()!.used,
    };
  }

  /** the last: walk to a marker again, where a half-wrecked AI pilot stands, and destroy it */
  private bot(): Step {
    return {
      text: () => "REACH THE BOT AND DESTROY IT",
      keys: () => [this.allBtn()],
      enter: () => {
        const [x, z] = this.spot(T.walk);
        this.botId = this.ctx.host()?.tutorialBot(x, z) ?? -1;
        this.marks.push(new Mark(this.marksEl, new THREE.Vector3(x, (this.ctx.sim()?.groundY(x, z) ?? 0) + 24, z), true));
      },
      check: () => {
        const m = this.ctx.sim()?.mechView(this.botId);
        return !m || !m.alive;
      },
      leave: () => this.clearMarks(),
    };
  }

  private heal(): Step {
    return {
      text: () => "REPAIR",
      keys: () => ["H"],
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
      text: () => (this.lowWeapon() ? "MANUAL RELOAD" : "FIRE, THEN RELOAD BY HAND"),
      keys: () => (this.lowWeapon() ? ["R"] : [this.allBtn(), "R"]),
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

  /** the nearest open ground `dist` metres out, looking the way the camera does: level, in sight and without a cliff on the way */
  private spot(dist: number): [number, number] {
    const me = this.ctx.me();
    const sim = this.ctx.sim();
    const straight: [number, number] = [me.x + Math.sin(me.yaw) * dist, me.z + Math.cos(me.yaw) * dist];
    if (!sim) return straight;
    for (const off of [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05, 1.4, -1.4, 1.8, -1.8, 2.4, -2.4, Math.PI]) {
      const a = me.yaw + off;
      const x = me.x + Math.sin(a) * dist;
      const z = me.z + Math.cos(a) * dist;
      if (Math.abs(x) > sim.map.half - 60 || Math.abs(z) > sim.map.half - 60) continue; // inside the arena walls
      const g = sim.groundY(x, z);
      if (!sim.los([me.x, me.y + EYE, me.z], [x, g + 6, z])) continue;
      let prev = me.y;
      let flat = true;
      for (let d = 10; d <= dist && flat; d += 10) {
        const y = sim.groundY(me.x + Math.sin(a) * d, me.z + Math.cos(a) * d);
        flat = Math.abs(y - prev) < 7;
        prev = y;
      }
      if (flat) return [x, z];
    }
    return straight;
  }

  private putTarget(dist: number, bulky = false) {
    const raid = this.ctx.sim()?.raid;
    if (!raid) return;
    const [x, z] = this.spot(dist);
    const n = raid.spawnTarget(x, z, bulky ? "dummy" : "hauler");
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
    if (group === this.need) this.firedActive = true;
  }

  /** the pilot fired everything (called from the input tick) */
  pressedAllFire() {
    this.firedAll = true;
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
    const text = this.noteT > 0 ? this.note : step.text();
    const keys = this.ctx.touch ? [] : step.keys();
    const key = text + keys.join();
    if (key !== this.shown) {
      this.shown = key;
      this.text.textContent = text;
      this.keys.replaceChildren(...keys.map((k) => h("span", { class: "key" }, k)));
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
