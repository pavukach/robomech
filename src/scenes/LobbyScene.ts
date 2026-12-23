import type { App, Scene } from "../core/app";
import { h, toast } from "../core/dom";
import { currentLoadout, saveSettings, settings, SLOT_COUNT } from "../core/settings";
import { dressed } from "../core/wardrobe";
import { session } from "../core/session";
import { chassis } from "../content/mechs";
import { RAID } from "../content/npcs";
import { MAPS } from "../content/maps";
import type { PublicRoom } from "../content/rooms";
import { createDirectory, netMode, type Directory, type RoomAdvert } from "../net/transport";
import type { MatchInit, RoomSettings, RoomState } from "../net/protocol";
import type { RoomClient } from "../net/RoomClient";
import { Showroom } from "../render/Showroom";
import { stepper } from "../ui/stepper";

const label = (t: string) => h("div", { class: "label" }, t);
const field = (k: string, v: Node | string) => h("label", { class: "field" }, h("span", { class: "label" }, k), v);
const netLamp = () => h("span", { class: `lamp ${netMode() === "netlib" ? "on" : "warn"}` }, netMode() === "netlib" ? "Net online" : "Net local");
const mapName = (id: string) => MAPS.find((m) => m.id === id)?.name ?? id;

export class LobbyScene implements Scene {
  /** a menu: 30 frames a second is plenty */
  maxFps = 30;
  private room = new Showroom();
  private t = 0;
  private root = h("div", { class: "screen lobby" });
  private directory: Directory | null = null;
  private busy = false;
  private unsub: (() => void) | null = null;

  /** `tab`: which half of the browser to show: join a room (by code, or a custom public one), or host a new one. Public matches are `Play Online` on the title. */
  constructor(
    private app: App,
    private tab: "host" | "join" = "join",
  ) {}

  enter() {
    this.app.ui.append(this.root);
    if (session.client && !session.client.ch.closed && !session.practice) this.showRoom(session.client);
    else {
      session.leave();
      this.showBrowser();
      const again = session.takeAutoJoin();
      if (again) void this.joinPublic(again);
    }
  }

  // ---------------------------------------------------------------- browser

  private showBrowser() {
    const list = h("div", { class: "room-list" });
    // the public matches (fixed rooms) are Play Online's business; here are the rooms pilots made public
    const renderList = (ads: RoomAdvert[]) => {
      const custom = ads.filter((a) => !a.fixed);
      list.replaceChildren(
        h("div", { class: "room-item head" }, ...["Room", "Host", "Mode", "Map", "Pilots", ""].map((t) => h("span", { class: "label" }, t))),
        ...custom.map((a) =>
          h(
            "div",
            { class: "room-item" },
            h("b", null, a.name),
            h("span", null, a.host),
            h("span", null, a.mode.toUpperCase()),
            h("span", null, mapName(a.map)),
            h("span", { class: "mono" }, `${a.players}/${a.max} `, a.inGame ? h("span", { class: "lamp warn" }, "Live") : null),
            h("button", { class: "btn primary", disabled: a.players >= a.max, onclick: () => this.join(a.code) }, "Join"),
          ),
        ),
        ...(custom.length ? [] : [h("div", { class: "empty" }, "No custom rooms")]),
      );
    };
    renderList([]);
    if (this.tab === "join") {
      this.directory = createDirectory();
      this.directory.start(renderList).catch((e) => {
        list.append(h("div", { class: "empty error" }, `Room status offline: ${(e as Error).message ?? e}`));
      });
    }

    const code = h("input", { class: "input code", placeholder: "CODE", maxlength: "8" }) as HTMLInputElement;
    code.onkeydown = (e) => {
      if (e.key === "Enter" && code.value.trim()) void this.join(code.value);
    };
    const name = h("input", { class: "input", value: `${settings.name}'s room`, maxlength: "32" }) as HTMLInputElement;
    const map = h("select", { class: "input" }, ...MAPS.map((m) => h("option", { value: m.id }, m.name))) as HTMLSelectElement;
    const max = h("input", { class: "input small", type: "number", min: "2", max: "8", value: "8" }) as HTMLInputElement;
    const listed = h("input", { type: "checkbox" }) as HTMLInputElement;

    const joinPanels = [
      h("div", { class: "panel" }, label("Join by code"), h("div", { class: "row" }, code, h("button", { class: "btn primary", onclick: () => code.value.trim() && this.join(code.value) }, "Join"))),
      h("div", { class: "panel" }, label("Custom rooms"), list),
    ];
    const hostPanel = h(
      "div",
      { class: "panel" },
      label("New room"),
      field("Name", name),
      field("Map", map),
      field("Max pilots", stepper(max)),
      field("Public", listed),
      h(
        "button",
        {
          class: "btn primary big",
          onclick: () =>
            this.create({
              name: name.value || "Room",
              mode: "raid",
              map: map.value,
              maxPlayers: Math.max(2, Math.min(8, Number(max.value) || 8)),
              public: listed.checked,
              scoreLimit: 0,
              timeLimit: RAID.duration,
            }),
        },
        "Create & host",
      ),
    );
    this.root.replaceChildren(
      h("div", { class: "topbar" }, h("h1", null, this.tab === "host" ? "Host a room" : "Join a room"), netLamp(), h("button", { class: "btn", onclick: () => this.toTitle() }, "Back")),
      h("div", { class: "lobby-grid" }, ...(this.tab === "host" ? [hostPanel] : joinPanels)),
    );
  }

  private join(code: string) {
    toast(`Connecting ${code.toUpperCase()}`);
    return this.connect(() => session.joinRoom(code));
  }

  private joinPublic(r: PublicRoom) {
    toast(`Connecting ${r.name}`);
    return this.connect(() => session.joinPublic(r));
  }

  private async connect(open: () => Promise<RoomClient>) {
    if (this.busy) return;
    this.busy = true;
    try {
      const client = await open();
      this.directory?.close();
      this.directory = null;
      this.showRoom(client);
    } catch (e) {
      toast((e as Error).message ?? String(e), "error");
    } finally {
      this.busy = false;
    }
  }

  private async create(rs: RoomSettings) {
    if (this.busy) return;
    this.busy = true;
    try {
      this.directory?.close();
      this.directory = null;
      const client = await session.hostRoom(rs);
      this.showRoom(client);
    } catch (e) {
      toast(`Room failed: ${(e as Error).message ?? e}`, "error");
      this.showBrowser();
    } finally {
      this.busy = false;
    }
  }

  // ------------------------------------------------------------------- room

  private showRoom(client: RoomClient) {
    const players = h("div", { class: "players" });
    const settingsEl = h("div", { class: "room-settings" });
    const chatLog = h("div", { class: "chat-log" });
    const chatIn = h("input", { class: "input", placeholder: "Message", maxlength: "200" }) as HTMLInputElement;
    chatIn.onkeydown = (e) => {
      if (e.key === "Enter" && chatIn.value.trim()) {
        client.send({ t: "chat", text: chatIn.value });
        chatIn.value = "";
      }
    };
    const addChat = (m: { from: string; text: string }) => {
      chatLog.append(m.from ? h("div", null, h("b", null, `${m.from} `), m.text) : h("div", { class: "sys" }, m.text));
      chatLog.scrollTop = chatLog.scrollHeight;
    };
    client.chatLog.forEach(addChat);
    client.onChat = addChat;

    const slotsEl = h("div", { class: "slots" });
    const renderSlots = () =>
      slotsEl.replaceChildren(
        ...Array.from({ length: SLOT_COUNT }, (_, i) =>
          h(
            "button",
            {
              class: `slot ${i === settings.selectedSlot ? "sel" : ""}`,
              onclick: () => {
                settings.selectedSlot = i;
                saveSettings();
                client.send({ t: "loadout", loadout: dressed(currentLoadout()) });
                renderSlots();
              },
            },
            h("span", { class: "slot-n" }, String(i + 1)),
            h("span", null, chassis(settings.slots[i].chassis).name),
          ),
        ),
      );
    renderSlots();

    const readyBtn = h("button", { class: "btn big" }, "Ready");
    const startBtn = h("button", { class: "btn primary big" }, "Start match");
    const codeEl = h("span", { class: "code-big" }, "…");
    const addAi = h("button", { class: "btn small add-ai", onclick: () => session.host?.addAI() }, "Add AI");

    const render = (room: RoomState) => {
      codeEl.textContent = room.code;
      const me = room.players.find((p) => p.id === client.you);
      const tdm = room.settings.mode === "tdm";
      const canEditAi = client.isHost && room.phase === "lobby" && !room.settings.fixed;
      addAi.style.display = canEditAi ? "" : "none";
      addAi.disabled = room.players.length >= room.settings.maxPlayers;
      players.replaceChildren(
        ...room.players.map((p) =>
          h(
            "div",
            { class: `player ${tdm ? (p.team ? "red" : "blue") : ""} ${p.id === client.you ? "me" : ""}` },
            h("span", { class: `lamp ${p.ready ? "on" : ""}` }, p.ready ? "Ready" : "Wait"),
            h("b", null, p.name),
            h("span", { class: "mono" }, chassis(p.loadout.chassis).name),
            p.host ? h("span", { class: "badge" }, "Host") : h("span", null),
            tdm && p.id === client.you && room.phase === "lobby"
              ? h("button", { class: "btn small", onclick: () => client.send({ t: "team", v: p.team ? 0 : 1 }) }, "Switch team")
              : null,
            canEditAi && p.bot ? h("button", { class: "btn small", onclick: () => session.host?.removeAI(p.id) }, "Remove") : null,
          ),
        ),
      );
      const s = room.settings;
      const host = client.isHost ? session.host : null;
      if (host && room.phase === "lobby" && !s.fixed) {
        const map = h("select", { class: "input" }, ...MAPS.map((m) => h("option", { value: m.id }, m.name))) as HTMLSelectElement;
        map.value = s.map;
        map.onchange = () => host.updateSettings({ map: map.value });
        const time = h("input", { class: "input small", type: "number", min: "1", max: "60", value: String(Math.round(s.timeLimit / 60)) }) as HTMLInputElement;
        time.onchange = () => host.updateSettings({ timeLimit: Number(time.value) * 60 });
        settingsEl.replaceChildren(
          field("Map", map),
          field("Time min", stepper(time)),
          field("Access", `${s.public ? "Public" : "Private"} · ${s.maxPlayers} max`),
        );
      } else {
        settingsEl.replaceChildren(
          field("Mode", s.mode === "tdm" ? "Team Deathmatch" : s.mode === "ffa" ? "Free-for-all" : "Raid"),
          field("Map", mapName(s.map)),
          field("Time", `${Math.round(s.timeLimit / 60)} min`),
          field("Access", `${s.public ? "Public" : "Private"} · ${s.maxPlayers} max`),
        );
        if (room.phase === "game") settingsEl.append(h("span", { class: "lamp warn" }, "Match live"));
      }
      readyBtn.textContent = me?.ready ? "Not ready" : "Ready";
      readyBtn.classList.toggle("on", !!me?.ready);
      readyBtn.style.display = client.isHost ? "none" : "";
      readyBtn.onclick = () => client.send({ t: "ready", v: !me?.ready });
      const allReady = room.players.every((p) => p.ready);
      startBtn.style.display = client.isHost ? "" : "none";
      (startBtn as HTMLButtonElement).disabled = !allReady || room.phase !== "lobby";
      startBtn.textContent = allReady ? "Start match" : "Waiting";
      startBtn.onclick = () => void session.host?.startMatch();
    };

    client.onRoom = render;
    client.onStart = (init) => void this.toGame(client, init);
    this.unsub = client.addCloseListener((reason) => {
      toast(reason, "error");
      void this.toTitle();
    });

    this.root.replaceChildren(
      h(
        "div",
        { class: "topbar" },
        h("h1", null, "Room ", codeEl),
        h(
          "button",
          {
            class: "btn small",
            onclick: () => {
              void navigator.clipboard?.writeText(codeEl.textContent ?? "");
              toast("Code copied");
            },
          },
          "Copy code",
        ),
        h(
          "button",
          {
            class: "btn danger",
            onclick: () => void this.toTitle(),
          },
          client.isHost ? "Close room" : "Leave",
        ),
      ),
      h(
        "div",
        { class: "lobby-grid" },
        h("div", { class: "panel" }, label("Pilots"), players, addAi, label("Comms"), chatLog, chatIn),
        h(
          "div",
          { class: "col" },
          h("div", { class: "panel" }, label("Match"), settingsEl),
          h(
            "div",
            { class: "panel" },
            label("Loadout"),
            slotsEl,
            h(
              "button",
              {
                class: "btn",
                onclick: async () => {
                  const { HangarScene } = await import("./HangarScene");
                  void this.app.go(new HangarScene(this.app, "lobby"));
                },
              },
              "Hangar",
            ),
          ),
          h("div", { class: "panel actions" }, readyBtn, startBtn),
        ),
      ),
    );
    if (client.room) render(client.room);
    // joined while a match is running: the host already sent the match init
    if (client.lastInit && client.room?.phase === "game") void this.toGame(client, client.lastInit);
  }

  private async toGame(client: RoomClient, init: MatchInit) {
    const { GameScene } = await import("./GameScene");
    void this.app.go(new GameScene(this.app, client, init));
  }

  private async toTitle() {
    session.leave();
    const { TitleScene } = await import("./TitleScene");
    void this.app.go(new TitleScene(this.app));
  }

  update(dt: number) {
    this.t += dt;
    const cam = this.room.camera;
    cam.position.set(Math.sin(this.t * 0.05) * 30, 14, Math.cos(this.t * 0.05) * 30);
    cam.lookAt(0, 0, 0);
    this.app.renderer.render(this.room.scene, cam);
  }

  resize(w: number, hgt: number) {
    this.room.resize(w, hgt);
  }

  exit() {
    this.directory?.close();
    this.unsub?.();
    const c = session.client;
    if (c) {
      c.onRoom = null;
      c.onChat = null;
      c.onStart = null;
    }
    this.room.dispose();
  }
}
