import { COMPONENTS, type ChassisDef, type Component } from "../content/mechs";
import type { Loadout } from "../content/loadout";
import { h } from "../core/dom";
import { WState, type WeaponState } from "../sim/weaponState";

export interface ScoreRow {
  name: string;
  kills: number;
  deaths: number;
  team: 0 | 1;
  me: boolean;
  chassis: string;
}

const PART_LABEL: Record<Component, string> = { torso: "CT", larm: "LA", rarm: "RA", legs: "LG" };

export class Hud {
  root: HTMLElement;
  private weaponsEl = h("div", { class: "mfd-body weapons" });
  private dollEl = h("div", { class: "doll" });
  private dollParts = new Map<Component, { box: HTMLElement; val: HTMLElement }>();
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
  private hitEl = h("div", { class: "hud-hit" });
  private rangeEl = h("div", { class: "hud-range" });
  private vignette = h("div", { class: "hud-vignette" });
  private boardEl = h("div", { class: "hud-board hidden" });
  private overlayEl = h("div", { class: "hud-overlay hidden" });
  tagsEl = h("div", { class: "hud-tags" });
  private weaponRows: { row: HTMLElement; bar: HTMLElement; ammo: HTMLElement; state: HTMLElement; dur: HTMLElement }[] = [];
  private msgTimer = 0;
  private hitTimer = 0;
  private lastLeg = NaN;
  private lastCam = NaN;

  constructor(parent: HTMLElement) {
    this.root = h(
      "div",
      { class: "hud" },
      this.tagsEl,
      this.vignette,
      this.reticle,
      this.dot,
      this.hitEl,
      this.rangeEl,
      this.topEl,
      this.feedEl,
      this.msgEl,
      this.centerEl,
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
    for (const c of COMPONENTS) {
      const val = h("span", { class: "v" });
      const box = h("div", { class: `part part-${c}` }, h("span", { class: "n" }, PART_LABEL[c]), val);
      this.dollParts.set(c, { box, val });
      this.dollEl.append(box);
    }
  }

  setupWeapons(loadout: Loadout, c: ChassisDef, names: (string | null)[]) {
    this.weaponsEl.replaceChildren();
    this.weaponRows = [];
    c.mounts.forEach((m, i) => {
      const bar = h("div", { class: "bar-fill" });
      const ammo = h("span", { class: "ammo" });
      const state = h("span", { class: "state" });
      const dur = h("span", { class: "dur" });
      const row = h(
        "div",
        { class: `wrow cls-${m.cls}` },
        h("span", { class: "grp" }, loadout.groups[i] === 1 ? "L" : "R"),
        h("span", { class: "wname" }, names[i] ?? "—"),
        dur,
        ammo,
        state,
        h("div", { class: "bar" }, bar),
      );
      this.weaponsEl.append(row);
      this.weaponRows.push({ row, bar, ammo, state, dur });
    });
  }

  /** dist = range-finder distance, used to flag weapons out of effective range */
  updateWeapons(weapons: (WeaponState | null)[], dist: number | null) {
    weapons.forEach((w, i) => {
      const r = this.weaponRows[i];
      if (!r) return;
      if (!w) {
        r.row.classList.add("empty");
        return;
      }
      const noClip = !!w.def.noClip;
      r.bar.style.width = noClip ? "100%" : `${Math.round(w.fraction() * 100)}%`;
      r.ammo.textContent = noClip ? "--" : `${String(w.ammo).padStart(2, "0")}/${w.def.clip}`;
      const f = w.hp / w.def.hp;
      r.dur.textContent = String(Math.max(0, Math.ceil(w.hp)));
      r.dur.dataset.level = f <= 0 ? "dead" : f < 0.35 ? "crit" : f < 0.7 ? "warn" : "ok";
      let s = "";
      let cls = "";
      if (w.state === WState.Reloading && !noClip) [s, cls] = ["Reload", "reloading"];
      else if (w.state === WState.Overheated) [s, cls] = ["Overheat", "overheat"];
      else if (w.state === WState.Destroyed) [s, cls] = ["Offline", "destroyed"];
      else if (dist !== null && dist > w.def.range) [s, cls] = ["Range", "out"];
      else if (dist !== null && dist > w.def.optimal) [s, cls] = ["Falloff", "falloff"];
      if (r.state.textContent !== s) r.state.textContent = s;
      r.row.dataset.state = cls;
    });
  }

  updateHp(c: ChassisDef, hp: Record<Component, number>) {
    for (const comp of COMPONENTS) {
      const p = this.dollParts.get(comp)!;
      const f = Math.max(0, hp[comp] / c.hp[comp]);
      p.val.textContent = String(Math.max(0, Math.ceil(hp[comp])));
      p.box.dataset.level = f <= 0 ? "dead" : f < 0.35 ? "crit" : f < 0.7 ? "warn" : "ok";
    }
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
  ability(name: string, progress: number, ready: boolean) {
    this.abilityEl.classList.remove("hidden");
    if (this.abilityName.textContent !== name) this.abilityName.textContent = name;
    this.abilityFill.style.width = `${Math.round(Math.max(0, Math.min(1, progress)) * 100)}%`;
    this.abilityEl.classList.toggle("ready", ready);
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

  board(show: boolean, rows: ScoreRow[], tdm: boolean) {
    this.boardEl.classList.toggle("hidden", !show);
    if (!show) return;
    rows.sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    const table = (list: ScoreRow[], title: string, cls = "") =>
      h(
        "div",
        { class: `panel board-team ${cls}` },
        h("div", { class: "label" }, title),
        h(
          "table",
          null,
          h("tr", null, h("th", null, "Pilot"), h("th", null, "Mech"), h("th", null, "K"), h("th", null, "D")),
          ...list.map((r) => h("tr", { class: r.me ? "me" : "" }, h("td", null, r.name), h("td", null, r.chassis), h("td", null, r.kills), h("td", null, r.deaths))),
        ),
      );
    this.boardEl.replaceChildren(
      ...(tdm ? [table(rows.filter((r) => r.team === 0), "Blue", "blue"), table(rows.filter((r) => r.team === 1), "Red", "red")] : [table(rows, "Scores")]),
    );
  }

  overlay(content: HTMLElement | null) {
    this.overlayEl.classList.toggle("hidden", !content);
    this.overlayEl.replaceChildren(...(content ? [content] : []));
  }

  dispose() {
    clearTimeout(this.msgTimer);
    clearTimeout(this.hitTimer);
    this.root.remove();
  }
}
