import { GAME } from "../content/data";
import { sanitizeLoadout, weaponFits } from "../content/loadout";
import { prof } from "../core/profiler";
import { CHASSIS } from "../content/mechs";
import { WEAPONS } from "../content/weapons";
import { MAPS } from "../content/maps";
import { BAKE_HASH, loadMap } from "../content/world";
import { HostSim } from "../sim/HostSim";
import { DT } from "../sim/kinematics";
import { initPhysics } from "../sim/physics";
import { Channel, memPair } from "./channel";
import type { ClientMsg, HostMsg, InputCmd, PlayerInfo, RoomSettings, RoomState } from "./protocol";
import type { RoomClient } from "./RoomClient";
import type { Directory, HostTransport } from "./transport";

const SNAPSHOT_EVERY = 2; // ticks -> 30 Hz
const BOT_NAMES = ["Rust", "Hammer", "Vex", "Talon", "Brick", "Nova", "Ghost"];

/** Background-safe fixed-rate ticker (worker timers are not throttled like page timers). */
class Ticker {
  private worker: Worker;
  constructor(cb: () => void) {
    const src = "let id;onmessage=e=>{clearInterval(id);if(e.data>0)id=setInterval(()=>postMessage(0),e.data)}";
    this.worker = new Worker(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
    this.worker.onmessage = cb;
  }
  start(ms: number) {
    this.worker.postMessage(ms);
  }
  stop() {
    this.worker.postMessage(0);
  }
  dispose() {
    this.worker.terminate();
  }
}

export class RoomHost {
  players = new Map<number, PlayerInfo>();
  private chans = new Map<number, Channel>();
  private peerToPid = new Map<string, number>();
  phase: "lobby" | "game" = "lobby";
  sim: HostSim | null = null;
  private nextId = 0;
  private ticker = new Ticker(() => this.onTick());
  private acc = 0;
  private last = 0;
  private endTimer = 0;
  private closed = false;
  /** the match was carried on from a snapshot (host handoff): returning pilots resume their mech instead of a fresh start */
  private restored = false;
  /** after a handoff: pilots that have not come back by then are dropped */
  private absentTimer = 0;
  /** another peer is already hosting this (fixed) room and wins the tie-break: we should become its client */
  onConflict: (() => void) | null = null;

  constructor(
    public code: string,
    public settings: RoomSettings,
    private transport: HostTransport | null,
    private directory: Directory | null,
    private practiceBots = 0,
    private tutorial = false,
  ) {}

  /** Start accepting peers; returns the channel for the host's own local player. */
  async open(): Promise<Channel> {
    await initPhysics();
    if (this.transport) {
      this.code = await this.transport.start(
        (peerId, ch) => this.attach(ch, peerId),
        (peerId) => {
          const pid = this.peerToPid.get(peerId);
          if (pid !== undefined) this.removePlayer(pid);
        },
        () => this.onConflict?.(),
      );
    }
    const [hostSide, clientSide] = memPair();
    this.attach(hostSide, "local");
    for (let i = 0; i < this.practiceBots; i++) this.addBot();
    this.advertise();
    return clientSide;
  }

  /**
   * Host handoff (docs/netcode.md#host-handoff): the host left and we are the new one. Carry the match on from what our
   * own client had: roster (without the old host), scores, destroyed pieces and the latest snapshot. Pilots come back
   * with a `join` that names their old id. Returns the channel for our own player, like `open`.
   */
  async resume(c: RoomClient): Promise<Channel> {
    await initPhysics();
    const init = c.lastInit!;
    const snap = c.lastSnap!;
    const old = c.players.find((p) => p.host)?.id;
    for (const p of c.players) if (p.id !== old) this.players.set(p.id, { ...p, host: p.id === c.you, ready: true });
    this.nextId = Math.max(0, ...c.players.map((p) => p.id + 1));
    this.phase = "game";
    if (c.ended) {
      // the score screen was up: go straight on to the next match
      this.nextMatch();
    } else {
      await loadMap(init.map);
      const sim = new HostSim({ map: init.map, mode: init.mode, scoreLimit: init.scoreLimit, timeLimit: init.timeLimit });
      for (const p of this.players.values()) sim.addPlayer(p);
      sim.restore(snap, c.scores, [...c.destroyed], (performance.now() - c.lastSnapAt) / 1000 / DT);
      this.sim = sim;
      this.restored = true;
      this.acc = 0;
      this.last = performance.now();
      this.ticker.start(8);
    }
    if (this.transport) {
      this.code = await this.transport.start(
        (peerId, ch) => this.attach(ch, peerId),
        (peerId) => {
          const pid = this.peerToPid.get(peerId);
          if (pid !== undefined) this.removePlayer(pid);
        },
        () => this.onConflict?.(),
      );
    }
    const [hostSide, clientSide] = memPair();
    this.attach(hostSide, "local");
    this.fillBots();
    this.absentTimer = window.setTimeout(() => {
      for (const p of [...this.players.values()]) if (!p.bot && !this.chans.has(p.id)) this.removePlayer(p.id);
    }, 10000);
    this.advertise();
    return clientSide;
  }

  private attach(ch: Channel, peerKey: string) {
    let pid = -1;
    ch.setHandler((raw: ClientMsg) => {
      if (!raw || typeof raw !== "object") return;
      if (pid < 0) {
        if (raw.t === "join") pid = this.handleJoin(ch, peerKey, raw);
        return;
      }
      this.handle(pid, raw);
    });
    ch.onClose(() => {
      if (pid >= 0) this.removePlayer(pid);
    });
  }

  private handleJoin(ch: Channel, peerKey: string, msg: Extract<ClientMsg, { t: "join" }>): number {
    if (msg.bake !== BAKE_HASH) {
      ch.sendRel({ t: "reject", reason: "Game version differs from the host: reload" } satisfies HostMsg);
      setTimeout(() => ch.close(), 500);
      return -1;
    }
    // back after a handoff: the same pilot, its mech carried on (or, if a new match began meanwhile, that one)
    const r = msg.resume;
    if (r && this.players.has(r.id) && !this.chans.has(r.id)) {
      this.chans.set(r.id, ch);
      this.peerToPid.set(peerKey, r.id);
      ch.sendRel({ t: "welcome", you: r.id } satisfies HostMsg);
      this.broadcastRoom();
      if (this.sim) {
        if (this.restored) this.sim.resumePilot(r.id, Number(r.seq), r.me);
        else ch.sendRel({ t: "start", init: this.sim.initFor(r.id, this.playerList()) } satisfies HostMsg);
        this.broadcast({ t: "roster", players: this.playerList(), scores: this.sim.scores() });
      }
      return r.id;
    }
    const humans = [...this.players.values()].filter((p) => !p.bot).length;
    if (humans >= this.settings.maxPlayers) {
      ch.sendRel({ t: "reject", reason: "Room is full" } satisfies HostMsg);
      setTimeout(() => ch.close(), 500);
      return -1;
    }
    const pid = this.nextId++;
    const info: PlayerInfo = {
      id: pid,
      name: String(msg.name ?? "Pilot").slice(0, 16) || "Pilot",
      team: this.smallerTeam(),
      ready: peerKey === "local",
      loadout: sanitizeLoadout(msg.loadout),
      host: peerKey === "local",
    };
    this.players.set(pid, info);
    this.chans.set(pid, ch);
    this.peerToPid.set(peerKey, pid);
    ch.sendRel({ t: "welcome", you: pid } satisfies HostMsg);
    this.broadcastRoom();
    if (this.phase === "game" && this.sim) {
      this.sim.addPlayer(info);
      ch.sendRel({ t: "start", init: this.sim.initFor(pid, this.playerList()) } satisfies HostMsg);
      this.broadcast({ t: "roster", players: this.playerList(), scores: this.sim.scores() });
      this.chat("", `${info.name} joined the match`);
    } else this.chat("", `${info.name} joined`);
    this.fillBots();
    this.trimBots(); // a bot gives its place to a human
    return pid;
  }

  private handle(pid: number, msg: ClientMsg) {
    const p = this.players.get(pid);
    if (!p) return;
    switch (msg.t) {
      case "in":
        if (this.sim && Array.isArray(msg.c)) this.sim.queueInputs(pid, msg.c.slice(-8).filter(validCmd));
        break;
      case "ready":
        if (this.phase === "lobby") {
          p.ready = !!msg.v;
          this.broadcastRoom();
        }
        break;
      case "team":
        if (this.phase === "lobby" && (msg.v === 0 || msg.v === 1)) {
          p.team = msg.v;
          this.broadcastRoom();
        }
        break;
      case "loadout":
        if (this.phase === "lobby") {
          p.loadout = sanitizeLoadout(msg.loadout);
          this.broadcastRoom();
        }
        break;
      case "respawn":
        if (this.sim?.requestRespawn(pid, msg.loadout)) this.broadcast({ t: "roster", players: this.playerList(), scores: this.sim.scores() });
        break;
      case "chat": {
        const text = String(msg.text ?? "").trim().slice(0, 200);
        if (text) this.chat(p.name, text);
        break;
      }
      case "leave":
        this.removePlayer(pid);
        break;
    }
  }

  private removePlayer(pid: number) {
    const p = this.players.get(pid);
    if (!p) return;
    this.players.delete(pid);
    const ch = this.chans.get(pid);
    this.chans.delete(pid);
    for (const [k, v] of this.peerToPid) if (v === pid) this.peerToPid.delete(k);
    ch?.close();
    if (this.sim) {
      this.sim.removePlayer(pid);
      this.broadcast({ t: "roster", players: this.playerList(), scores: this.sim.scores() });
    }
    if (!p.bot) this.chat("", `${p.name} left`);
    this.broadcastRoom();
    if (!p.bot) this.fillBots();
  }

  private smallerTeam(): 0 | 1 {
    let a = 0;
    let b = 0;
    for (const p of this.players.values()) p.team === 0 ? a++ : b++;
    return a <= b ? 0 : 1;
  }

  /** tutorial: an AI pilot standing at (x, z), half dead and half armed (HostSim.placeBot); its id */
  tutorialBot(x: number, z: number): number {
    const sim = this.sim;
    if (!sim) return -1;
    const b = GAME.tutorial.bot;
    const pid = this.nextId++;
    const info: PlayerInfo = { id: pid, name: "[AI] TARGET", team: 1, ready: true, loadout: sanitizeLoadout({ chassis: b.chassis, weapons: b.weapons }), host: false, bot: true };
    this.players.set(pid, info);
    sim.addPlayer(info);
    sim.placeBot(pid, x, z, b.share);
    this.broadcast({ t: "roster", players: this.playerList(), scores: sim.scores() });
    return pid;
  }

  /** the host adds an AI pilot to a custom room that has not started yet */
  addAI() {
    if (this.phase !== "lobby" || this.settings.fixed || this.players.size >= this.settings.maxPlayers) return;
    this.joinBot();
  }

  /** ... or takes one out again */
  removeAI(pid: number) {
    if (this.phase === "lobby" && !this.settings.fixed && this.players.get(pid)?.bot) this.removePlayer(pid);
  }

  /** a public room is topped up with AI pilots to `publicPilots`; they make way as humans come (docs/netcode.md) */
  private fillBots() {
    if (!this.settings.fixed || this.closed) return;
    const all = [...this.players.values()];
    const bots = all.filter((p) => p.bot);
    const want = Math.max(0, Math.min(GAME.publicPilots, this.settings.maxPlayers) - (all.length - bots.length));
    for (let i = bots.length; i < want; i++) this.joinBot();
    for (const p of bots.slice(want)) this.removePlayer(p.id);
  }

  private trimBots() {
    const bots = [...this.players.values()].filter((p) => p.bot);
    while (this.players.size > this.settings.maxPlayers && bots.length) this.removePlayer(bots.pop()!.id);
  }

  /** a bot arriving in a room that is already up: into the running match, and everyone is told */
  private joinBot() {
    const info = this.addBot();
    if (this.sim) {
      this.sim.addPlayer(info);
      this.broadcast({ t: "roster", players: this.playerList(), scores: this.sim.scores() });
    }
    this.broadcastRoom();
  }

  private addBot(): PlayerInfo {
    const pid = this.nextId++;
    const c = CHASSIS[pid % CHASSIS.length];
    const loadout = sanitizeLoadout({
      chassis: c.id,
      weapons: c.mounts.map((m) => {
        if (m.fixed) return m.fixed;
        // bots shoot: no passive-only or shield-only picks, and no launchers (they don't lock on)
        const opts = WEAPONS.filter((w) => weaponFits(m, w) && (w.kind === "hitscan" || w.kind === "projectile" || w.kind === "barrier") && !w.lock);
        return opts[Math.floor(Math.random() * opts.length)].id;
      }),
    });
    const taken = new Set([...this.players.values()].map((p) => p.name));
    const name = BOT_NAMES.map((n) => `[AI] ${n}`).find((n) => !taken.has(n)) ?? `[AI] ${BOT_NAMES[pid % BOT_NAMES.length]}`;
    const info: PlayerInfo = {
      id: pid,
      name,
      team: this.smallerTeam(),
      ready: true,
      loadout,
      host: false,
      bot: true,
    };
    this.players.set(pid, info);
    return info;
  }

  // ------------------------------------------------------------ host actions

  updateSettings(s: Partial<RoomSettings>) {
    if (this.phase !== "lobby" || this.settings.fixed) return; // fixed public rooms are locked
    const next = { ...this.settings, ...s, public: this.settings.public, fixed: undefined };
    next.name = String(next.name).slice(0, 32) || "Room";
    next.mode = "raid"; // the only mode for now (ffa and tdm stay in the sim)
    if (!MAPS.some((m) => m.id === next.map)) next.map = MAPS[0].id;
    next.maxPlayers = Math.max(2, Math.min(8, Math.round(next.maxPlayers)));
    next.scoreLimit = 0;
    next.timeLimit = Math.max(60, Math.min(3600, Math.round(next.timeLimit)));
    this.settings = next;
    this.trimBots();
    this.broadcastRoom();
  }

  async startMatch() {
    if (this.phase !== "lobby" || this.closed) return;
    this.phase = "game";
    this.restored = false;
    await loadMap(this.settings.map);
    if (this.closed) return;
    const sim = new HostSim({
      map: this.settings.map,
      mode: this.settings.mode,
      scoreLimit: this.settings.scoreLimit,
      timeLimit: this.settings.timeLimit,
      tutorial: this.tutorial,
    });
    this.sim = sim;
    for (const p of this.players.values()) sim.addPlayer(p);
    const list = this.playerList();
    for (const [pid, ch] of this.chans) ch.sendRel({ t: "start", init: sim.initFor(pid, list) } satisfies HostMsg);
    this.broadcastRoom();
    this.acc = 0;
    this.last = performance.now();
    this.ticker.start(8);
  }

  private onTick() {
    const sim = this.sim;
    if (!sim) return;
    const now = performance.now();
    this.acc += Math.min(0.25, (now - this.last) / 1000);
    this.last = now;
    let steps = 0;
    while (this.acc >= DT && steps < 15 && !sim.ended) {
      this.acc -= DT;
      steps++;
      prof.begin("host");
      prof.time("step", () => sim.step());
      prof.begin("send");
      for (const o of sim.out) {
        if (o.to === null) this.broadcast(o.msg);
        else this.chans.get(o.to)?.sendRel(o.msg);
        if (o.msg.t === "end") this.scheduleLobby();
      }
      sim.out.length = 0;
      if (sim.tick % SNAPSHOT_EVERY === 0 || sim.ended) {
        prof.time("snapshots", () => {
          const shared = sim.sharedSnapshot();
          for (const [pid, ch] of this.chans) {
            ch.sendUnrel(sim.snapshotFor(pid, shared));
            const hm = sim.drainHits(pid);
            if (hm.length) ch.sendRel({ t: "hm", v: hm } satisfies HostMsg);
          }
        });
        sim.clearFx();
      }
      prof.end();
      prof.end();
    }
  }

  private scheduleLobby() {
    clearTimeout(this.endTimer);
    this.endTimer = window.setTimeout(() => this.nextMatch(), GAME.nextMatch * 1000);
  }

  /** the score screen is over: tear down the match and start the next one */
  nextMatch() {
    this.ticker.stop();
    this.sim?.dispose();
    this.sim = null;
    this.phase = "lobby";
    for (const p of this.players.values()) p.ready = p.host || !!p.bot;
    // the maps rotate: each match is on the next map of the list (locked public rooms too; the advert follows)
    const at = MAPS.findIndex((m) => m.id === this.settings.map);
    this.settings = { ...this.settings, map: MAPS[(at + 1) % MAPS.length].id };
    // matches never stop: the next one follows the score screen (its "start" brings everyone along). The room
    // screen is only the wait before a custom room's first match.
    void this.startMatch();
  }

  // --------------------------------------------------------------- messaging

  playerList(): PlayerInfo[] {
    return [...this.players.values()];
  }

  roomState(): RoomState {
    return { code: this.code, settings: this.settings, players: this.playerList(), phase: this.phase };
  }

  private broadcast(msg: HostMsg) {
    for (const ch of this.chans.values()) ch.sendRel(msg);
  }

  private broadcastRoom() {
    if (this.closed) return;
    this.broadcast({ t: "room", room: this.roomState() });
    this.advertise();
  }

  private chat(from: string, text: string) {
    this.broadcast({ t: "chat", from, text });
  }

  private advertise() {
    if (!this.directory) return;
    if (!this.settings.public) {
      this.directory.advertise(null);
      return;
    }
    // the directory only publishes when this changes
    const host = [...this.players.values()].find((p) => p.host);
    const s = this.settings;
    this.directory.advertise({
      t: "ad",
      code: this.code,
      host: host?.name ?? "?",
      players: [...this.players.values()].filter((p) => !p.bot).length,
      max: s.maxPlayers,
      inGame: this.phase === "game",
      name: s.name,
      mode: s.mode,
      map: s.map,
      ...(s.fixed ? { fixed: s.fixed } : {}),
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.endTimer);
    clearTimeout(this.absentTimer);
    this.ticker.dispose();
    this.sim?.dispose();
    this.sim = null;
    for (const ch of this.chans.values()) ch.close();
    this.chans.clear();
    this.directory?.close();
    this.transport?.close();
  }
}

function validCmd(c: InputCmd): boolean {
  return (
    !!c &&
    Number.isFinite(c.s) &&
    Number.isFinite(c.mx) &&
    Number.isFinite(c.mz) &&
    Number.isFinite(c.y) &&
    Number.isFinite(c.p) &&
    Number.isFinite(c.f) &&
    Array.isArray(c.a) &&
    c.a.length === 3 &&
    c.a.every(Number.isFinite)
  );
}
