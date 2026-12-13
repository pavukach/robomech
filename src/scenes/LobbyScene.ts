import type { App, Scene } from "../core/app";
import { h, toast } from "../core/dom";
import { currentLoadout, saveSettings, settings, SLOT_COUNT } from "../core/settings";
import { session } from "../core/session";
import { chassis } from "../content/mechs";
import { MAPS } from "../content/maps";
import { PUBLIC_MAX_PLAYERS, PUBLIC_ROOMS, type PublicRoom } from "../content/rooms";
import { createDirectory, netMode, type Directory, type RoomAdvert } from "../net/transport";
import type { MatchInit, RoomSettings, RoomState } from "../net/protocol";
import type { RoomClient } from "../net/RoomClient";
import { Showroom } from "../render/Showroom";

const label = (t: string) => h("div", { class: "label" }, t);
const field = (k: string, v: Node | string) => h("label", { class: "field" }, h("span", { class: "label" }, k), v);
const netLamp = () => h("span", { class: `lamp ${netMode() === "netlib" ? "on" : "warn"}` }, netMode() === "netlib" ? "Net online" : "Net local");
const mapName = (id: string) => MAPS.find((m) => m.id === id)?.name ?? id;

export class LobbyScene implements Scene {
  private room = new Showroom();
  private t = 0;
  private root = h("div", { class: "screen lobby" });
  private directory: Directory | null = null;
  private busy = false;
  private unsub: (() => void) | null = null;

  constructor(private app: App) {}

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
    // fixed rooms are always listed (an empty one has no host and no advert); custom public rooms follow
    const renderList = (ads: RoomAdvert[]) => {
      const byFixed = new Map<string, RoomAdvert>();
      for (const a of ads) if (a.fixed && !byFixed.has(a.fixed)) byFixed.set(a.fixed, a);
      const row = (name: string, ad: RoomAdvert | undefined, mode: string, map: string, max: number, onJoin: () => void) =>
        h(
          "div",
          { class: "room-item" },
          h("b", null, name),
          h("span", null, ad?.host ?? "—"),
          h("span", null, mode.toUpperCase()),
          h("span", null, mapName(map)),
          h("span", { class: "mono" }, ad ? `${ad.players}/${max} ` : "Empty ", ad?.inGame ? h("span", { class: "lamp warn" }, "Live") : null),
          h("button", { class: "btn primary", disabled: !!ad && ad.players >= max, onclick: onJoin }, ad ? "Join" : "Open"),
        );
      list.replaceChildren(
        h("div", { class: "room-item head" }, ...["Room", "Host", "Mode", "Map", "Pilots", ""].map((t) => h("span", { class: "label" }, t))),
        ...PUBLIC_ROOMS.map((r) => row(r.name, byFixed.get(r.code), r.mode, r.map, PUBLIC_MAX_PLAYERS, () => this.joinPublic(r))),
        ...ads.filter((a) => !a.fixed).map((a) => row(a.name, a, a.mode, a.map, a.max, () => this.join(a.code))),
      );
    };
    renderList([]);
    this.directory = createDirectory();
    this.directory.start(renderList).catch((e) => {
      list.append(h("div", { class: "empty error" }, `Room status offline: ${(e as Error).message ?? e}`));
    });

    const code = h("input", { class: "input code", placeholder: "CODE", maxlength: "8" }) as HTMLInputElement;
    code.onkeydown = (e) => {
      if (e.key === "Enter" && code.value.trim()) void this.join(code.value);
    };
    const name = h("input", { class: "input", value: `${settings.name}'s room`, maxlength: "32" }) as HTMLInputElement;
    const mode = h("select", { class: "input" }, h("option", { value: "ffa" }, "Free-for-all"), h("option", { value: "tdm" }, "Team Deathmatch")) as HTMLSelectElement;
    const map = h("select", { class: "input" }, ...MAPS.map((m) => h("option", { value: m.id }, m.name))) as HTMLSelectElement;
    const max = h("select", { class: "input" }, ...[2, 3, 4, 5, 6, 7, 8].map((n) => h("option", { value: String(n) }, String(n)))) as HTMLSelectElement;
    max.value = "8";
    const listed = h("input", { type: "checkbox" }) as HTMLInputElement;

    this.root.replaceChildren(
      h("div", { class: "topbar" }, h("h1", null, "Multiplayer"), netLamp(), h("button", { class: "btn", onclick: () => this.toTitle() }, "Back")),
      h(
        "div",
        { class: "lobby-grid" },
        h("div", { class: "panel" }, label("Public rooms"), list),
        h(
          "div",
          { class: "col" },
          h(
            "div",
            { class: "panel" },
            label("Join by code"),
            h("div", { class: "row" }, code, h("button", { class: "btn primary", onclick: () => code.value.trim() && this.join(code.value) }, "Join")),
          ),
          h(
            "div",
            { class: "panel" },
            label("New room"),
            field("Name", name),
            field("Mode", mode),
            field("Map", map),
            field("Max pilots", max),
            field("Public", listed),
            h(
              "button",
              {
                class: "btn primary big",
                onclick: () =>
                  this.create({
                    name: name.value || "Room",
                    mode: mode.value === "tdm" ? "tdm" : "ffa",
                    map: map.value,
                    maxPlayers: Number(max.value),
                    public: listed.checked,
                    scoreLimit: mode.value === "tdm" ? 30 : 15,
                    timeLimit: 600,
                  }),
              },
              "Create & host",
            ),
          ),
        ),
      ),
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
                client.send({ t: "loadout", loadout: currentLoadout() });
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

    const render = (room: RoomState) => {
      codeEl.textContent = room.code;
      const me = room.players.find((p) => p.id === client.you);
      const tdm = room.settings.mode === "tdm";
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
          ),
        ),
      );
      const s = room.settings;
      const host = client.isHost ? session.host : null;
      if (host && room.phase === "lobby" && !s.fixed) {
        const mode = h("select", { class: "input" }, h("option", { value: "ffa" }, "Free-for-all"), h("option", { value: "tdm" }, "Team Deathmatch")) as HTMLSelectElement;
        mode.value = s.mode;
        mode.onchange = () => host.updateSettings({ mode: mode.value as "ffa" | "tdm", scoreLimit: mode.value === "tdm" ? 30 : 15 });
        const map = h("select", { class: "input" }, ...MAPS.map((m) => h("option", { value: m.id }, m.name))) as HTMLSelectElement;
        map.value = s.map;
        map.onchange = () => host.updateSettings({ map: map.value });
        const score = h("input", { class: "input small", type: "number", min: "1", max: "100", value: String(s.scoreLimit) }) as HTMLInputElement;
        score.onchange = () => host.updateSettings({ scoreLimit: Number(score.value) });
        const time = h("input", { class: "input small", type: "number", min: "1", max: "60", value: String(Math.round(s.timeLimit / 60)) }) as HTMLInputElement;
        time.onchange = () => host.updateSettings({ timeLimit: Number(time.value) * 60 });
        settingsEl.replaceChildren(
          field("Mode", mode),
          field("Map", map),
          field("Score limit", score),
          field("Time min", time),
          field("Access", `${s.public ? "Public" : "Private"} · ${s.maxPlayers} max`),
        );
      } else {
        settingsEl.replaceChildren(
          field("Mode", s.mode === "tdm" ? "Team Deathmatch" : "Free-for-all"),
          field("Map", mapName(s.map)),
          field("Score limit", String(s.scoreLimit)),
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
      startBtn.onclick = () => session.host?.startMatch();
    };

    client.onRoom = render;
    client.onStart = (init) => void this.toGame(client, init);
    this.unsub = client.addCloseListener((reason) => {
      toast(reason, "error");
      session.leave();
      void this.app.go(new LobbyScene(this.app));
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
            onclick: () => {
              session.leave();
              void this.app.go(new LobbyScene(this.app));
            },
          },
          client.isHost ? "Close room" : "Leave",
        ),
      ),
      h(
        "div",
        { class: "lobby-grid" },
        h("div", { class: "panel" }, label("Pilots"), players, label("Comms"), chatLog, chatIn),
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
