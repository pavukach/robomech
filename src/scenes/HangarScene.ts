import type { App, Scene } from "../core/app";
import { h } from "../core/dom";
import { currentLoadout, saveSettings, settings } from "../core/settings";
import { session } from "../core/session";
import { GAME } from "../content/data";
import { CHASSIS, chassis } from "../content/mechs";
import { fires, weapon, weaponOrNull, weaponsForClass } from "../content/weapons";
import { sanitizeLoadout, weaponFits, type Loadout } from "../content/loadout";
import { WeaponModel } from "../render/MechModel";
import { Showroom } from "../render/Showroom";
import { Spinner } from "../render/Spinner";
import { CarouselOverlay, type Showpiece } from "../ui/Carousel";
import { CHASSIS_STATS, chassisItem, WEAPON_STATS, weaponItem } from "../ui/statDefs";
import { damageCurve } from "../ui/damageCurve";
import { mechPiece, PresetRail } from "../ui/presets";
import { summaryView } from "../ui/loadoutSummary";

function weaponPiece(id: string): Showpiece {
  const m = new WeaponModel(weapon(id));
  m.root.scale.setScalar(2.2 / GAME.weaponScale); // framed as before weapons grew
  return {
    root: m.root,
    size: 4.2,
    center: 0,
    setYaw: (y) => (m.root.rotation.y = y),
    dispose: () => m.dispose(),
  };
}

export class HangarScene implements Scene {
  /** a menu: 30 frames a second is plenty */
  maxFps = 30;
  private room = new Showroom();
  private rail: PresetRail;
  private spinner: Spinner;
  private right = h("div", { class: "col hangar-right" });
  private root = h("div", { class: "screen hangar" });
  private carousel: CarouselOverlay<string> | null = null;

  constructor(
    private app: App,
    private returnTo: "title" | "lobby" = "title",
  ) {
    this.spinner = new Spinner(app.renderer.domElement);
    // the presets are always there: the selected one in the middle, its neighbours beside it
    this.rail = new PresetRail(() => this.render());
    this.room.stage.add(this.rail.group);
  }

  enter() {
    this.root.append(h("div", { class: "topbar" }, h("h1", null, "Hangar"), h("button", { class: "btn", onclick: () => this.back() }, "Back")), this.right, this.rail.el);
    this.app.ui.append(this.root);
    this.render();
  }

  private render() {
    const lo = currentLoadout();
    const c = chassis(lo.chassis);

    this.right.replaceChildren(
      h(
        "div",
        { class: "panel" },
        h("div", { class: "label" }, "Mech"),
        h("div", { class: "mech-row" }, h("b", null, c.name), h("button", { class: "btn", onclick: () => this.pickChassis() }, "Change")),
        h("div", { class: "label sub" }, "Hardpoints"),
        ...c.mounts.map((m, i) => {
          const w = weaponOrNull(lo.weapons[i]);
          return h(
            "div",
            { class: "mount" },
            h("span", { class: `badge cls-${m.cls}` }, m.cls[0].toUpperCase()),
            h("span", { class: "mount-name" }, m.name),
            m.fixed
              ? h("button", { class: "btn weapon-btn", disabled: true }, w?.name ?? "—")
              : h("button", { class: "btn weapon-btn", onclick: () => this.pickWeapon(i) }, w?.name ?? "—"),
            h(
              "div",
              { class: "grp-group" },
              ...Array.from({ length: m.fixed ? 0 : GAME.fireGroups }, (_, g) =>
                h(
                  "button",
                  {
                    class: `btn tiny grp ${lo.groups[i] & (1 << g) ? "on" : ""}`,
                    title: `Fire group ${g + 1}`,
                    onclick: () => {
                      lo.groups[i] ^= 1 << g;
                      this.commit(lo);
                    },
                  },
                  String(g + 1),
                ),
              ),
            ),
          );
        }),
        h("div", { class: "label sub" }, "Loadout"),
        // Janus holds two weapon sets, only one of which is out at a time: each gets its own summary
        ...(c.ability?.id === "swap" ? [0, 1] : [0]).map((mode) => summaryView(c, lo.weapons, mode, c.ability?.id === "swap" ? `Set ${mode + 1}` : undefined)),
      ),
    );
  }

  private openCarousel(o: ConstructorParameters<typeof CarouselOverlay<string>>[1]) {
    this.carousel?.close();
    this.rail.keys = false;
    this.root.classList.add("hidden");
    this.carousel = new CarouselOverlay(this.app.ui, {
      ...o,
      onPick: (v) => {
        this.carousel = null;
        this.rail.keys = true;
        this.root.classList.remove("hidden");
        o.onPick(v);
      },
      onClose: () => {
        this.carousel = null;
        this.rail.keys = true;
        this.root.classList.remove("hidden");
      },
    });
  }

  private pickWeapon(i: number) {
    const lo = currentLoadout();
    const m = chassis(lo.chassis).mounts[i];
    const list = weaponsForClass(m.cls); // all of the class: the ones that do not fit this hardpoint show as incompatible
    const cur = weaponOrNull(lo.weapons[i]);
    this.openCarousel({
      title: `${m.name} · ${m.cls}`,
      items: list.map((w) => ({ ...weaponItem(w), disabled: weaponFits(m, w) ? undefined : "Incompatible" })),
      index: Math.max(0, list.findIndex((w) => w.id === cur?.id)),
      equipped: cur ? weaponItem(cur) : null,
      stats: WEAPON_STATS,
      build: weaponPiece,
      chart: (id, eq) => (fires(weapon(id)) ? damageCurve(weapon(id), weaponOrNull(eq)) : null),
      onPick: (id) => {
        lo.weapons[i] = id;
        this.commit(lo);
      },
    });
  }

  private pickChassis() {
    const lo = currentLoadout();
    const swap = (id: string) => sanitizeLoadout({ chassis: id, weapons: lo.weapons, groups: lo.groups });
    this.openCarousel({
      title: "Mech",
      items: CHASSIS.map(chassisItem),
      index: CHASSIS.findIndex((c) => c.id === lo.chassis),
      equipped: chassisItem(chassis(lo.chassis)),
      stats: CHASSIS_STATS,
      build: (id) => mechPiece(id === lo.chassis ? lo : swap(id)),
      onPick: (id) => {
        if (id !== lo.chassis) this.commit(swap(id));
      },
    });
  }

  private commit(lo: Loadout) {
    settings.slots[settings.selectedSlot] = sanitizeLoadout(lo);
    saveSettings();
    this.rail.refresh();
    this.render();
  }

  private async back() {
    this.carousel?.close();
    if (this.returnTo === "lobby" && session.client) {
      session.client.send({ t: "loadout", loadout: currentLoadout() });
      const { LobbyScene } = await import("./LobbyScene");
      void this.app.go(new LobbyScene(this.app));
    } else {
      const { TitleScene } = await import("./TitleScene");
      void this.app.go(new TitleScene(this.app));
    }
  }

  update(dt: number) {
    if (this.carousel) {
      // the overlay has its own 3D view; keep the hangar behind it static
      this.carousel.update(dt);
      return;
    }
    this.spinner.update(dt);
    const sz = this.rail.size;
    const cam = this.room.camera;
    const d = sz * 3.1 + 7;
    cam.position.set(0, sz * 1.0, d);
    cam.lookAt(0, sz * 0.55, 0);
    // the selected mech stands in the middle of the podium; the hardpoint panel covers the right, so the
    // picture is moved left until the podium is centred in the clear part of the screen
    const panel = this.right.getBoundingClientRect();
    this.room.setShiftX(panel.width ? (this.app.width - panel.left) / 2 : 0);
    this.rail.update(dt, this.spinner.yaw);
    this.app.renderer.render(this.room.scene, cam);
  }

  resize(w: number, hgt: number) {
    this.room.resize(w, hgt);
  }

  exit() {
    this.carousel?.close();
    this.spinner.dispose();
    this.rail.dispose();
    this.room.dispose();
  }
}
