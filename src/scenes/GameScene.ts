import * as THREE from "three";
import { prof } from "../core/profiler";
import type { App, Scene } from "../core/app";
import { h, showLoading, toast } from "../core/dom";
import { credits, dressed, earn } from "../core/wardrobe";
import { matchReward } from "../content/cosmetics";
import { session } from "../core/session";
import { saveSettings, settings } from "../core/settings";
import { GAME } from "../content/data";
import { getMap, loadMap, type MapDef } from "../content/world";
import { chassis, mountActive, MECH_SCALE, PITCH_MAX, PITCH_MIN, type ChassisDef, type HpPart, type V3 } from "../content/mechs";
import { falloff, WEAPONS, weaponOrNull } from "../content/weapons";
import { F_GROUPS, F_JUMP, F_RELOAD, F_REPAIR, groupBit, type Fx, type HostMsg, type InputCmd, type MatchInit, type PlayerInfo, type ScoreEntry, type Snapshot } from "../net/protocol";
import type { RoomClient } from "../net/RoomClient";
import { quantizeCmd } from "../net/codec";
import { createKCC, createMechCollider, createWorld, destroyPieces, initPhysics, mechCapsule, stepWorld, Q_STATIC, Q_STATIC_MECH, RAPIER, type PhysWorld } from "../sim/physics";
import { abilityBurst, healthShare, needsRepair, repairing, stepMove, type MoveState, type Mover } from "../sim/movement";
import { angleDiff, dirFrom, DT, lerpAngle, lerpPose, mountMuzzle, wrapAngle, type Pose } from "../sim/kinematics";
import { WeaponState } from "../sim/weaponState";
import { newLock, newMissile, NO_LOCK, type LockState } from "../sim/lock";
import { projId, stepWeapons, weaponAim, type Shot } from "../sim/shots";
import { MechModel, PLAYER_COLORS, TEAM_COLORS } from "../render/MechModel";
import { addLights, MapRender, SUN_OFFSET } from "../render/MapRender";
import { Effects } from "../render/Effects";
import { NpcRender, PickupRender } from "../render/Npcs";
import { PresetStage } from "../ui/presets";
import { Debris } from "../render/Debris";
import { Hud, type ScoreRow } from "../game/Hud";
import { DamageNumbers, Tag } from "../game/Tag";
import { barrier, mods } from "../sim/passives";
import { Input } from "../game/Input";
import { TouchControls } from "../game/TouchControls";
import { isTouch } from "../core/touch";
import { LOW } from "../core/quality";
import { Bench, type BenchResult } from "../game/Bench";
import { Tutorial } from "../game/Tutorial";
import { sanitizeLoadout } from "../content/loadout";

// Remote mechs are drawn this many ticks in the past (relative to the newest snapshot arrival times),
// adapted to measured arrival jitter: 2 snapshot intervals (survives one lost snapshot) + jitter margin.
const INTERP_MIN = 4;
const INTERP_MAX = 20; // keep within the host's rewind window (HostSim REWIND_MAX)
const EXTRAP_MAX = 6; // ticks of extrapolation when snapshots run dry

interface MechStatus {
  alive: boolean;
  hp: Record<HpPart, number>;
  /** bitmask of offline weapons (bit = mount index) */
  off: number;
  respawn: number;
}

interface Remote {
  info: PlayerInfo;
  chassis: ChassisDef;
  model: MechModel;
  collider: RAPIER.Collider;
  pose: Pose;
  lastPos: THREE.Vector3;
  speed: number;
  tag: Tag;
  /** alive at the rendered time (tags hide when not) */
  alive: boolean;
}

export class GameScene implements Scene {
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(70, 1, 0.5, 1600);
  private map!: MapDef;
  private phys!: PhysWorld;
  private mapRender!: MapRender;
  private fx!: Effects;
  private hud!: Hud;
  /** damage numbers at the hit, from hit markers */
  private nums!: DamageNumbers;
  private input!: Input;
  private touch: TouchControls | null = null;
  /** own flags from the last snapshot (see SnapMech) */
  private myFlags = 0;
  private npcs!: NpcRender;
  private pickups!: PickupRender;
  /** dead: waiting for the pilot to press Deploy (see showDeath) */
  private dead = false;
  private deathUi: { timer: HTMLElement; deploy: HTMLButtonElement; stage: PresetStage | null } | null = null;
  /** in the arena at least once: before that, the menu is the first deploy (preset choice and Deploy) */
  private deployed = false;
  /** the presets on the first-deploy menu */
  private menuStage: PresetStage | null = null;
  /** the tutorial, when this match is one (game/Tutorial.ts) */
  private tut: Tutorial | null = null;
  /** the benchmark flight, while it runs (game/Bench.ts) */
  private bench: Bench | null = null;
  /** live raid score per pilot, from every snapshot */
  private live = new Map<number, number>();
  private sun!: THREE.DirectionalLight;

  private players = new Map<number, PlayerInfo>();
  private remotes = new Map<number, Remote>();
  private status = new Map<number, MechStatus>();
  private scores = new Map<number, ScoreEntry>();
  private teamScores: [number, number] = [0, 0];
  /** my own damage dealt: tracked live from hit markers so it updates the instant a shot lands, not just on a kill/roster sync */
  private myDamage = 0;
  private snaps: Snapshot[] = [];
  /** NPC shots waiting for the render timeline to reach the tick they were fired on (the gun is drawn there then) */
  private npcShots: { k: number; f: Extract<Fx, { 0: "n" }> }[] = [];
  private latestK = -1;
  private timeLeft = 0;

  // local player
  private me: number;
  private myInfo!: PlayerInfo;
  private myChassis!: ChassisDef;
  private myModel!: MechModel;
  /** the fire group RMB (or LMB, swapped) currently fires; 1..GAME.fireGroups, selected with the number keys */
  private activeGroup = 1;
  private mover!: Mover;
  private st: MoveState = { x: 0, y: 0, z: 0, legYaw: 0, torsoYaw: 0, vy: 0, grounded: false, jumpCd: 0, slow: 0, rep: 0, mode: 0, abHeld: false, rx: 0, rz: 0 };
  private prevSt: MoveState = { ...this.st };
  private weapons: (WeaponState | null)[] = [];
  /** the host's word on our lock-on (sim/lock.ts), as of the last snapshot */
  private lock: LockState = newLock();
  private pending: InputCmd[] = [];
  private recent: InputCmd[] = [];
  private seq = 0;
  private camYaw = 0;
  private camPitch = 0;
  /** the health share (healthShare) when the repair under way began, for its progress bar */
  private repStart: number | null = null;
  private alive = false;
  private visualOffset = new THREE.Vector3();
  private aim: V3 = [0, 0, 0];
  private acc = 0;
  private myLastRender = new THREE.Vector3();
  private mySpeed = 0;
  /** rendered torso yaw (interpolated between ticks) */
  private torsoRender = 0;
  private shots: Shot[] = [];

  // clock
  private clockOffset = 0;
  private haveClock = false;
  private interpDelay = 6;
  private interpTarget = 6;
  private jitAvg = 0;
  private jitDev = 0.5;
  private net = "";
  private netPoll = 0;

  private debris!: Debris;
  private ended = false;
  private aimDist: number | null = null;
  private aimTarget: "enemy" | "friend" | null = null;
  private colliderOwner = new Map<number, number>();
  private boardOpen = false;
  private unsubs: (() => void)[] = [];
  /** dev-only prediction stats (exposed as window.__game) */
  debug = { reconciles: 0, corrections: 0, maxErr: 0 };

  constructor(
    private app: App,
    private client: RoomClient,
    private init: MatchInit,
    private tutorial = false,
  ) {
    this.me = init.you;
  }

  async enter() {
    const init = this.init;
    const done = await showLoading();
    try {
      await Promise.all([loadMap(init.map), initPhysics()]);
      this.map = getMap(init.map);
      this.phys = createWorld(this.map, init.destroyed);
      this.mapRender = new MapRender(this.map, init.destroyed, this.phys.terrain);
    } finally {
      done();
    }
    this.scene.add(this.mapRender.group);
    this.sun = addLights(this.scene, this.map);
    this.fx = new Effects(this.scene);
    this.debris = new Debris(this.scene, this.phys.world);
    this.fx.onExplosion = (p, r) => this.debris.push(p, r);
    this.fx.targetPos = (key) => this.lockedAt(key);
    this.hud = new Hud(this.app.ui);
    this.nums = new DamageNumbers(this.hud.numsEl);
    this.npcs = new NpcRender(this.scene, this.phys.world, this.colliderOwner, this.hud.tagsEl);
    this.pickups = new PickupRender(this.scene);
    this.input = new Input(this.app.renderer.domElement);
    this.input.onLockChange = (locked) => {
      this.touch?.setActive(locked);
      if (!locked && !this.ended && !this.dead) this.showMenu();
      else if (locked && !this.dead) this.hideMenu();
    };
    this.input.onKey = (code, down) => {
      if (code === "Tab") {
        this.boardOpen = down;
        this.refreshBoard();
      }
      const n = /^(?:Digit|Numpad)(\d)$/.exec(code);
      if (down && n && this.input.locked && (this.tut?.canSelectGroup() ?? true) && +n[1] >= 1 && +n[1] <= GAME.fireGroups) {
        this.activeGroup = +n[1];
        this.hud.setActiveGroup(this.activeGroup);
        this.touch?.setGroup(this.activeGroup);
      }
    };

    this.syncScores(init.scores);
    this.setRoster(init.players);
    this.timeLeft = init.timeLimit;
    if (isTouch) {
      this.touch = new TouchControls(this.hud.root, this.input, this.myChassis?.ability ?? null, () => this.input.unlock());
      this.touch.setGroup(this.activeGroup);
    }

    this.client.onGame = (msg, rel) => this.onMsg(msg, rel);
    for (const [msg, rel] of this.client.early.splice(0)) this.onMsg(msg, rel);
    this.client.onStart = (i) => {
      // host restarted a match (e.g. after re-join)
      void this.app.go(new GameScene(this.app, this.client, i));
    };
    this.client.onRoom = (room) => {
      if (room.phase === "lobby") void this.toLobby();
    };
    // the host left: the match goes on with a new one (docs/netcode.md#host-handoff)
    this.client.onHandoff = (on) => this.hud.message(on ? "HOST LOST" : "NEW HOST", on ? 10000 : 1500);
    this.unsubs.push(
      this.client.addCloseListener((reason) => {
        toast(reason, "error");
        void this.toTitle();
      }),
    );
    if (import.meta.env.DEV) Object.assign(window, { __game: this, __session: session });
    if (this.tutorial) {
      this.tut = new Tutorial(this.hud.root, {
        camera: this.camera,
        size: () => [this.app.width, this.app.height],
        me: () => ({ x: this.st.x, y: this.st.y, z: this.st.z }),
        sim: () => session.host?.sim ?? null,
        host: () => session.host,
        ability: () => (this.myChassis.ability ? { name: this.myChassis.ability.name, used: this.st.jumpCd > 0 } : null),
        myId: this.me,
        activeGroup: () => this.activeGroup,
        weapons: () => this.weapons,
        damaged: () => needsRepair(this.myChassis, this.status.get(this.me)?.hp ?? this.myChassis.hp, this.weapons),
        touch: isTouch,
        swapFire: () => settings.swapFire,
        onDone: () => this.input.unlock(),
      });
    }
    // pilots enter undeployed: the menu is the first deploy, with the presets to pick from. Deploy is also the
    // gesture pointer lock (or, on touch, fullscreen / landscape lock) needs
    if (!this.tut) return this.showMenu();
    // the tutorial has no first menu: in at once. Should the mouse not be grabbed, the usual menu has Resume
    this.client.send({ t: "respawn", loadout: this.deployLoadout() });
    if (isTouch) this.input.lock();
    else if (!this.input.locked) this.showMenu();
  }

  // ----------------------------------------------------------------- roster

  private setRoster(list: PlayerInfo[]) {
    const ids = new Set(list.map((p) => p.id));
    const same = (id: number) => JSON.stringify(list.find((p) => p.id === id)?.loadout) === JSON.stringify(this.remotes.get(id)?.info.loadout);
    for (const [id, r] of this.remotes) {
      // gone, or redeployed as another preset: drop the model (it is rebuilt below)
      if (!ids.has(id) || !same(id)) {
        r.model.dispose();
        r.tag.remove();
        this.colliderOwner.delete(r.collider.handle);
        this.phys.world.removeCollider(r.collider, false);
        this.remotes.delete(id);
      }
    }
    for (const p of list) {
      this.players.set(p.id, p);
      if (!this.scores.has(p.id)) this.scores.set(p.id, { id: p.id, kills: 0, deaths: 0, damage: 0, score: 0 });
      if (p.id === this.me) {
        if (!this.myModel || JSON.stringify(p.loadout) !== JSON.stringify(this.myInfo.loadout)) this.setupSelf(p);
        else this.myInfo = p;
        continue;
      }
      if (this.remotes.has(p.id)) continue;
      const c = chassis(p.loadout.chassis);
      const model = new MechModel(c, p.loadout, this.colorFor(p));
      this.scene.add(model.root);
      const collider = createMechCollider(this.phys.world, c, 0, -200, 0);
      this.colliderOwner.set(collider.handle, p.id);
      const enemy = this.init.mode !== "tdm" || p.team !== this.players.get(this.me)?.team;
      const tag = new Tag(this.hud.tagsEl, p.name, enemy ? "enemy" : "friend");
      this.remotes.set(p.id, {
        info: p,
        chassis: c,
        model,
        collider,
        pose: { x: 0, y: -200, z: 0, legYaw: 0, torsoYaw: 0, pitch: 0 },
        lastPos: new THREE.Vector3(),
        speed: 0,
        tag,
        alive: false,
      });
    }
    for (const id of [...this.players.keys()]) if (!ids.has(id)) this.players.delete(id);
  }

  private colorFor(p: PlayerInfo) {
    return this.init.mode === "tdm" ? TEAM_COLORS[p.team] : PLAYER_COLORS[p.id % PLAYER_COLORS.length];
  }

  /** first time, and again when the pilot redeploys as another preset */
  private setupSelf(p: PlayerInfo) {
    if (this.myModel) {
      this.myModel.dispose();
      this.phys.world.removeCharacterController(this.mover.kcc);
      this.phys.world.removeCollider(this.mover.collider, false);
    }
    this.myInfo = p;
    this.myChassis = chassis(p.loadout.chassis);
    this.myModel = new MechModel(this.myChassis, p.loadout, this.colorFor(p));
    this.scene.add(this.myModel.root);
    const collider = createMechCollider(this.phys.world, this.myChassis, 0, -200, 0);
    this.mover = { kcc: createKCC(this.phys.world, this.myChassis), collider, chassis: this.myChassis };
    this.weapons = this.myChassis.mounts.map((_, i) => {
      const w = weaponOrNull(p.loadout.weapons[i]);
      return w ? new WeaponState(w) : null;
    });
    this.hud.setupWeapons(
      p.loadout,
      this.myChassis,
      p.loadout.weapons.map((id) => weaponOrNull(id)?.name ?? null),
    );
    this.hud.setActiveGroup(this.activeGroup);
    this.touch?.setAbility(this.myChassis.ability ?? null);
  }

  // --------------------------------------------------------------- messages

  private onMsg(msg: HostMsg, _rel: boolean) {
    switch (msg.t) {
      case "s":
        this.onSnapshot(msg);
        break;
      case "kill": {
        this.syncScores(msg.scores);
        this.teamScores = msg.teamScores;
        const killer = this.players.get(msg.killer);
        const victim = this.players.get(msg.victim);
        const wname = weaponOrNull(msg.weapon)?.name ?? msg.weapon;
        const kn = killer ? esc(killer.name) : "NPC";
        this.hud.feed(`<b class="${msg.killer === this.me ? "me" : ""}">${kn}</b> <i>[${esc(wname)}]</i> <b class="${msg.victim === this.me ? "me" : ""}">${esc(victim?.name ?? "?")}</b>`);
        if (msg.killer === this.me && msg.victim !== this.me) this.hud.message(`DESTROYED ${victim?.name ?? ""}`, 1500);
        const r = this.remotes.get(msg.victim);
        if (r) {
          const p = r.pose;
          this.fx.explosion([p.x, p.y + r.chassis.dims.torsoY, p.z], 10, 0xff9a40);
        } else if (msg.victim === this.me) {
          this.fx.explosion([this.st.x, this.st.y + this.myChassis.dims.torsoY, this.st.z], 10, 0xff9a40);
        }
        this.refreshBoard();
        break;
      }
      case "destroy":
        this.destroyPieces(msg.ids, [msg.ox, msg.oy, msg.oz]);
        break;
      case "pts":
        this.hud.message(msg.v ? `+${msg.v} ${msg.what}` : msg.what, 1200);
        break;
      case "boom":
        this.fx.explosion([msg.x, msg.y, msg.z], msg.r, 0xff9a40);
        break;
      case "hm":
        for (const [dmg, killed, x, y, z, tgt] of msg.v) {
          this.myDamage += dmg;
          this.nums.add(dmg, !!killed, [x, y, z], tgt);
          this.hud.hit(!!killed);
        }
        break;
      case "part":
        if (msg.mech === this.me) this.hud.message(`${partName(msg.comp)} DESTROYED`, 2000);
        break;
      case "roster":
        this.syncScores(msg.scores);
        this.setRoster(msg.players);
        this.refreshBoard();
        break;
      case "end":
        this.onEnd(msg);
        break;
    }
  }

  private onSnapshot(s: Snapshot) {
    // clock sync: estimate host tick from local time
    const localTicks = (performance.now() / 1000) * 60;
    const est = s.k - localTicks;
    if (!this.haveClock || Math.abs(est - this.clockOffset) > 30) {
      this.clockOffset = est;
      this.haveClock = true;
    } else {
      this.clockOffset += (est - this.clockOffset) * (est > this.clockOffset ? 0.2 : 0.02);
    }
    // arrival jitter: how much later than the fastest recent snapshots this one arrived
    const late = Math.max(0, this.clockOffset - est);
    this.jitAvg += (late - this.jitAvg) * 0.05;
    this.jitDev += (Math.abs(late - this.jitAvg) - this.jitDev) * 0.05;
    this.interpTarget = Math.max(INTERP_MIN, Math.min(INTERP_MAX, INTERP_MIN + this.jitAvg + 2.5 * this.jitDev));

    if (s.k <= this.latestK) return; // stale / out of order
    this.latestK = s.k;
    this.snaps.push(s);
    while (this.snaps.length > 40) this.snaps.shift();
    this.timeLeft = s.time;

    for (const m of s.m) {
      const [id, , , , , , , alive, hpT, hpLg, off, respawn, score] = m;
      this.live.set(id, score);
      const prev = this.status.get(id);
      const st: MechStatus = { alive: !!(alive & 1), hp: { torso: hpT, legs: hpLg }, off, respawn };
      if (id === this.me) this.myFlags = alive;
      this.status.set(id, st);
      if (id === this.me && prev && prev.alive && st.alive) {
        if (hpT < prev.hp.torso || hpLg < prev.hp.legs) this.hud.damaged();
      }
    }
    this.npcs.sync(s.npc);
    this.pickups.sync(s.pk);
    // other players' shots (and the NPCs')
    for (const f of s.fx) {
      if (f[0] === "n") {
        this.npcShots.push({ k: s.k, f });
        continue;
      }
      const shooter = f[1];
      const r = this.remotes.get(shooter);
      if (!r) continue;
      const wid = r.info.loadout.weapons[f[2]];
      const def = weaponOrNull(wid);
      if (!def) continue;
      if (f[0] === "h") {
        const from = mountMuzzle(r.chassis, f[2], r.pose);
        // the host sends only the end point: one at max range (give or take the muzzle drawn here) ran out in mid-air
        const d = Math.hypot(f[3] - from[0], f[4] - from[1], f[5] - from[2]);
        this.fx.tracer(from, [f[3], f[4], f[5]], def, d >= def.range - 2 ? null : falloff(def, d));
      } else {
        this.fx.spawnProjectile(projId(shooter, f[3], f[2], f[4]), [f[5], f[6], f[7]], [f[8], f[9], f[10]], def, false, 0, f.length > 11 ? { target: f[11]!, climbTo: f[12]! } : undefined);
      }
    }

    // reconcile own state
    const meStatus = this.status.get(this.me);
    if (!meStatus || !s.me) return;
    const wasAlive = this.alive;
    this.alive = meStatus.alive;
    if (this.alive && !this.deployed) {
      this.deployed = true;
      if (this.menuStage) this.showMenu(); // still in the menu: it becomes the usual one
    }
    if (!this.alive) {
      this.pending = [];
      if (wasAlive && !this.ended) this.showDeath();
      return;
    }
    if (this.dead) this.hideDeath();
    const before = new THREE.Vector3(this.st.x, this.st.y, this.st.z);
    this.st.x = s.me.x;
    this.st.y = s.me.y;
    this.st.z = s.me.z;
    this.st.legYaw = s.me.ly;
    this.st.torsoYaw = s.me.ty;
    this.st.vy = s.me.vy;
    this.st.grounded = !!(s.me.g & 1);
    this.st.abHeld = !!(s.me.g & 2);
    this.st.mode = (s.me.g >> 2) & 1;
    this.st.jumpCd = s.me.jc ?? 0;
    this.st.slow = s.me.sl ?? 0;
    this.st.rep = s.me.rp ?? 0;
    this.st.rx = s.me.rx ?? 0;
    this.st.rz = s.me.rz ?? 0;
    this.lock = { key: s.me.lk ?? NO_LOCK, t: s.me.lp ?? 0, dist: s.me.ld ?? 0 };
    s.me.w.forEach((w, i) => {
      const ws = this.weapons[i];
      if (!w.length || !ws) return;
      const hpBefore = ws.hp;
      ws.load(w);
      if (ws.hp < hpBefore) this.hud.damaged(); // arms have no HP: weapon wear is the damage feedback
      if (hpBefore > 0 && ws.hp <= 0) this.hud.message(`${this.myChassis.mounts[i].name.toUpperCase()} WEAPON OFFLINE`, 2000);
    });
    this.pending = this.pending.filter((c) => c.s > s.a);
    if (!wasAlive) {
      this.pending = [];
      this.visualOffset.set(0, 0, 0);
      this.prevSt = { ...this.st };
      this.camYaw = s.me.ly;
      this.myLastRender.set(this.st.x, this.st.y, this.st.z);
      return;
    }
    for (const c of this.pending) this.simulate(c, false);
    const after = new THREE.Vector3(this.st.x, this.st.y, this.st.z);
    const err = before.sub(after);
    if (import.meta.env.DEV) {
      this.debug.reconciles++;
      this.debug.maxErr = Math.max(this.debug.maxErr, err.length());
      if (err.length() > 0.05) this.debug.corrections++;
    }
    this.visualOffset.add(err);
    if (this.visualOffset.length() > 5) this.visualOffset.set(0, 0, 0);
  }

  private onEnd(msg: Extract<HostMsg, { t: "end" }>) {
    if (this.ended) return; // paid once
    this.ended = true;
    this.syncScores(msg.scores);
    this.teamScores = msg.teamScores;
    this.input.unlock();
    const rows = this.scoreRows();
    rows.sort((a, b) => (this.init.mode === "raid" ? b.score - a.score : 0) || b.kills - a.kills || a.deaths - b.deaths);
    const raid = this.init.mode === "raid";
    this.hideDeathUi();
    const mine = rows.findIndex((r) => r.me);
    const pay = this.tutorial || mine < 0 ? 0 : matchReward(rows[mine].score, mine === 0, session.practice);
    earn(pay);
    const badges = medals(rows);
    const next = h("span", { class: "lamp warn" }, "");
    this.hud.overlay(
      h(
        "div",
        { class: "panel end-panel" },
        h("div", { class: "label" }, "Match over"),
        h("h1", null, msg.winner),
        this.init.mode === "tdm" ? h("div", { class: "mono big" }, h("span", { class: "blue" }, `BLUE ${msg.teamScores[0]}`), " : ", h("span", { class: "red" }, `${msg.teamScores[1]} RED`)) : null,
        badges.length
          ? h(
              "div",
              { class: "medals" },
              ...badges.map((b) => h("div", { class: "medal" }, h("span", { class: "label" }, b.label), h("b", null, esc(b.row.name)))),
            )
          : null,
        h(
          "table",
          { class: "results" },
          h("tr", null, h("th", null, "Pilot"), raid ? h("th", null, "Score") : null, h("th", null, "K"), h("th", null, "D"), h("th", null, "DMG")),
          ...rows.map((r) => h("tr", { class: r.me ? "me" : "" }, h("td", null, r.name), raid ? h("td", null, r.score) : null, h("td", null, r.kills), h("td", null, r.deaths), h("td", null, r.damage))),
        ),
        h("div", { class: "row end-foot" }, next, h("span", { class: "mono credits" }, `+${pay} CR · ${credits()} CR`), h("button", { class: "btn danger", onclick: () => void this.toTitle() }, "Leave")),
      ),
    );
    // the host starts the next match after the same wait; its "start" replaces this scene
    const until = performance.now() + GAME.nextMatch * 1000;
    const tick = () => {
      if (!next.isConnected) return;
      const s = Math.max(0, Math.ceil((until - performance.now()) / 1000));
      next.textContent = s > 0 ? `Next match ${s}` : "Next match";
      if (s > 0) setTimeout(tick, 250);
    };
    tick();
  }

  private destroyPieces(ids: number[], origin: V3) {
    prof.begin("destroy");
    const surfaces = prof.time("physics", () => destroyPieces(this.phys, ids));
    const shards = prof.time("meshes", () => this.mapRender.remove(ids, surfaces));
    prof.time("debris", () => this.debris.shards(shards, origin));
    prof.end();
    if (!shards.length) return;
    // the mini-explosion: dust of what broke (earth when ground broke), sized by how much broke
    const ground = ids.some((id) => this.map.pieces[id].ground);
    this.fx.burst(origin, (3 + Math.sqrt(shards.length) * 1.5) * MECH_SCALE, ground ? this.map.ground.colors[1] : this.map.pieces[ids[0]].color);
  }

  // ------------------------------------------------------------------- tick

  private renderTick(): number {
    return (performance.now() / 1000) * 60 + this.clockOffset - this.interpDelay;
  }

  private simulate(cmd: InputCmd, withFx: boolean) {
    const hp = this.status.get(this.me)?.hp;
    const damaged = needsRepair(this.myChassis, hp ?? this.myChassis.hp, this.weapons);
    stepMove(this.mover, this.st, { mx: cmd.mx, mz: cmd.mz, y: cmd.y, jump: (cmd.f & F_JUMP) !== 0, repair: (cmd.f & F_REPAIR) !== 0, damaged }, !!hp && hp.legs <= 0, DT, mods(this.myChassis, this.weapons, this.st.mode));
    const pose: Pose = { x: this.st.x, y: this.st.y, z: this.st.z, legYaw: this.st.legYaw, torsoYaw: this.st.torsoYaw, pitch: cmd.p, mode: this.st.mode };
    this.shots.length = 0;
    if (stepWeapons(this.myChassis, this.myInfo.loadout, this.weapons, pose, cmd, this.me, DT, withFx ? this.shots : null, this.st.mode, this.st.rep > 0, this.lock)) this.st.rep = 0;
    if (!withFx) return;
    for (const s of this.shots) {
      if (s.def.kind === "hitscan") {
        const t = this.ray(s.origin, s.dir, s.def.range, true);
        const len = t ?? s.def.range;
        this.fx.tracer(s.origin, [s.origin[0] + s.dir[0] * len, s.origin[1] + s.dir[1] * len, s.origin[2] + s.dir[2] * len], s.def, t === null ? null : falloff(s.def, t));
      } else {
        const lk = s.def.lock && s.target !== undefined ? { target: s.target, climbTo: Math.round(newMissile(s.origin, s.dist ?? 0, s.def.lock).climbTo * 10) / 10 } : undefined;
        this.fx.spawnProjectile(projId(this.me, cmd.s, s.mount, s.pellet), s.origin, s.dir, s.def, true, 0, lk);
      }
    }
  }

  private ray(o: V3, d: V3, len: number, excludeSelf: boolean): number | null {
    return this.rayHit(o, d, len, excludeSelf)?.timeOfImpact ?? null;
  }

  private rayHit(o: V3, d: V3, len: number, excludeSelf: boolean) {
    return this.phys.world.castRay(
      new RAPIER.Ray({ x: o[0], y: o[1], z: o[2] }, { x: d[0], y: d[1], z: d[2] }),
      len,
      true,
      undefined,
      Q_STATIC_MECH,
      excludeSelf ? this.mover.collider : undefined,
    );
  }

  private fixedTick() {
    const ax = this.input.axis();
    const btn = this.input.locked && !this.ended ? this.input.buttons : 0;
    // one button fires every group (LMB, the big touch button), the other the active group (swappable in settings)
    const [activeBtn, allBtn] = settings.swapFire ? [1, 2] : [2, 1];
    const fire = ((btn & activeBtn ? groupBit(this.activeGroup) : 0) | (btn & allBtn ? F_GROUPS : 0)) & F_GROUPS;
    const jump = this.input.consumeJump() ? F_JUMP : 0;
    const reload = this.input.consumeReload();
    const repair = this.input.consumeRepair() && !this.ended ? F_REPAIR : 0;
    // before the tick below starts the reload: the tutorial asks what the weapons were when the button was pressed
    if (this.tut && this.alive) {
      if (reload && this.input.locked) this.tut.pressedReload();
      if (btn & activeBtn) this.tut.pressedActiveFire(this.activeGroup);
      if (btn & allBtn) this.tut.pressedAllFire();
    }
    // quantized exactly like the wire, so prediction matches what the host simulates
    const cmd: InputCmd = quantizeCmd({
      s: this.seq++,
      mx: ax.mx,
      mz: ax.mz,
      y: wrapAngle(this.camYaw),
      p: Math.max(PITCH_MIN, Math.min(PITCH_MAX, this.camPitch)),
      f: fire | (reload ? F_RELOAD : 0) | jump | repair,
      a: [this.aim[0], this.aim[1], this.aim[2]],
      rt: this.renderTick(),
    });
    this.prevSt = { ...this.st };
    if (this.alive && !this.ended) {
      prof.time("predict", () => this.simulate(cmd, true));
      this.pending.push(cmd);
      if (this.pending.length > 120) this.pending.shift();
    }
    this.recent.push(cmd);
    if (this.recent.length > 3) this.recent.shift();
    prof.time("send", () => this.client.sendInputs({ t: "in", c: this.recent }));

    // debris physics
    prof.time("physics", () => stepWorld(this.phys.world));
  }

  update(dt: number) {
    if (!this.myModel) return;
    // mouse look (every frame for responsiveness); a touch fire finger held off its landing point turns at a rate
    this.touch?.update(dt);
    const look = this.input.look();
    this.camYaw = wrapAngle(this.camYaw + look.yaw);
    this.camPitch = Math.max(-0.9, Math.min(0.75, this.camPitch + look.pitch));

    this.acc += dt;
    let n = 0;
    prof.begin("ticks");
    while (this.acc >= DT && n < 8) {
      this.acc -= DT;
      this.fixedTick();
      n++;
    }
    prof.end();
    if (n === 8) this.acc = 0;
    const alpha = this.acc / DT;
    // slew slowly: at most ~8 ticks/s, so the remote timeline slows or speeds up but never runs backwards
    this.interpDelay += (this.interpTarget - this.interpDelay) * Math.min(1, dt * 0.5);
    prof.time("net", () => this.pollNet(dt));

    prof.time("remotes", () => this.updateRemotes(dt));
    prof.time("self", () => this.updateSelf(dt, alpha));
    prof.time("camera", () => (this.bench ? this.runBench(dt) : this.updateCamera()));
    if (this.tut && this.alive) this.tut.update(dt);
    prof.time("tags", () => this.placeTags());
    prof.time("npcs", () => this.npcs.update(dt, this.camera, this.app.width, this.app.height));
    prof.time("numbers", () => this.nums.update(dt, this.camera, this.app.width, this.app.height));
    prof.time("pickups", () => this.pickups.update(dt));
    prof.time("menus", () => {
      this.deathUi?.stage?.update(dt);
      this.menuStage?.update(dt);
    });
    prof.time("fx", () => this.fx.update(dt, (o, d, len, own) => this.ray(o, d, len, own)));
    prof.time("debris", () => this.debris.update(dt));
    prof.time("map", () => this.mapRender.update(dt));
    prof.time("hud", () => this.updateHud());
    prof.render(this.app.renderer, this.scene, this.camera);
  }

  /** ground height under a point, for the mechs' procedural foot placement */
  private groundAt = (x: number, z: number, y: number, normal?: THREE.Vector3): number => {
    const hit = this.phys.world.castRayAndGetNormal(new RAPIER.Ray({ x, y: y + 8, z }, { x: 0, y: -1, z: 0 }), 60, true, undefined, Q_STATIC);
    if (hit && normal) normal.set(hit.normal.x, hit.normal.y, hit.normal.z);
    return hit ? y + 8 - hit.timeOfImpact : y;
  };

  private updateRemotes(dt: number) {
    const rt = this.renderTick();
    // find bracketing snapshots
    let a: Snapshot | null = null;
    let b: Snapshot | null = null;
    let prev: Snapshot | null = null;
    for (let i = this.snaps.length - 1; i >= 0; i--) {
      if (this.snaps[i].k <= rt) {
        a = this.snaps[i];
        b = this.snaps[i + 1] ?? null;
        prev = this.snaps[i - 1] ?? null;
        break;
      }
    }
    if (!a && this.snaps.length) a = this.snaps[0];
    const t = a && b ? Math.min(1, (rt - a.k) / (b.k - a.k)) : 0;
    // ran past the newest snapshot (loss or a jitter spike): extrapolate briefly from the last two
    const ex = a && !b && prev ? Math.min(rt - a.k, EXTRAP_MAX) / (a.k - prev.k) : 0;
    // the NPCs live on the same timeline (lag compensation rewinds them to it too)
    this.npcs.place(a?.npc, b?.npc, t);
    // NPC shots leave the barrel as it is drawn on this timeline, then catch up with the host's shell (it flew on meanwhile)
    for (let i = 0; i < this.npcShots.length; i++) {
      const { k, f } = this.npcShots[i];
      if (k > rt) continue;
      this.npcShots.splice(i--, 1);
      const def = this.npcs.gunOf(f[2]) ?? WEAPONS[f[1]]; // the NPC's own gun (its shots may look and fly differently)
      if (def) this.fx.spawnProjectile(`n${f[2]}.${k}`, [f[3], f[4], f[5]], [f[6], f[7], f[8]], def, false, (rt + this.interpDelay - k) / 60);
      this.npcs.fired(f[2]);
    }

    for (const [id, r] of this.remotes) {
      const ma = a?.m.find((m) => m[0] === id);
      if (!ma) {
        r.model.root.visible = false;
        r.tag.hide();
        continue;
      }
      const mb = b?.m.find((m) => m[0] === id);
      const pa = tupleToPose(ma);
      let pose = mb ? lerpPose(pa, tupleToPose(mb), t) : pa;
      if (ex > 0 && ma[7] & 1) {
        const mp = prev?.m.find((m) => m[0] === id);
        if (mp && mp[7] & 1) {
          const pp = tupleToPose(mp);
          if (Math.hypot(pa.x - pp.x, pa.z - pp.z) < 5) pose = lerpPose(pp, pa, 1 + ex); // skip across respawns
        }
      }
      r.pose = pose;
      const st = this.status.get(id);
      const alive = !!(ma[7] & 1);
      r.model.root.visible = true;
      // walk speed from movement
      const moved = Math.hypot(pose.x - r.lastPos.x, pose.z - r.lastPos.z);
      const fwd = Math.sin(pose.legYaw) * (pose.x - r.lastPos.x) + Math.cos(pose.legYaw) * (pose.z - r.lastPos.z);
      const sp = dt > 0 ? (moved / dt) * (fwd < -0.001 ? -1 : 1) : 0;
      r.speed += (Math.min(40, sp) - r.speed) * Math.min(1, dt * 10);
      // moving vertically and well off the ground (climbing a slope is not a jump)
      const air = dt > 0 && Math.abs(pose.y - r.lastPos.y) / dt > 1.5 && pose.y - this.groundAt(pose.x, pose.z, pose.y) > r.chassis.dims.legH * 0.4;
      r.lastPos.set(pose.x, pose.y, pose.z);
      r.model.setState(alive, st?.off ?? 0);
      r.model.setShield(alive && !!(ma[7] & 16));
      r.model.setFx({ burst: !!(ma[7] & 64), repair: ma[7] & 128 ? 2 : ma[7] & 32 ? 1 : 0, slow: !!(ma[7] & 4) });
      // tag: torso HP (the part that kills) out of the chassis' torso HP, effects as short labels
      r.tag.set(st?.hp.torso ?? r.chassis.hp.torso, r.chassis.hp.torso, [ma[7] & 4 ? "SLOW" : "", ma[7] & 8 ? "MARK" : ""].filter(Boolean).join(" "), !!(ma[7] & 32));
      prof.time("model", () => r.model.update(pose, alive ? r.speed : 0, dt, alive && air, this.groundAt));
      const cap = mechCapsule(r.chassis);
      r.collider.setEnabled(alive);
      r.collider.setTranslation({ x: pose.x, y: pose.y + cap.centerY, z: pose.z });
      r.alive = alive;
    }
  }

  /** where a lock target (pilot id, or -1 - NPC id) is drawn now: its middle, or null when it is gone */
  private lockedAt(key: number): V3 | null {
    if (key === NO_LOCK) return null;
    if (key < 0) return this.npcs.posOf(-1 - key);
    const r = this.remotes.get(key);
    return r && r.alive && r.model.root.visible ? [r.pose.x, r.pose.y + r.chassis.dims.torsoY, r.pose.z] : null;
  }

  /** the lock-on marker over the target, how far the lock is built (against the lock time) */
  private placeLock(v: THREE.Vector3) {
    const at = this.alive ? this.lockedAt(this.lock.key) : null;
    const need = this.weapons.some((w, i) => w?.def.lock && w.hp > 0 && mountActive(this.myChassis, i, this.st.mode)) ? GAME.lock.time : 0;
    if (!at || need <= 0) {
      this.hud.lockAt(null);
      return;
    }
    v.set(at[0], at[1], at[2]).project(this.camera);
    if (v.z > 1) {
      this.hud.lockAt(null);
      return;
    }
    const f = this.lock.t / need;
    this.hud.lockAt([((v.x + 1) / 2) * this.app.width, ((1 - v.y) / 2) * this.app.height], f, f >= 1 ? "LOCKED" : `LOCK ${Math.floor(f * 100)}%`);
  }

  /** after the camera moved this frame, so tags don't trail it; the chevron points just over the mech */
  private placeTags() {
    const v = new THREE.Vector3();
    this.placeLock(v);
    for (const r of this.remotes.values()) {
      if (!r.model.root.visible) continue;
      v.set(r.pose.x, r.pose.y + r.chassis.dims.height + 1.5, r.pose.z);
      r.tag.place(v, this.camera, this.app.width, this.app.height, r.alive);
    }
  }

  private updateSelf(dt: number, alpha: number) {
    this.visualOffset.multiplyScalar(Math.exp(-dt * 12));
    const x = this.prevSt.x + (this.st.x - this.prevSt.x) * alpha + this.visualOffset.x;
    const y = this.prevSt.y + (this.st.y - this.prevSt.y) * alpha + this.visualOffset.y;
    const z = this.prevSt.z + (this.st.z - this.prevSt.z) * alpha + this.visualOffset.z;
    const legYaw = lerpAngle(this.prevSt.legYaw, this.st.legYaw, alpha);
    this.torsoRender = lerpAngle(this.prevSt.torsoYaw, this.st.torsoYaw, alpha);
    const moved = Math.hypot(x - this.myLastRender.x, z - this.myLastRender.z);
    const fwd = Math.sin(legYaw) * (x - this.myLastRender.x) + Math.cos(legYaw) * (z - this.myLastRender.z);
    const sp = dt > 0 ? (moved / dt) * (fwd < -0.001 ? -1 : 1) : 0;
    this.mySpeed += (Math.min(40, sp) - this.mySpeed) * Math.min(1, dt * 10);
    this.myLastRender.set(x, y, z);
    const pitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, this.camPitch));
    this.myModel.setShield(this.alive && !!barrier(this.myChassis, this.weapons, this.st.mode));
    this.myModel.setFx({ burst: abilityBurst(this.myChassis, this.st), repair: repairing(this.st) ? 2 : this.st.rep > 0 ? 1 : 0, slow: this.st.slow > 0 });
    this.myModel.setState(this.alive, this.weapons.reduce((mask, w, i) => (w && w.hp <= 0 ? mask | (1 << i) : mask), 0));
    this.mover.collider.setEnabled(this.alive);
    this.myModel.root.visible = this.deployed;
    prof.time("model", () => this.myModel.update({ x, y, z, legYaw, torsoYaw: this.alive ? this.torsoRender : legYaw, pitch, mode: this.st.mode }, this.alive ? this.mySpeed : 0, dt, this.alive && !this.st.grounded && this.st.vy > -8, this.groundAt));
    this.sun.position.set(x + SUN_OFFSET.x, y + SUN_OFFSET.y, z + SUN_OFFSET.z);
    this.sun.target.position.set(x, y, z);
  }

  private updateCamera() {
    if (!this.deployed) {
      // not in the arena yet: a slow orbit high over it
      const a = performance.now() / 40000;
      const r = this.map.half * 0.8;
      this.camera.position.set(Math.sin(a) * r, this.map.half * 0.35, Math.cos(a) * r);
      this.camera.lookAt(0, 0, 0);
      this.aimDist = null;
      this.aimTarget = null;
      return;
    }
    const c = this.myChassis;
    const root = this.myModel.root.position;
    const pivot = new THREE.Vector3(root.x, root.y + c.dims.torsoY + c.dims.torso[1] + 5.5, root.z);
    const dist = c.dims.height * 1.5 + 10;
    const yaw = this.camYaw;
    const pitch = this.camPitch;
    const fwd = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    const right = new THREE.Vector3(-Math.cos(yaw), 0, Math.sin(yaw));
    const shoulder = pivot.clone().addScaledVector(right, c.dims.torso[0] + c.dims.arm[0] * 2 + 1.5);
    // keep camera out of walls
    const back = fwd.clone().negate();
    const wall = this.phys.world.castRay(new RAPIER.Ray(shoulder, back), dist, true, undefined, Q_STATIC);
    const d = wall ? Math.max(4, wall.timeOfImpact - 1) : dist;
    const camPos = shoulder.clone().addScaledVector(back, d);
    this.camera.position.copy(camPos);
    this.camera.lookAt(camPos.clone().add(fwd));

    // aim point: ray from camera through crosshair
    const o: V3 = [camPos.x, camPos.y, camPos.z];
    const dir: V3 = [fwd.x, fwd.y, fwd.z];
    const hit = this.rayHit(o, dir, 800, true);
    const len = hit?.timeOfImpact ?? 800;
    this.aim = [o[0] + dir[0] * len, o[1] + dir[1] * len, o[2] + dir[2] * len];
    // Where the weapons actually point: torso-forward, pulled toward the camera aim point only while the
    // torso keeps up with the camera. The cross marks this; the dot (fixed at screen centre) marks the camera.
    const tp = this.myModel.root.position;
    const eye: V3 = [tp.x, tp.y + c.dims.torsoY, tp.z];
    const pitchW = Math.max(PITCH_MIN, Math.min(PITCH_MAX, this.camPitch));
    const wDir = weaponAim(
      dirFrom(this.torsoRender, pitchW),
      [this.aim[0] - eye[0], this.aim[1] - eye[1], this.aim[2] - eye[2]],
      Math.abs(angleDiff(this.camYaw, this.torsoRender)),
    );
    const wHit = this.rayHit(eye, wDir, 800, true);
    const wLen = wHit?.timeOfImpact ?? 800;
    this.aimDist = wHit ? wLen : null;
    const owner = wHit ? this.colliderOwner.get(wHit.collider.handle) : undefined;
    if (owner === undefined) this.aimTarget = null;
    else {
      const o2 = this.players.get(owner);
      this.aimTarget = this.init.mode === "tdm" && o2?.team === this.myInfo.team ? "friend" : "enemy";
    }
    this.camera.updateMatrixWorld();
    const sp = new THREE.Vector3(eye[0] + wDir[0] * wLen, eye[1] + wDir[1] * wLen, eye[2] + wDir[2] * wLen).project(this.camera);
    if (sp.z > 1) {
      sp.x = -sp.x;
      sp.y = -sp.y;
    }
    const m = 28;
    this.hud.aimAt(
      Math.max(m, Math.min(this.app.width - m, ((sp.x + 1) / 2) * this.app.width)),
      Math.max(m, Math.min(this.app.height - m, ((1 - sp.y) / 2) * this.app.height)),
    );
  }

  private updateHud() {
    const st = this.status.get(this.me);
    this.hud.updateWeapons(this.weapons, this.aimDist, this.lock);
    this.hud.range(this.aimDist, this.aimTarget);
    const ab = this.myChassis.ability;
    if (ab) {
      const ready = this.alive && this.st.jumpCd <= 0 && (ab.id !== "jump" || this.st.grounded);
      const prog = this.alive ? 1 - this.st.jumpCd / ab.cooldown : 0;
      this.hud.ability(ab.name, prog, ready, this.alive && this.st.mode === 1);
      this.touch?.abilityState(prog, ready, this.alive && this.st.mode === 1);
    }
    this.hud.setMode(this.myChassis, this.st.mode);
    const meFlags = this.myFlags;
    // charging fills with the charge; repairing fills from the health it started at to full health
    const rp = GAME.repair;
    const repairing = this.alive && this.st.rep >= rp.charge;
    let repFill = this.alive && this.st.rep > 0 ? this.st.rep / rp.charge : 0;
    if (repairing) {
      const share = healthShare(this.myChassis, st?.hp ?? this.myChassis.hp, this.weapons);
      this.repStart ??= share;
      repFill = this.repStart >= 1 - 1e-6 ? 1 : Math.max(0, Math.min(1, (share - this.repStart) / (1 - this.repStart)));
    } else this.repStart = null;
    const pct = Math.floor(repFill * 100);
    const rep = !this.alive || this.st.rep <= 0 ? [] : [{ text: `${repairing ? "REPAIR" : "CHARGE"} ${pct}%`, fill: repFill, cls: repairing ? "repair" : "charge" }];
    this.hud.effects(this.alive ? [...(this.st.slow > 0 ? ["SLOW"] : []), ...(meFlags & 8 ? ["MARKED"] : []), ...rep] : []);
    this.touch?.repairState(repFill, repairing);
    this.hud.updateDoll(this.myChassis, st?.hp ?? this.myChassis.hp, this.weapons);
    this.hud.updateLegs(wrapAngle(this.st.legYaw - this.torsoRender), wrapAngle(this.camYaw - this.torsoRender));
    if (st && !st.alive && !this.ended) this.updateDeath(st.respawn);
    this.hud.center(null);
    const mm = Math.floor(this.timeLeft / 60);
    const ss = String(this.timeLeft % 60).padStart(2, "0");
    const timer = `${mm}:${ss}`;
    let score: string;
    if (this.init.mode === "raid") {
      const mine = this.live.get(this.me) ?? 0;
      const top = Math.max(0, ...this.live.values());
      score = `<small>SCORE</small><span>${mine}</span><small>TOP</small><span>${top}</span>`;
    } else if (this.init.mode === "tdm") {
      score = `<span class="blue">${this.teamScores[0]}</span><small>${this.init.scoreLimit}</small><span class="red">${this.teamScores[1]}</span>`;
    } else {
      const mine = this.scores.get(this.me)?.kills ?? 0;
      const top = Math.max(0, ...[...this.scores.values()].map((s) => s.kills));
      score = `<small>K</small><span>${mine}</span><small>TOP</small><span>${top}</span><small>/${this.init.scoreLimit}</small>`;
    }
    score += `<small>DMG</small><span>${Math.round(this.myDamage)}</span>`;
    this.hud.setTop(`<div class="mode">${this.init.mode.toUpperCase()}</div><div class="score">${score}</div>${this.tutorial ? "" : `<div class="time">${timer}</div>`}${this.net}`);
  }

  /** link RTT and whether it goes through a TURN relay, refreshed every 2 s */
  private pollNet(dt: number) {
    this.netPoll -= dt;
    if (this.netPoll > 0 || session.practice) return;
    this.netPoll = 2;
    if (this.client.isHost) {
      this.net = `<div class="net">HOST</div>`;
      return;
    }
    void this.client.ch.stats().then((s) => {
      if (!s) return;
      const ms = s.rtt === null ? "—" : `${Math.round(s.rtt)}`;
      this.net = `<div class="net ${s.relay ? "relay" : ""}"><span>${ms}</span><small>MS</small><small>${s.relay ? "RELAY" : "P2P"}</small></div>`;
    });
  }

  /** merge in fresh scores from the host, and resync our live damage counter in case a hit marker was lost */
  private syncScores(list: ScoreEntry[]) {
    for (const s of list) this.scores.set(s.id, s);
    const mine = this.scores.get(this.me);
    if (mine) this.myDamage = mine.damage;
  }

  private scoreRows(): ScoreRow[] {
    return [...this.players.values()].map((p) => ({
      name: p.name,
      kills: this.scores.get(p.id)?.kills ?? 0,
      deaths: this.scores.get(p.id)?.deaths ?? 0,
      damage: this.scores.get(p.id)?.damage ?? 0,
      score: this.live.get(p.id) ?? this.scores.get(p.id)?.score ?? 0,
      team: p.team,
      me: p.id === this.me,
      chassis: chassis(p.loadout.chassis).name,
    }));
  }

  private refreshBoard() {
    this.hud.board(this.boardOpen, this.scoreRows(), this.init.mode);
  }

  // ------------------------------------------------------------------- menus

  /** the Esc menu; before the first deploy it also holds the presets, and its button deploys */
  private showMenu() {
    if (this.tut?.done) return this.showTutorialDone();
    const first = !this.deployed && !this.tut;
    this.menuStage?.dispose();
    this.menuStage = first ? new PresetStage() : null;
    const sens = h("input", { type: "range", min: "0.2", max: "3", step: "0.05" }) as HTMLInputElement;
    sens.value = String(settings.sensitivity);
    sens.oninput = () => {
      settings.sensitivity = Number(sens.value);
      saveSettings();
    };
    const swap = h("input", { type: "checkbox", checked: settings.swapFire }) as HTMLInputElement;
    swap.onchange = () => {
      settings.swapFire = swap.checked;
      saveSettings();
    };
    // the profiler overlay, for devices without F3
    const prof_ = h("input", { type: "checkbox", checked: prof.on }) as HTMLInputElement;
    prof_.onchange = () => prof.toggle(prof_.checked);
    this.hud.overlay(
      h(
        "div",
        { class: `panel menu-panel ${first ? "deploy" : ""}` },
        h("div", { class: "label" }, first ? "Deploy" : "Menu"),
        this.menuStage?.el ?? null,
        h("button", { class: "btn primary big", onclick: () => (first ? this.firstDeploy() : this.input.lock()) }, first ? "Deploy" : "Resume"),
        h("label", { class: "field" }, h("span", { class: "label" }, "Sensitivity"), sens),
        h("label", { class: "field" }, h("span", { class: "label" }, "Swap fire buttons"), swap),
        h("label", { class: "field" }, h("span", { class: "label" }, "Profiler"), prof_),
        h("button", { class: "btn", onclick: () => this.startBench() }, "Benchmark"),
        isTouch ? null : h(
          "div",
          { class: "keys" },
          ...[
            ["WASD", "Move"],
            ["Mouse", "Aim"],
            ["LMB / RMB", settings.swapFire ? "Fire active group / all" : "Fire all / active group"],
            ["1–5", "Select active group"],
            ["R", "Reload"],
            ["H", "Repair"],
            ...(this.myChassis?.ability ? [["Space", this.myChassis.ability.name]] : []),
            ["Tab", "Scores"],
            ["Esc", "Menu"],
          ].map(([k, v]) => h("div", null, h("span", { class: "key" }, k), h("span", null, v))),
        ),
        h(
          "button",
          {
            class: "btn danger",
            onclick: () => {
              void this.toTitle();
            },
          },
          "Leave match",
        ),
      ),
      first, // clicks on the panel must not grab the mouse before Deploy
    );
  }

  /** the tutorial's last panel */
  private showTutorialDone() {
    this.hud.overlay(
      h(
        "div",
        { class: "panel menu-panel" },
        h("div", { class: "label" }, "Tutorial"),
        h("h1", null, "Complete"),
        h("button", { class: "btn primary big", onclick: () => void this.toTitle() }, "Finish"),
      ),
      true,
    );
  }

  /** what a deploy sends: the pilot's selected preset, or the tutorial's mech */
  private deployLoadout() {
    return this.tut ? sanitizeLoadout(GAME.tutorial.loadout) : dressed(settings.slots[settings.selectedSlot]);
  }

  // ------------------------------------------------------------ benchmark

  private startBench() {
    this.menuStage?.dispose();
    this.menuStage = null;
    this.hud.overlay(null);
    this.bench = new Bench(this.map);
  }

  /** the camera flies the benchmark loop; the sun's shadow box follows it, as it follows the player in play */
  private runBench(dt: number) {
    const r = this.bench!.update(dt, this.camera);
    const p = this.camera.position;
    this.sun.target.position.set(p.x, p.y - 30, p.z);
    this.sun.position.set(p.x + SUN_OFFSET.x, p.y - 30 + SUN_OFFSET.y, p.z + SUN_OFFSET.z);
    this.aimDist = null;
    this.aimTarget = null;
    if (!r) return;
    this.bench = null;
    this.showBenchResult(r);
  }

  private showBenchResult(r: BenchResult) {
    const info = this.app.renderer.info.render;
    const rows: [string, string][] = [
      ["FPS", r.fps.toFixed(1)],
      ["Frame avg", `${r.avg.toFixed(1)} ms`],
      ["Frame p95", `${r.p95.toFixed(1)} ms`],
      ["Frame max", `${r.max.toFixed(1)} ms`],
      ["GPU", prof.on && prof.gpu !== null ? `${prof.gpu.toFixed(1)} ms` : "—"],
      ["Tier", LOW ? "LOW" : "HIGH"],
      ["Render scale", this.app.renderScale.toFixed(2)],
      ["Draws", String(info.calls)],
      ["Triangles", String(info.triangles)],
    ];
    console.table(Object.fromEntries(rows));
    this.hud.overlay(
      h(
        "div",
        { class: "panel menu-panel" },
        h("div", { class: "label" }, "Benchmark"),
        ...rows.map(([k, v]) => h("div", { class: "field" }, h("span", { class: "label" }, k), h("span", { class: "mono" }, v))),
        h("button", { class: "btn", onclick: () => this.showMenu() }, "Back"),
      ),
      true,
    );
  }

  /** into the arena for the first time, as the selected preset */
  private firstDeploy() {
    this.client.send({ t: "respawn", loadout: this.deployLoadout() });
    this.input.lock();
  }

  // ------------------------------------------------------------ redeploy

  /** destroyed: the presets are right there (selected one in the middle, neighbours beside it); deploy by hand once the timer is out */
  private showDeath() {
    this.dead = true;
    this.input.unlock();
    const timer = h("div", { class: "mono big" });
    const deploy = h("button", { class: "btn primary big", onclick: () => this.deploy() }, "Deploy") as HTMLButtonElement;
    deploy.disabled = true;
    const stage = this.tut ? null : new PresetStage(); // the tutorial's mech cannot be changed
    this.deathUi = { timer, deploy, stage };
    this.hud.overlay(h("div", { class: "panel menu-panel death" }, h("div", { class: "label" }, "Destroyed"), timer, stage?.el ?? null, deploy), true);
  }

  private hideDeathUi() {
    this.deathUi?.stage?.dispose();
    this.deathUi = null;
  }

  private hideDeath() {
    this.dead = false;
    this.hideDeathUi();
    if (!this.ended) this.hud.overlay(null);
  }

  private updateDeath(sec: number) {
    const d = this.deathUi;
    if (!d) return;
    const t = sec > 0 ? `REDEPLOY ${sec}` : "READY";
    if (d.timer.textContent !== t) d.timer.textContent = t;
    d.deploy.disabled = sec > 0;
  }

  private deploy() {
    if (!this.deathUi || this.deathUi.deploy.disabled) return;
    this.client.send({ t: "respawn", loadout: this.deployLoadout() });
    this.input.lock(); // the click is the gesture pointer lock needs
  }

  private hideMenu() {
    this.menuStage?.dispose();
    this.menuStage = null;
    if (!this.ended) this.hud.overlay(null);
  }

  private async toLobby() {
    const { LobbyScene } = await import("./LobbyScene");
    await this.app.go(new LobbyScene(this.app));
  }

  /** the connection is gone, or the pilot left: back to the title, where the next match is one button */
  private async toTitle() {
    session.leave();
    const { TitleScene } = await import("./TitleScene");
    await this.app.go(new TitleScene(this.app));
  }

  resize(w: number, hgt: number) {
    this.camera.aspect = w / hgt;
    this.camera.updateProjectionMatrix();
  }

  exit() {
    this.client.onGame = null;
    this.client.onStart = null;
    this.client.onRoom = null;
    this.client.onHandoff = null;
    this.unsubs.forEach((u) => u());
    this.input.dispose();
    this.hideDeathUi();
    this.tut?.dispose();
    this.menuStage?.dispose();
    this.npcs.dispose();
    this.pickups.dispose();
    this.touch?.dispose();
    this.hud.dispose();
    this.fx.dispose();
    this.mapRender.dispose();
    this.myModel?.dispose();
    for (const r of this.remotes.values()) r.model.dispose();
    this.debris.dispose();
    this.phys.world.free();
  }
}

function tupleToPose(m: Snapshot["m"][number]): Pose {
  return { x: m[1], y: m[2], z: m[3], legYaw: m[4], torsoYaw: m[5], pitch: m[6], mode: (m[7] >> 1) & 1 };
}

function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

function partName(c: string) {
  return ({ legs: "LEGS", torso: "TORSO" } as Record<string, string>)[c] ?? c;
}

/** end-of-match callouts: the best in a few simple categories, skipped if nobody earned them (e.g. a 0-0 draw) */
function medals(rows: ScoreRow[]): { label: string; row: ScoreRow }[] {
  const best = (f: (r: ScoreRow) => number) => rows.reduce((a, b) => (f(b) > f(a) ? b : a), rows[0]);
  const out: { label: string; row: ScoreRow }[] = [];
  const add = (label: string, f: (r: ScoreRow) => number) => {
    const row = best(f);
    if (f(row) > 0) out.push({ label, row });
  };
  add("TOP DAMAGE", (r) => r.damage);
  add("TOP KILLS", (r) => r.kills);
  add("BEST K/D", (r) => (r.deaths ? r.kills / r.deaths : r.kills));
  return out;
}

