import type { App, Scene } from "../core/app";
import { h, showLoading, toast } from "../core/dom";
import { saveSettings, settings } from "../core/settings";
import { dressed } from "../core/wardrobe";
import { session } from "../core/session";
import { CHASSIS, MECH_SCALE as K } from "../content/mechs";
import { MAPS } from "../content/maps";
import { MechModel, PLAYER_COLORS } from "../render/MechModel";
import { Showroom } from "../render/Showroom";
import { netMode, warmUp } from "../net/transport";
import { sanitizeLoadout } from "../content/loadout";
import { stepper } from "../ui/stepper";
import { GAME } from "../content/data";
import { isTouch } from "../core/touch";

export class TitleScene implements Scene {
  /** a menu: 30 frames a second is plenty */
  maxFps = 30;
  private room = new Showroom();
  private models: MechModel[] = [];
  private t = 0;

  constructor(private app: App) {}

  enter() {
    CHASSIS.forEach((c, i) => {
      const lo = settings.slots.find((l) => l.chassis === c.id) ?? sanitizeLoadout({ chassis: c.id });
      const m = new MechModel(c, dressed(lo), PLAYER_COLORS[i]);
      const x = (i - 1) * 6.5 * K;
      m.update({ x, y: 0, z: (i === 1 ? 1 : -1) * K, legYaw: (-x * 0.06) / K, torsoYaw: (-x * 0.06) / K, pitch: 0 }, 0, 0);
      this.room.stage.add(m.root);
      this.models.push(m);
    });

    const name = h("input", { class: "input", value: settings.name, maxlength: "16", placeholder: "Pilot name" }) as HTMLInputElement;
    name.oninput = () => {
      settings.name = name.value.trim().slice(0, 16) || "Pilot";
      saveSettings();
    };

    const mapSel = h("select", { class: "input" }, ...MAPS.map((m) => h("option", { value: m.id }, m.name))) as HTMLSelectElement;
    const bots = h("input", { class: "input small", type: "number", min: "0", max: "7", value: "3" }) as HTMLInputElement;

    const practice = async (tutorial = false) => {
      // the tutorial starts straight in the battle: the mouse has to be grabbed now, while this click still counts
      const canvas = this.app.renderer.domElement;
      if (tutorial && !isTouch) (canvas.requestPointerLock() as unknown as Promise<void> | undefined)?.catch?.(() => {});
      // the host loads and builds the map before the match starts
      const done = await showLoading();
      try {
        const client = tutorial ? await session.startPractice(GAME.tutorial.map, 0, true) : await session.startPractice(mapSel.value, Math.max(0, Math.min(7, Number(bots.value) || 0)));
        const init = client.lastInit ?? (await new Promise((r) => (client.onStart = r)));
        const { GameScene } = await import("./GameScene");
        done();
        await this.app.go(new GameScene(this.app, client, init as never, tutorial));
      } catch (e) {
        done();
        if (document.pointerLockElement) document.exitPointerLock();
        toast(String((e as Error).message ?? e), "error");
      }
    };

    // the first launch offers the tutorial once; after that it is the menu's button (docs/tutorial.md)
    const offer = () => {
      const answer = (start: boolean) => {
        settings.tutorial = true;
        saveSettings();
        modal.remove();
        if (start) void practice(true);
      };
      const modal = h(
        "div",
        { class: "screen tut-offer" },
        h(
          "div",
          { class: "panel tut-offer-panel" },
          h("div", { class: "label" }, "Tutorial"),
          h("p", { class: "tut-offer-text" }, "Pass this quick tutorial to make sure you are familiar with controls and basic gameplay."),
          h("button", { class: "btn primary big", onclick: () => answer(true) }, "Start tutorial"),
          h("button", { class: "btn small tut-skip", onclick: () => answer(false) }, "Skip tutorial"),
        ),
      );
      this.app.ui.append(modal);
    };

    // Play Online: no room to choose: join a running public match or open one (session.quickPlay)
    let joining = false;
    const playOnline = async () => {
      if (joining) return;
      joining = true;
      const done = await showLoading();
      try {
        const client = await session.quickPlay();
        // the match is already on (a public room starts at once): its start message follows the welcome
        let unsub = () => {};
        const init = client.lastInit ?? (await new Promise((resolve, reject) => {
          const timer = window.setTimeout(() => reject(new Error("The match did not start")), 25000);
          client.onStart = (i) => (clearTimeout(timer), resolve(i));
          unsub = client.addCloseListener((reason) => (clearTimeout(timer), reject(new Error(reason))));
        }));
        unsub();
        const { GameScene } = await import("./GameScene");
        done();
        await this.app.go(new GameScene(this.app, client, init as never));
      } catch (e) {
        done();
        session.leave();
        toast(String((e as Error).message ?? e), "error");
      } finally {
        joining = false;
      }
    };
    const lobby = async (tab: "host" | "join") => {
      const { LobbyScene } = await import("./LobbyScene");
      void this.app.go(new LobbyScene(this.app, tab));
    };

    const sens = h("input", { type: "range", min: "0.2", max: "3", step: "0.05", value: String(settings.sensitivity) }) as HTMLInputElement;
    sens.oninput = () => {
      settings.sensitivity = Number(sens.value);
      saveSettings();
    };
    const inv = h("input", { type: "checkbox", checked: settings.invertY }) as HTMLInputElement;
    inv.onchange = () => {
      settings.invertY = inv.checked;
      saveSettings();
    };

    const swap = h("input", { type: "checkbox", checked: settings.swapFire }) as HTMLInputElement;
    swap.onchange = () => {
      settings.swapFire = swap.checked;
      saveSettings();
    };

    // the tier is fixed when the renderer is made (antialias), so a change reloads the page
    const quality = h("select", { class: "input" }, ...(["auto", "low", "high"] as const).map((q) => h("option", { value: q }, q.toUpperCase()))) as HTMLSelectElement;
    quality.value = settings.quality;
    quality.onchange = () => {
      settings.quality = quality.value as typeof settings.quality;
      saveSettings();
      location.reload();
    };

    const mode = netMode();
    warmUp(); // open the signalling connection now, so the lobby and joins don't wait for it
    this.app.ui.append(
      h(
        "div",
        { class: "screen title-screen" },
        h("h1", { class: "logo" }, "ROBOMECH"),
        h(
          "div",
          { class: "panel menu" },
          h("label", { class: "field" }, h("span", { class: "label" }, "Callsign"), name),
          h("button", { class: "btn primary big play", onclick: playOnline }, "Play Online"),
          // private matches with friends: smaller, the public match above is the main thing
          h("div", { class: "online-row" }, h("button", { class: "btn small", onclick: () => lobby("host") }, "Host"), h("button", { class: "btn small", onclick: () => lobby("join") }, "Join")),
          h(
            "button",
            {
              class: "btn",
              onclick: async () => {
                const { HangarScene } = await import("./HangarScene");
                void this.app.go(new HangarScene(this.app));
              },
            },
            "Hangar",
          ),
          h("button", { class: "btn small tutorial-replay", onclick: () => void practice(true) }, "Tutorial"),
          h("div", { class: "practice" }, mapSel, h("button", { class: "btn", onclick: () => void practice() }, "Practice"), h("span", { class: "label" }, "AI"), stepper(bots)),
          h(
            "details",
            { class: "settings" },
            h("summary", { class: "label" }, "Settings"),
            h("label", { class: "field" }, h("span", { class: "label" }, "Sensitivity"), sens),
            h("label", { class: "field" }, h("span", { class: "label" }, "Invert Y"), inv),
            h("label", { class: "field" }, h("span", { class: "label" }, "Swap fire buttons"), swap),
            h("label", { class: "field" }, h("span", { class: "label" }, "Quality"), quality),
          ),
        ),
        h("div", { class: "status-line" }, h("span", { class: `lamp ${mode === "netlib" ? "on" : "warn"}` }, mode === "netlib" ? "Net online" : "Net local")),
      ),
    );
    if (!settings.tutorial) offer();
  }

  update(dt: number) {
    this.t += dt;
    const cam = this.room.camera;
    const a = this.t * 0.08;
    cam.position.set(Math.sin(a) * 4 * K, 7 * K, (22 + Math.cos(a) * 2) * K);
    cam.lookAt(0, 4.5 * K, 0);
    this.models.forEach((m, i) => {
      const p = m.root.position;
      const yaw = Math.sin(this.t * 0.4 + i * 2) * 0.35;
      m.update({ x: p.x, y: 0, z: p.z, legYaw: m.root.rotation.y, torsoYaw: m.root.rotation.y + yaw, pitch: Math.sin(this.t * 0.3 + i) * 0.15 }, 0, dt);
    });
    this.app.renderer.render(this.room.scene, cam);
  }

  resize(w: number, hgt: number) {
    this.room.resize(w, hgt);
  }

  exit() {
    this.models.forEach((m) => m.dispose());
    this.room.dispose();
  }
}
