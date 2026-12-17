import { mountActive, type ChassisDef, type HpPart } from "../content/mechs";
import type { Loadout } from "../content/loadout";
import { GAME } from "../content/data";
import { h } from "../core/dom";
import { fires, weaponOrNull } from "../content/weapons";
import { WState, type WeaponState } from "../sim/weaponState";
import { NO_LOCK, type LockState } from "../sim/lock";
import { level } from "./Tag";

export interface ScoreRow {
  name: string;
  kills: number;
  deaths: number;
  damage: number;
  score: number;
  team: 0 | 1;
  me: boolean;
  chassis: string;
}

/** short hardpoint codes for the diagram squares (the chest mount is "CH": "CT" is the torso) */
const MOUNT_LABEL: Record<string, string> = { la: "LA", ra: "RA", ls: "LS", rs: "RS", ct: "CH" };

type Cell = { box: HTMLElement; fill: HTMLElement; val: HTMLElement };

export class Hud {
  root: HTMLElement;
  private weaponsEl = h("div", { class: "mfd-body weapons" });
  private dollEl = h("div", { class: "doll" });
  /** damage diagram squares: torso, legs, and one per weapon mount */
  private dollParts = new Map<HpPart, Cell>();
  private dollWeapons: Cell[] = [];
  private legCanvas = h("canvas", { class: "legs", width: 88, height: 88 });
  private abilityFill = h("div", { class: "bar-fill" });
  private abilityName = h("span", { class: "ab-name" });
  private abilityEl = h("div", { class: "ability hidden" }, this.abilityName, h("div", { class: "bar" }, this.abilityFill));
  /** cross = where the weapons point; dot (fixed at screen centre) = where the camera looks */
  private reticle = h("div", { class: "hud-reticle" }, h("i"), h("i"), h("i"), h("i"));
  private dot = h("div", { class: "hud-dot" });
  private topEl = h("div", { class: "hud-top" });
  private feedEl = h("div", { class: "hud-feed" });
  private msgEl = h("div", { class: "hud-msg" });
  private centerEl = h("div", { class: "hud-center" });
  /** status effects on the player (SLOW, MARKED), a strip above the console */
  private fxEl = h("div", { class: "hud-fx" });
  private hitEl = h("div", { class: "hud-hit" });
  private rangeEl = h("div", { class: "hud-range" });
  private vignette = h("div", { class: "hud-vignette" });
  /** lock-on marker over the target (docs/weapons.md#lock-on) */
  private lockFill = h("i");
  private lockText = h("span");
  private lockEl = h("div", { class: "hud-lock" }, this.lockFill, this.lockText);
  private boardEl = h("div", { class: "hud-board hidden" });
  private overlayEl = h("div", { class: "hud-overlay hidden" });
  tagsEl = h("div", { class: "hud-tags" });
  /** damage numbers on the targets (src/game/Tag.ts), above the tags */
  numsEl = h("div", { class: "hud-tags" });
  private weaponRows: { group: number; row: HTMLElement; pips: HTMLElement[]; bar: HTMLElement; ammo: HTMLElement; state: HTMLElement; dur: HTMLElement; stowed: boolean; passive: boolean; locks: boolean }[] = [];
  private msgTimer = 0;
  private hitTimer = 0;
  private lastLeg = NaN;
  private lastCam = NaN;

  constructor(parent: HTMLElement) {
    this.root = h(
      "div",
      { class: "hud" },
      this.tagsEl,
      this.numsEl,
      this.lockEl,
      this.vignette,
      this.reticle,
      this.dot,
      this.hitEl,
      this.rangeEl,
      this.topEl,
      this.feedEl,
      this.msgEl,
      this.centerEl,
      this.fxEl,
      h(
        "div",
        { class: "console" },
        h("div", { class: "mfd" }, h("div", { class: "mfd-head" }, h("span", { class: "label" }, "Status"), this.abilityEl), h("div", { class: "mfd-body status" }, this.legCanvas, this.dollEl)),
        h("div", { class: "mfd wide" }, h("div", { class: "mfd-head" }, h("span", { class: "label" }, "Weapons")), this.weaponsEl),
      ),
      this.boardEl,
      this.overlayEl,
    );
    parent.append(this.root);
  }

  private cell(label: string, col: number, row: number, cls = ""): Cell {
    const fill = h("i", { class: "fill" });
    const val = h("span", { class: "v" });
    const box = h("div", { class: `part ${cls}` }, fill, h("span", { class: "n" }, label), val);
    box.style.gridColumn = String(col);
    box.style.gridRow = String(row);
    this.dollEl.append(box);
    return { box, fill, val };
  }

  /** build the diagram: torso and legs in the middle column, each weapon where its hardpoint is */
  private setupDoll(c: ChassisDef) {
    this.dollEl.replaceChildren();
    this.dollParts.set("torso", this.cell("CT", 2, 2));
    this.dollParts.set("legs", this.cell("LG", 2, 3));
    this.dollWeapons = c.mounts.map((m) => {
      const col = m.offset[0] > 0.5 ? 1 : m.offset[0] < -0.5 ? 3 : 2; // +X is the mech's left
      return this.cell(MOUNT_LABEL[m.id] ?? m.id.toUpperCase(), col, m.comp === "torso" ? 1 : 2, `cls-${m.cls}`);
    });
  }

  private setCell(cell: Cell, hp: number, max: number) {
    const f = max > 0 ? Math.max(0, Math.min(1, hp / max)) : 0;
    const v = String(Math.max(0, Math.ceil(hp)));
    if (cell.val.textContent !== v) cell.val.textContent = v;
    const ht = `${Math.round(f * 100)}%`;
    if (cell.fill.style.height !== ht) cell.fill.style.height = ht;
    const lv = level(f);
    if (cell.box.dataset.level !== lv) cell.box.dataset.level = lv;
  }

  setupWeapons(loadout: Loadout, c: ChassisDef, names: (string | null)[]) {
    this.setupDoll(c);
    this.weaponsEl.replaceChildren();
    this.weaponRows = [];
    c.mounts.forEach((m, i) => {
      const bar = h("div", { class: "bar-fill" });
      const ammo = h("span", { class: "ammo" });
      const state = h("span", { class: "state" });
      const dur = h("span", { class: "dur" });
      // every group number is shown, the ones this weapon belongs to lit: a weapon can be in any number of them
      const pips = Array.from({ length: GAME.fireGroups }, (_, g) => h("i", { class: loadout.groups[i] & (1 << g) ? "in" : "" }, String(g + 1)));
      const zone = h("i", { class: "zone", title: "Range" });
      const row = h(
        "div",
        { class: `wrow cls-${m.cls}` },
        h("span", { class: "grp" }, ...pips),
        h("span", { class: "wname" }, names[i] ?? "—"),
        zone,
        dur,
        ammo,
        state,
        h("div", { class: "bar" }, bar),
      );
      this.weaponsEl.append(row);
      this.weaponRows.push({ group: loadout.groups[i], row, pips, bar, ammo, state, dur, stowed: false, passive: !!weaponOrNull(loadout.weapons[i]) && !fires(weaponOrNull(loadout.weapons[i])!), locks: !!weaponOrNull(loadout.weapons[i])?.lock });
    });
  }

  /** dim the weapons not in the active fire group (LMB won't fire them) */
  setActiveGroup(active: number) {
    for (const r of this.weaponRows) {
      r.row.classList.toggle("off", !r.passive && (r.group & (1 << (active - 1))) === 0);
      r.pips.forEach((p, g) => p.classList.toggle("act", g === active - 1));
    }
  }

  /** the status strip: a word each, and for ones with a `fill` (0..1: charging, repairing) a bar under the word */
  effects(list: (string | { text: string; fill: number; cls?: string })[]) {
    const items = list.map((e) => (typeof e === "string" ? { text: e, fill: -1, cls: "" } : { cls: "", ...e }));
    while (this.fxEl.children.length > items.length) this.fxEl.lastElementChild!.remove();
    while (this.fxEl.children.length < items.length) this.fxEl.append(h("div", { class: "fx" }, h("span"), h("i", { class: "fx-bar" }, h("b"))));
    items.forEach((it, i) => {
      const el = this.fxEl.children[i] as HTMLElement;
      const label = el.children[0] as HTMLElement;
      const bar = el.children[1] as HTMLElement;
      if (label.textContent !== it.text) label.textContent = it.text;
      const cls = `fx ${it.cls}`.trim();
      if (el.className !== cls) el.className = cls;
      bar.style.display = it.fill < 0 ? "none" : "";
      if (it.fill >= 0) (bar.firstElementChild as HTMLElement).style.width = `${Math.round(Math.max(0, Math.min(1, it.fill)) * 100)}%`;
    });
  }

  /** roll / swap: which weapons are out for the current ability mode; the others are dimmed on the list and the diagram */
  setMode(c: ChassisDef, mode: number) {
    c.mounts.forEach((_, i) => {
      const out = mountActive(c, i, mode);
      const r = this.weaponRows[i];
      if (r) r.stowed = !out;
      this.dollWeapons[i]?.box.classList.toggle("stowed", !out);
    });
  }

  /** dist = range-finder distance, used to flag weapons out of effective range */
  /** `lock`: the pilot's lock-on; a missile launcher's lamp is about the locked target (in range and outside its deadzone), not the range-finder */
  updateWeapons(weapons: (WeaponState | null)[], dist: number | null, lock: LockState | null = null) {
    weapons.forEach((w, i) => {
      const r = this.weaponRows[i];
      if (!r) return;
      if (!w) {
        r.row.classList.add("empty");
        return;
      }
      // DOM writes only on change: this runs every frame for every row
      const width = `${Math.round(w.fraction() * 100)}%`;
      if (r.bar.style.width !== width) r.bar.style.width = width;
      const ammo = w.def.kind === "barrier" ? `${String(Math.ceil(w.ammo)).padStart(4, "0")}` : r.passive ? "" : `${String(Math.ceil(w.ammo)).padStart(2, "0")}/${w.def.clip}`;
      if (r.ammo.textContent !== ammo) r.ammo.textContent = ammo;
      const dur = String(Math.max(0, Math.ceil(w.hp)));
      if (r.dur.textContent !== dur) r.dur.textContent = dur;
      const lv = level(w.hp / w.def.hp);
      if (r.dur.dataset.level !== lv) r.dur.dataset.level = lv;
      let s = "";
      let cls = "";
      if (r.stowed) [s, cls] = ["Stowed", "stowed"];
      else if (w.state === WState.Reloading) [s, cls] = ["Reload", "reloading"];
      else if (w.state === WState.Overheated) [s, cls] = ["Overheat", "overheat"];
      else if (w.state === WState.Destroyed) [s, cls] = ["Offline", "destroyed"];
      const lk = w.def.lock;
      const target = !!lk && !!lock && lock.key !== NO_LOCK;
      // a launcher with nothing to say about its reload says how the lock stands
      if (lk && !s && target) s = lock!.t >= GAME.lock.time ? "Locked" : `Lock ${Math.floor((lock!.t / GAME.lock.time) * 100)}%`;
      if (r.state.textContent !== s) r.state.textContent = s;
      if (r.row.dataset.state !== cls) r.row.dataset.state = cls;
      // the range lamp: full damage / falling off / out of range. For a missile launcher: can it fire at the lock (no target: dark).
      // It never stops a weapon firing, except that a launcher needs its lock.
      const zone = lk
        ? !target ? "" : lock!.dist > w.def.range || lock!.dist < (lk.min ?? 0) ? "out" : "ok"
        : dist === null || r.passive ? "" : dist > w.def.range ? "out" : dist > w.def.optimal ? "falloff" : "ok";
      if (r.row.dataset.zone !== zone) r.row.dataset.zone = zone;
    });
  }

  /** the lock-on marker at screen (x, y); `built` 0..1 is how far the lock is, `text` its label. Hidden with `null`. */
  lockAt(pos: [number, number] | null, built = 0, text = "") {
    if (!pos) {
      if (this.lockEl.style.display) this.lockEl.style.display = "";
      return;
    }
    this.lockEl.style.display = "block";
    this.lockEl.style.transform = `translate(${pos[0].toFixed(1)}px,${pos[1].toFixed(1)}px)`;
    const f = Math.max(0, Math.min(1, built));
    this.lockFill.style.height = `${Math.round(f * 100)}%`;
    this.lockEl.classList.toggle("locked", f >= 1);
    if (this.lockText.textContent !== text) this.lockText.textContent = text;
  }

  /** fill the diagram squares from torso/legs HP and every weapon's durability */
  updateDoll(c: ChassisDef, hp: Record<HpPart, number>, weapons: (WeaponState | null)[]) {
    this.setCell(this.dollParts.get("torso")!, hp.torso, c.hp.torso);
    this.setCell(this.dollParts.get("legs")!, hp.legs, c.hp.legs);
    this.dollWeapons.forEach((cell, i) => {
      const w = weapons[i];
      cell.box.classList.toggle("empty", !w);
      if (w) {
        this.setCell(cell, w.hp, w.def.hp);
        cell.box.title = w.def.name;
      }
    });
  }

  /** legs heading and camera heading, both relative to the torso (radians) */
  updateLegs(rel: number, cam: number) {
    if (Math.abs(rel - this.lastLeg) < 0.005 && Math.abs(cam - this.lastCam) < 0.005) return;
    this.lastLeg = rel;
    this.lastCam = cam;
    const g = this.legCanvas.getContext("2d")!;
    g.clearRect(0, 0, 88, 88);
    g.save();
    g.translate(44, 44);
    g.strokeStyle = "#3d423d";
    g.lineWidth = 1;
    g.beginPath();
    g.arc(0, 0, 38, 0, Math.PI * 2);
    g.stroke();
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      g.beginPath();
      g.moveTo(Math.sin(a) * 34, Math.cos(a) * 34);
      g.lineTo(Math.sin(a) * 38, Math.cos(a) * 38);
      g.stroke();
    }
    // legs
    g.save();
    g.rotate(-rel);
    g.fillStyle = "#e3a33b";
    g.fillRect(-11, -14, 6, 26);
    g.fillRect(5, -14, 6, 26);
    g.beginPath();
    g.moveTo(0, -30);
    g.lineTo(-6, -20);
    g.lineTo(6, -20);
    g.fill();
    g.restore();
    // torso: always up
    g.strokeStyle = "#d6d3c7";
    g.lineWidth = 2;
    g.strokeRect(-13, -7, 26, 14);
    g.beginPath();
    g.moveTo(0, -7);
    g.lineTo(0, -36);
    g.stroke();
    // camera heading: the same dot as on the main view
    g.save();
    g.rotate(-cam);
    g.fillStyle = "#e3a33b";
    g.fillRect(-2, -43, 4, 4);
    g.restore();
    g.restore();
  }

  /** ability cooldown: progress 0..1, ready = usable now */
  ability(name: string, progress: number, ready: boolean, active = false) {
    this.abilityEl.classList.remove("hidden");
    if (this.abilityName.textContent !== name) this.abilityName.textContent = name;
    this.abilityFill.style.width = `${Math.round(Math.max(0, Math.min(1, progress)) * 100)}%`;
    this.abilityEl.classList.toggle("ready", ready);
    this.abilityEl.classList.toggle("active", active);
  }

  range(dist: number | null, target: "enemy" | "friend" | null) {
    const txt = dist === null ? "----" : String(Math.round(dist)).padStart(4, "0");
    if (this.rangeEl.textContent !== txt) this.rangeEl.textContent = txt;
    this.rangeEl.dataset.target = target ?? "";
    this.reticle.dataset.target = target ?? "";
  }

  /** move the weapon cross (and range readout) to screen px */
  aimAt(x: number, y: number) {
    this.reticle.style.left = `${x}px`;
    this.reticle.style.top = `${y}px`;
    this.rangeEl.style.left = `${x}px`;
    this.rangeEl.style.top = `${y + 24}px`;
  }

  setTop(html: string) {
    if (this.topEl.innerHTML !== html) this.topEl.innerHTML = html;
  }

  hit(killed: boolean) {
    this.hitEl.classList.remove("show", "kill");
    void this.hitEl.offsetWidth;
    this.hitEl.classList.add("show");
    if (killed) this.hitEl.classList.add("kill");
    clearTimeout(this.hitTimer);
    this.hitTimer = window.setTimeout(() => this.hitEl.classList.remove("show", "kill"), 180);
  }

  damaged() {
    this.vignette.classList.remove("show");
    void this.vignette.offsetWidth;
    this.vignette.classList.add("show");
  }

  feed(html: string) {
    const e = h("div", { class: "feed-item" });
    e.innerHTML = html;
    this.feedEl.prepend(e);
    while (this.feedEl.children.length > 6) this.feedEl.lastChild!.remove();
    setTimeout(() => e.remove(), 7000);
  }

  message(text: string, ms = 2000) {
    this.msgEl.textContent = text;
    this.msgEl.classList.add("show");
    clearTimeout(this.msgTimer);
    this.msgTimer = window.setTimeout(() => this.msgEl.classList.remove("show"), ms);
  }

  center(text: string | null) {
    if (this.centerEl.textContent !== (text ?? "")) this.centerEl.textContent = text ?? "";
    this.centerEl.classList.toggle("show", !!text);
  }

  board(show: boolean, rows: ScoreRow[], mode: "ffa" | "tdm" | "raid") {
    const tdm = mode === "tdm";
    const raid = mode === "raid";
    this.boardEl.classList.toggle("hidden", !show);
    if (!show) return;
    rows.sort((a, b) => (raid ? b.score - a.score : 0) || b.kills - a.kills || a.deaths - b.deaths);
    const table = (list: ScoreRow[], title: string, cls = "") =>
      h(
        "div",
        { class: `panel board-team ${cls}` },
        h("div", { class: "label" }, title),
        h(
          "table",
          null,
          h("tr", null, h("th", null, "Pilot"), h("th", null, "Mech"), raid ? h("th", null, "Score") : null, h("th", null, "K"), h("th", null, "D"), h("th", null, "DMG")),
          ...list.map((r) => h("tr", { class: r.me ? "me" : "" }, h("td", null, r.name), h("td", null, r.chassis), raid ? h("td", null, r.score) : null, h("td", null, r.kills), h("td", null, r.deaths), h("td", null, r.damage))),
        ),
      );
    this.boardEl.replaceChildren(
      ...(tdm ? [table(rows.filter((r) => r.team === 0), "Blue", "blue"), table(rows.filter((r) => r.team === 1), "Red", "red")] : [table(rows, "Scores")]),
    );
  }

  /** `block`: the overlay also stops clicks reaching the game (a click on it must not grab the mouse) */
  overlay(content: HTMLElement | null, block = false) {
    this.overlayEl.classList.toggle("hidden", !content);
    this.overlayEl.classList.toggle("block", block);
    this.overlayEl.replaceChildren(...(content ? [content] : []));
  }

  dispose() {
    clearTimeout(this.msgTimer);
    clearTimeout(this.hitTimer);
    this.root.remove();
  }
}
