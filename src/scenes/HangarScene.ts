import type { App, Scene } from "../core/app";
import { h } from "../core/dom";
import { currentLoadout, saveSettings, settings, SLOT_COUNT } from "../core/settings";
import { session } from "../core/session";
import { GAME } from "../content/data";
import { CHASSIS, chassis } from "../content/mechs";
import { weapon, weaponOrNull, weaponsForClass } from "../content/weapons";
import { sanitizeLoadout, type Loadout } from "../content/loadout";
import { MechModel, PLAYER_COLORS, WeaponModel } from "../render/MechModel";
import { Showroom } from "../render/Showroom";
import { Spinner } from "../render/Spinner";
import { CarouselOverlay, type Showpiece } from "../ui/Carousel";
import { CHASSIS_STATS, chassisItem, WEAPON_STATS, weaponItem } from "../ui/statDefs";
import { damageCurve } from "../ui/damageCurve";

function mechPiece(lo: Loadout): Showpiece {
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

function weaponPiece(id: string): Showpiece {
  const m = new WeaponModel(weapon(id));
  m.root.scale.setScalar(2.2);
  return {
    root: m.root,
    size: 4.2,
    center: 0,
    setYaw: (y) => (m.root.rotation.y = y),
    dispose: () => m.dispose(),
  };
}

export class HangarScene implements Scene {
  private room = new Showroom();
  private model: MechModel | null = null;
  private modelKey = "";
  private spinner: Spinner;
  private left = h("div", { class: "col hangar-left" });
  private right = h("div", { class: "col hangar-right" });
  private root = h("div", { class: "screen hangar" });
  private carousel: CarouselOverlay<string> | null = null;

  constructor(
    private app: App,
    private returnTo: "title" | "lobby" = "title",
  ) {
    this.spinner = new Spinner(app.renderer.domElement);
  }

  enter() {
    this.root.append(h("div", { class: "topbar" }, h("h1", null, "Hangar"), h("button", { class: "btn", onclick: () => this.back() }, "Back")), this.left, this.right);
    this.app.ui.append(this.root);
    this.render();
  }

  private render() {
    const lo = currentLoadout();
    const c = chassis(lo.chassis);

    this.left.replaceChildren(
      h(
        "div",
        { class: "panel" },
        h("div", { class: "label" }, "Loadouts"),
        h(
          "div",
          { class: "slots" },
          ...Array.from({ length: SLOT_COUNT }, (_, i) =>
            h(
              "button",
              {
                class: `slot ${i === settings.selectedSlot ? "sel" : ""}`,
                onclick: () => {
                  settings.selectedSlot = i;
                  saveSettings();
                  this.render();
                },
              },
              h("span", { class: "slot-n" }, String(i + 1)),
              h("span", null, chassis(settings.slots[i].chassis).name),
            ),
          ),
        ),
      ),
    );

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
            h("button", { class: "btn weapon-btn", onclick: () => this.pickWeapon(i) }, w?.name ?? "—"),
            h(
              "div",
              { class: "grp-group" },
              ...Array.from({ length: GAME.fireGroups }, (_, g) =>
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
      ),
    );
    this.setModel(lo);
  }

  private openCarousel(o: ConstructorParameters<typeof CarouselOverlay<string>>[1]) {
    this.carousel?.close();
    this.root.classList.add("hidden");
    this.carousel = new CarouselOverlay(this.app.ui, {
      ...o,
      onPick: (v) => {
        this.carousel = null;
        this.root.classList.remove("hidden");
        o.onPick(v);
      },
      onClose: () => {
        this.carousel = null;
        this.root.classList.remove("hidden");
      },
    });
  }

  private pickWeapon(i: number) {
    const lo = currentLoadout();
    const m = chassis(lo.chassis).mounts[i];
    const list = weaponsForClass(m.cls);
    const cur = weaponOrNull(lo.weapons[i]);
    this.openCarousel({
      title: `${m.name} · ${m.cls}`,
      items: list.map(weaponItem),
      index: Math.max(0, list.findIndex((w) => w.id === cur?.id)),
      equipped: cur ? weaponItem(cur) : null,
      stats: WEAPON_STATS,
      build: weaponPiece,
      chart: (id, eq) => damageCurve(weapon(id), weaponOrNull(eq)),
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
    this.render();
  }

  private setModel(lo: Loadout) {
    const key = JSON.stringify(lo);
    if (key === this.modelKey && this.model) return;
    this.modelKey = key;
    this.model?.dispose();
    this.model = new MechModel(chassis(lo.chassis), lo, PLAYER_COLORS[0]);
    this.room.stage.add(this.model.root);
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
    const c = chassis(currentLoadout().chassis);
    const cam = this.room.camera;
    const d = c.dims.height * 2.8 + 7;
    cam.position.set(0, c.dims.height * 1.0, d);
    cam.lookAt(0, c.dims.height * 0.55, 0);
    const y = this.spinner.yaw;
    this.model?.update({ x: 0, y: 0, z: 0, legYaw: y, torsoYaw: y, pitch: 0 }, 0, dt);
    this.app.renderer.render(this.room.scene, cam);
  }

  resize(w: number, hgt: number) {
    this.room.resize(w, hgt);
  }

  exit() {
    this.carousel?.close();
    this.spinner.dispose();
    this.model?.dispose();
    this.room.dispose();
  }
}
