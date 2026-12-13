import * as THREE from "three";
import type { App, Scene } from "../core/app";
import { h, toast } from "../core/dom";
import { session } from "../core/session";
import { saveSettings, settings } from "../core/settings";
import { GAME } from "../content/data";
import { buildMap, type MapDef } from "../content/maps";
import { chassis, PITCH_MAX, PITCH_MIN, type ChassisDef, type HpPart, type V3 } from "../content/mechs";
import { weaponOrNull } from "../content/weapons";
import { F_GROUPS, F_JUMP, F_RELOAD, groupBit, type HostMsg, type InputCmd, type MatchInit, type PlayerInfo, type ScoreEntry, type Snapshot } from "../net/protocol";
import type { RoomClient } from "../net/RoomClient";
import { quantizeCmd } from "../net/codec";
import { createKCC, createMechCollider, createWorld, GROUPS_DEBRIS, mechCapsule, Q_STATIC, Q_STATIC_MECH, RAPIER, removeChunk, type PhysWorld } from "../sim/physics";
import { stepMove, type MoveState, type Mover } from "../sim/movement";
import { angleDiff, dirFrom, DT, lerpAngle, lerpPose, mountMuzzle, wrapAngle, type Pose } from "../sim/kinematics";
import { WeaponState } from "../sim/weaponState";
import { projId, stepWeapons, weaponAim, type Shot } from "../sim/shots";
import { MechModel, PLAYER_COLORS, TEAM_COLORS } from "../render/MechModel";
import { addLights, MapRender } from "../render/MapRender";
import { Effects } from "../render/Effects";
import { Hud, type ScoreRow } from "../game/Hud";
import { Input } from "../game/Input";

// Remote mechs are drawn this many ticks in the past (relative to the newest snapshot arrival times),
// adapted to measured arrival jitter: 2 snapshot intervals (survives one lost snapshot) + jitter margin.
const INTERP_MIN = 4;
const INTERP_MAX = 20; // keep within the host's rewind window (HostSim REWIND_MAX)
const EXTRAP_MAX = 6; // ticks of extrapolation when snapshots run dry
const MAX_DEBRIS = 160;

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
  tag: HTMLElement;
}

interface Debris {
  body: RAPIER.RigidBody;
  mesh: THREE.Mesh;
  life: number;
}

export class GameScene implements Scene {
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(70, 1, 0.1, 1200);
  private map: MapDef;
  private phys!: PhysWorld;
  private mapRender!: MapRender;
  private fx!: Effects;
  private hud!: Hud;
  private input!: Input;
  private sun!: THREE.DirectionalLight;

  private players = new Map<number, PlayerInfo>();
  private remotes = new Map<number, Remote>();
  private status = new Map<number, MechStatus>();
  private scores = new Map<number, ScoreEntry>();
  private teamScores: [number, number] = [0, 0];
  private snaps: Snapshot[] = [];
  private latestK = -1;
  private timeLeft = 0;

  // local player
  private me: number;
  private myInfo!: PlayerInfo;
  private myChassis!: ChassisDef;
  private myModel!: MechModel;
  /** fire groups switched on (bit g - 1); every group starts on */
  private groupsOn = F_GROUPS;
  private mover!: Mover;
  private st: MoveState = { x: 0, y: 0, z: 0, legYaw: 0, torsoYaw: 0, vy: 0, grounded: false, jumpCd: 0 };
  private prevSt: MoveState = { ...this.st };
  private weapons: (WeaponState | null)[] = [];
  private pending: InputCmd[] = [];
  private recent: InputCmd[] = [];
  private seq = 0;
  private camYaw = 0;
  private camPitch = 0;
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

  private debris: Debris[] = [];
  private debrisGeo = new THREE.BoxGeometry(1, 1, 1);
  private debrisMat = new THREE.MeshStandardMaterial({ color: 0x8c7a62, roughness: 0.9 });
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
  ) {
    this.map = buildMap(init.map);
    this.me = init.you;
  }

  async enter() {
    const init = this.init;
    this.phys = createWorld(this.map, init.destroyed);
    this.mapRender = new MapRender(this.map, init.destroyed);
    this.scene.add(this.mapRender.group);
    this.sun = addLights(this.scene, this.map);
    this.fx = new Effects(this.scene);
    this.hud = new Hud(this.app.ui);
    this.input = new Input(this.app.renderer.domElement);
    this.input.onLockChange = (locked) => {
      if (!locked && !this.ended) this.showMenu();
      else if (locked) this.hideMenu();
    };
    this.input.onKey = (code, down) => {
      if (code === "Tab") {
        this.boardOpen = down;
        this.refreshBoard();
      }
      const n = /^(?:Digit|Numpad)(\d)$/.exec(code);
      if (down && n && this.input.locked && +n[1] >= 1 && +n[1] <= GAME.fireGroups) {
        this.groupsOn ^= groupBit(+n[1]);
        this.hud.setGroups(this.groupsOn);
      }
    };

    for (const s of init.scores) this.scores.set(s.id, s);
    this.setRoster(init.players);
    this.timeLeft = init.timeLimit;

    this.client.onGame = (msg, rel) => this.onMsg(msg, rel);
    this.client.onStart = (i) => {
      // host restarted a match (e.g. after re-join)
      void this.app.go(new GameScene(this.app, this.client, i));
    };
    this.client.onRoom = (room) => {
      if (room.phase === "lobby") void this.toLobby();
    };
    this.unsubs.push(
      this.client.addCloseListener((reason) => {
        toast(reason, "error");
        void this.toTitle(session.practice);
      }),
    );
    if (import.meta.env.DEV) (window as unknown as { __game: GameScene }).__game = this;
    // pointer lock needs a user gesture; joiners arrive here from a network message, so show the menu
    this.showMenu(true);
    this.input.lock();
  }

  // ----------------------------------------------------------------- roster

  private setRoster(list: PlayerInfo[]) {
    const ids = new Set(list.map((p) => p.id));
    for (const [id, r] of this.remotes) {
      if (!ids.has(id)) {
        r.model.dispose();
        r.tag.remove();
        this.colliderOwner.delete(r.collider.handle);
        this.phys.world.removeCollider(r.collider, false);
        this.remotes.delete(id);
      }
    }
    for (const p of list) {
      this.players.set(p.id, p);
      if (!this.scores.has(p.id)) this.scores.set(p.id, { id: p.id, kills: 0, deaths: 0 });
      if (p.id === this.me) {
        if (!this.myModel) this.setupSelf(p);
        continue;
      }
      if (this.remotes.has(p.id)) continue;
      const c = chassis(p.loadout.chassis);
      const model = new MechModel(c, p.loadout, this.colorFor(p));
      this.scene.add(model.root);
      const collider = createMechCollider(this.phys.world, c, 0, -200, 0);
      this.colliderOwner.set(collider.handle, p.id);
      const enemy = this.init.mode !== "tdm" || p.team !== this.players.get(this.me)?.team;
      const tag = h("div", { class: `tag ${enemy ? "enemy" : "friend"}` }, p.name);
      this.hud.tagsEl.append(tag);
      this.remotes.set(p.id, {
        info: p,
        chassis: c,
        model,
        collider,
        pose: { x: 0, y: -200, z: 0, legYaw: 0, torsoYaw: 0, pitch: 0 },
        lastPos: new THREE.Vector3(),
        speed: 0,
        tag,
      });
    }
    for (const id of [...this.players.keys()]) if (!ids.has(id)) this.players.delete(id);
  }

  private colorFor(p: PlayerInfo) {
    return this.init.mode === "tdm" ? TEAM_COLORS[p.team] : PLAYER_COLORS[p.id % PLAYER_COLORS.length];
  }

  private setupSelf(p: PlayerInfo) {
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
    this.hud.setGroups(this.groupsOn);
  }

  // --------------------------------------------------------------- messages

  private onMsg(msg: HostMsg, _rel: boolean) {
    switch (msg.t) {
      case "s":
        this.onSnapshot(msg);
        break;
      case "kill": {
        for (const s of msg.scores) this.scores.set(s.id, s);
        this.teamScores = msg.teamScores;
        const killer = this.players.get(msg.killer);
        const victim = this.players.get(msg.victim);
        const wname = weaponOrNull(msg.weapon)?.name ?? msg.weapon;
        const kn = killer ? esc(killer.name) : "Environment";
        this.hud.feed(`<b class="${msg.killer === this.me ? "me" : ""}">${kn}</b> <i>[${esc(wname)}]</i> <b class="${msg.victim === this.me ? "me" : ""}">${esc(victim?.name ?? "?")}</b>`);
        if (msg.killer === this.me && msg.victim !== this.me) this.hud.message(`DESTROYED ${victim?.name ?? ""}`, 1500);
        const r = this.remotes.get(msg.victim);
        if (r) {
          const p = r.pose;
          this.fx.explosion([p.x, p.y + r.chassis.dims.torsoY, p.z], 4, 0xff9a40);
        } else if (msg.victim === this.me) {
          this.fx.explosion([this.st.x, this.st.y + this.myChassis.dims.torsoY, this.st.z], 4, 0xff9a40);
        }
        this.refreshBoard();
        break;
      }
      case "destroy":
        for (const id of msg.ids) this.destroyChunk(id, [msg.ox, msg.oy, msg.oz]);
        break;
      case "hm":
        for (const [, killed] of msg.v) this.hud.hit(!!killed);
        break;
      case "part":
        if (msg.mech === this.me) this.hud.message(`${partName(msg.comp)} DESTROYED`, 2000);
        break;
      case "roster":
        for (const s of msg.scores) this.scores.set(s.id, s);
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
      const [id, , , , , , , alive, hpT, hpLg, off, respawn] = m;
      const prev = this.status.get(id);
      const st: MechStatus = { alive: !!alive, hp: { torso: hpT, legs: hpLg }, off, respawn };
      this.status.set(id, st);
      if (id === this.me && prev && prev.alive && st.alive) {
        if (hpT < prev.hp.torso || hpLg < prev.hp.legs) this.hud.damaged();
      }
    }
    // other players' shots
    for (const f of s.fx) {
      const shooter = f[1];
      const r = this.remotes.get(shooter);
      if (!r) continue;
      const wid = r.info.loadout.weapons[f[2]];
      const def = weaponOrNull(wid);
      if (!def) continue;
      if (f[0] === "h") {
        const from = mountMuzzle(r.chassis, f[2], r.pose);
        this.fx.tracer(from, [f[3], f[4], f[5]], def);
      } else {
        this.fx.spawnProjectile(projId(shooter, f[3], f[2], f[4]), [f[5], f[6], f[7]], [f[8], f[9], f[10]], def, false);
      }
    }

    // reconcile own state
    const meStatus = this.status.get(this.me);
    if (!meStatus || !s.me) return;
    const wasAlive = this.alive;
    this.alive = meStatus.alive;
    if (!this.alive) {
      this.pending = [];
      return;
    }
    const before = new THREE.Vector3(this.st.x, this.st.y, this.st.z);
    this.st.x = s.me.x;
    this.st.y = s.me.y;
    this.st.z = s.me.z;
    this.st.legYaw = s.me.ly;
    this.st.torsoYaw = s.me.ty;
    this.st.vy = s.me.vy;
    this.st.grounded = !!s.me.g;
    this.st.jumpCd = s.me.jc ?? 0;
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
    this.ended = true;
    for (const s of msg.scores) this.scores.set(s.id, s);
    this.teamScores = msg.teamScores;
    this.input.unlock();
    const rows = this.scoreRows();
    rows.sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    this.hud.overlay(
      h(
        "div",
        { class: "panel end-panel" },
        h("div", { class: "label" }, "Match over"),
        h("h1", null, msg.winner),
        this.init.mode === "tdm" ? h("div", { class: "mono big" }, h("span", { class: "blue" }, `BLUE ${msg.teamScores[0]}`), " : ", h("span", { class: "red" }, `${msg.teamScores[1]} RED`)) : null,
        h(
          "table",
          { class: "results" },
          h("tr", null, h("th", null, "Pilot"), h("th", null, "K"), h("th", null, "D")),
          ...rows.map((r) => h("tr", { class: r.me ? "me" : "" }, h("td", null, r.name), h("td", null, r.kills), h("td", null, r.deaths))),
        ),
        h("span", { class: "lamp warn" }, "Returning to room"),
      ),
    );
  }

  private destroyChunk(id: number, origin: V3) {
    if (!this.phys.chunkColliders[id]) return;
    removeChunk(this.phys, id);
    this.mapRender.destroyChunk(id);
    const c = this.map.chunks[id];
    this.debrisMat.color.setHex(c.color);
    for (let i = 0; i < 3; i++) {
      if (this.debris.length >= MAX_DEBRIS) {
        const old = this.debris.shift()!;
        this.phys.world.removeRigidBody(old.body);
        old.mesh.removeFromParent();
      }
      const s = 0.5 + Math.random() * 0.6;
      const body = this.phys.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(c.x + (Math.random() - 0.5) * 1.2, c.y + (Math.random() - 0.5) * 1.2, c.z + (Math.random() - 0.5) * 1.2),
      );
      this.phys.world.createCollider(RAPIER.ColliderDesc.cuboid(s / 2, s / 2, s / 2).setCollisionGroups(GROUPS_DEBRIS).setDensity(2), body);
      const dx = c.x - origin[0];
      const dy = c.y - origin[1];
      const dz = c.z - origin[2];
      const dl = Math.hypot(dx, dy, dz) || 1;
      const k = 6 + Math.random() * 6;
      body.setLinvel({ x: (dx / dl) * k + (Math.random() - 0.5) * 4, y: 3 + Math.random() * 6, z: (dz / dl) * k + (Math.random() - 0.5) * 4 }, true);
      body.setAngvel({ x: Math.random() * 6 - 3, y: Math.random() * 6 - 3, z: Math.random() * 6 - 3 }, true);
      const mesh = new THREE.Mesh(this.debrisGeo, new THREE.MeshStandardMaterial({ color: c.color, roughness: 0.9 }));
      mesh.scale.setScalar(s);
      mesh.castShadow = true;
      this.scene.add(mesh);
      this.debris.push({ body, mesh, life: 8 + Math.random() * 4 });
    }
    this.fx.flash([c.x, c.y, c.z], 0xd8c8a8, 1.6, 0.25);
  }

  // ------------------------------------------------------------------- tick

  private renderTick(): number {
    return (performance.now() / 1000) * 60 + this.clockOffset - this.interpDelay;
  }

  private simulate(cmd: InputCmd, withFx: boolean) {
    const hp = this.status.get(this.me)?.hp;
    stepMove(this.mover, this.st, { mx: cmd.mx, mz: cmd.mz, y: cmd.y, jump: (cmd.f & F_JUMP) !== 0 }, !!hp && hp.legs <= 0, DT);
    const pose: Pose = { x: this.st.x, y: this.st.y, z: this.st.z, legYaw: this.st.legYaw, torsoYaw: this.st.torsoYaw, pitch: cmd.p };
    this.shots.length = 0;
    stepWeapons(this.myChassis, this.myInfo.loadout, this.weapons, pose, cmd, this.me, DT, withFx ? this.shots : null);
    if (!withFx) return;
    for (const s of this.shots) {
      if (s.def.kind === "hitscan") {
        const t = this.ray(s.origin, s.dir, s.def.range, true);
        const len = t ?? s.def.range;
        this.fx.tracer(s.origin, [s.origin[0] + s.dir[0] * len, s.origin[1] + s.dir[1] * len, s.origin[2] + s.dir[2] * len], s.def);
      } else {
        this.fx.spawnProjectile(projId(this.me, cmd.s, s.mount, s.pellet), s.origin, s.dir, s.def, true);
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
    // one button fires the toggled groups, the other fires all of them (swappable in settings)
    const [toggledBtn, allBtn] = settings.swapFire ? [2, 1] : [1, 2];
    const fire = ((btn & toggledBtn ? this.groupsOn : 0) | (btn & allBtn ? F_GROUPS : 0)) & F_GROUPS;
    const jump = this.input.consumeJump() ? F_JUMP : 0;
    const reload = this.input.consumeReload();
    // quantized exactly like the wire, so prediction matches what the host simulates
    const cmd: InputCmd = quantizeCmd({
      s: this.seq++,
      mx: ax.mx,
      mz: ax.mz,
      y: wrapAngle(this.camYaw),
      p: Math.max(PITCH_MIN, Math.min(PITCH_MAX, this.camPitch)),
      f: fire | (reload ? F_RELOAD : 0) | jump,
      a: [this.aim[0], this.aim[1], this.aim[2]],
      rt: this.renderTick(),
    });
    this.prevSt = { ...this.st };
    if (this.alive && !this.ended) {
      this.simulate(cmd, true);
      this.pending.push(cmd);
      if (this.pending.length > 120) this.pending.shift();
    }
    this.recent.push(cmd);
    if (this.recent.length > 3) this.recent.shift();
    this.client.sendInputs({ t: "in", c: this.recent });

    // debris physics
    this.phys.world.step();
  }

  update(dt: number) {
    if (!this.myModel) return;
    // mouse look (every frame for responsiveness)
    const look = this.input.look();
    this.camYaw = wrapAngle(this.camYaw + look.yaw);
    this.camPitch = Math.max(-0.9, Math.min(0.75, this.camPitch + look.pitch));

    this.acc += dt;
    let n = 0;
    while (this.acc >= DT && n < 8) {
      this.acc -= DT;
      this.fixedTick();
      n++;
    }
    if (n === 8) this.acc = 0;
    const alpha = this.acc / DT;
    // slew slowly: at most ~8 ticks/s, so the remote timeline slows or speeds up but never runs backwards
    this.interpDelay += (this.interpTarget - this.interpDelay) * Math.min(1, dt * 0.5);
    this.pollNet(dt);

    this.updateRemotes(dt);
    this.updateSelf(dt, alpha);
    this.updateCamera();
    this.fx.update(dt, (o, d, len, own) => this.ray(o, d, len, own));
    this.updateDebris(dt);
    this.updateHud();
    this.app.renderer.render(this.scene, this.camera);
  }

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

    for (const [id, r] of this.remotes) {
      const ma = a?.m.find((m) => m[0] === id);
      if (!ma) {
        r.model.root.visible = false;
        r.tag.style.display = "none";
        continue;
      }
      const mb = b?.m.find((m) => m[0] === id);
      const pa = tupleToPose(ma);
      let pose = mb ? lerpPose(pa, tupleToPose(mb), t) : pa;
      if (ex > 0 && ma[7]) {
        const mp = prev?.m.find((m) => m[0] === id);
        if (mp && mp[7]) {
          const pp = tupleToPose(mp);
          if (Math.hypot(pa.x - pp.x, pa.z - pp.z) < 5) pose = lerpPose(pp, pa, 1 + ex); // skip across respawns
        }
      }
      r.pose = pose;
      const st = this.status.get(id);
      const alive = !!ma[7];
      r.model.root.visible = true;
      // walk speed from movement
      const moved = Math.hypot(pose.x - r.lastPos.x, pose.z - r.lastPos.z);
      const fwd = Math.sin(pose.legYaw) * (pose.x - r.lastPos.x) + Math.cos(pose.legYaw) * (pose.z - r.lastPos.z);
      const sp = dt > 0 ? (moved / dt) * (fwd < -0.001 ? -1 : 1) : 0;
      r.speed += (Math.min(40, sp) - r.speed) * Math.min(1, dt * 10);
      const air = dt > 0 && Math.abs(pose.y - r.lastPos.y) / dt > 1.5;
      r.lastPos.set(pose.x, pose.y, pose.z);
      r.model.setState(alive, st?.off ?? 0);
      r.model.update(pose, alive ? r.speed : 0, dt, alive && air);
      const cap = mechCapsule(r.chassis);
      r.collider.setEnabled(alive);
      r.collider.setTranslation({ x: pose.x, y: pose.y + cap.centerY, z: pose.z });
      this.placeTag(r, alive);
    }
  }

  private placeTag(r: Remote, alive: boolean) {
    const v = new THREE.Vector3(r.pose.x, r.pose.y + r.chassis.dims.height + 1.2, r.pose.z);
    const dist = v.distanceTo(this.camera.position);
    v.project(this.camera);
    if (!alive || v.z > 1 || dist > 160) {
      r.tag.style.display = "none";
      return;
    }
    r.tag.style.display = "";
    r.tag.style.transform = `translate(-50%,-100%) translate(${((v.x + 1) / 2) * this.app.width}px, ${((1 - v.y) / 2) * this.app.height}px)`;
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
    this.myModel.setState(this.alive, this.weapons.reduce((mask, w, i) => (w && w.hp <= 0 ? mask | (1 << i) : mask), 0));
    this.mover.collider.setEnabled(this.alive);
    this.myModel.update({ x, y, z, legYaw, torsoYaw: this.alive ? this.torsoRender : legYaw, pitch }, this.alive ? this.mySpeed : 0, dt, this.alive && !this.st.grounded && this.st.vy > -8);
    this.sun.position.set(x + 60, y + 120, z + 40);
    this.sun.target.position.set(x, y, z);
  }

  private updateCamera() {
    const c = this.myChassis;
    const root = this.myModel.root.position;
    const pivot = new THREE.Vector3(root.x, root.y + c.dims.torsoY + c.dims.torso[1] + 2.2, root.z);
    const dist = c.dims.height * 1.5 + 4;
    const yaw = this.camYaw;
    const pitch = this.camPitch;
    const fwd = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    const right = new THREE.Vector3(-Math.cos(yaw), 0, Math.sin(yaw));
    const shoulder = pivot.clone().addScaledVector(right, c.dims.torso[0] + c.dims.arm[0] * 2 + 0.6);
    // keep camera out of walls
    const back = fwd.clone().negate();
    const wall = this.phys.world.castRay(new RAPIER.Ray(shoulder, back), dist, true, undefined, Q_STATIC);
    const d = wall ? Math.max(1.5, wall.timeOfImpact - 0.4) : dist;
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

  private updateDebris(dt: number) {
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.life -= dt;
      const p = d.body.translation();
      const q = d.body.rotation();
      d.mesh.position.set(p.x, p.y, p.z);
      d.mesh.quaternion.set(q.x, q.y, q.z, q.w);
      if (d.life <= 0 || p.y < -20) {
        this.phys.world.removeRigidBody(d.body);
        d.mesh.removeFromParent();
        (d.mesh.material as THREE.Material).dispose();
        this.debris.splice(i, 1);
      }
    }
  }

  private updateHud() {
    const st = this.status.get(this.me);
    this.hud.updateWeapons(this.weapons, this.aimDist);
    this.hud.range(this.aimDist, this.aimTarget);
    const ab = this.myChassis.ability;
    if (ab) this.hud.ability(ab.name, this.alive ? 1 - this.st.jumpCd / ab.cooldown : 0, this.alive && this.st.grounded && this.st.jumpCd <= 0);
    this.hud.updateDoll(this.myChassis, st?.hp ?? this.myChassis.hp, this.weapons);
    this.hud.updateLegs(wrapAngle(this.st.legYaw - this.torsoRender), wrapAngle(this.camYaw - this.torsoRender));
    if (st && !st.alive && !this.ended) this.hud.center(`DESTROYED — redeploying in ${st.respawn}`);
    else this.hud.center(null);
    const mm = Math.floor(this.timeLeft / 60);
    const ss = String(this.timeLeft % 60).padStart(2, "0");
    const timer = session.practice ? "PRACTICE" : `${mm}:${ss}`;
    let score: string;
    if (this.init.mode === "tdm") {
      score = `<span class="blue">${this.teamScores[0]}</span><small>${this.init.scoreLimit}</small><span class="red">${this.teamScores[1]}</span>`;
    } else {
      const mine = this.scores.get(this.me)?.kills ?? 0;
      const top = Math.max(0, ...[...this.scores.values()].map((s) => s.kills));
      score = `<small>K</small><span>${mine}</span><small>TOP</small><span>${top}</span><small>/${this.init.scoreLimit}</small>`;
    }
    this.hud.setTop(`<div class="mode">${this.init.mode.toUpperCase()}</div><div class="score">${score}</div><div class="time">${timer}</div>${this.net}`);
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

  private scoreRows(): ScoreRow[] {
    return [...this.players.values()].map((p) => ({
      name: p.name,
      kills: this.scores.get(p.id)?.kills ?? 0,
      deaths: this.scores.get(p.id)?.deaths ?? 0,
      team: p.team,
      me: p.id === this.me,
      chassis: chassis(p.loadout.chassis).name,
    }));
  }

  private refreshBoard() {
    this.hud.board(this.boardOpen, this.scoreRows(), this.init.mode === "tdm");
  }

  // ------------------------------------------------------------------- menus

  private showMenu(deploy = false) {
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
    this.hud.overlay(
      h(
        "div",
        { class: "panel menu-panel" },
        h("div", { class: "label" }, "Menu"),
        h("button", { class: "btn primary big", onclick: () => this.input.lock() }, deploy ? "Deploy" : "Resume"),
        h("label", { class: "field" }, h("span", { class: "label" }, "Sensitivity"), sens),
        h("label", { class: "field" }, h("span", { class: "label" }, "Swap fire buttons"), swap),
        h(
          "div",
          { class: "keys" },
          ...[
            ["WASD", "Move"],
            ["Mouse", "Aim"],
            ["LMB / RMB", settings.swapFire ? "Fire all / toggled" : "Fire toggled / all"],
            ["1–5", "Toggle group"],
            ["R", "Reload"],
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
              const practice = session.practice;
              session.leave();
              void this.toTitle(practice);
            },
          },
          session.client?.isHost && !session.practice ? "Close room" : "Leave match",
        ),
      ),
    );
  }

  private hideMenu() {
    if (!this.ended) this.hud.overlay(null);
  }

  private async toLobby() {
    const { LobbyScene } = await import("./LobbyScene");
    await this.app.go(new LobbyScene(this.app));
  }

  private async toTitle(practice: boolean) {
    session.leave();
    if (practice) {
      const { TitleScene } = await import("./TitleScene");
      await this.app.go(new TitleScene(this.app));
    } else {
      const { LobbyScene } = await import("./LobbyScene");
      await this.app.go(new LobbyScene(this.app));
    }
  }

  resize(w: number, hgt: number) {
    this.camera.aspect = w / hgt;
    this.camera.updateProjectionMatrix();
  }

  exit() {
    this.client.onGame = null;
    this.client.onStart = null;
    this.client.onRoom = null;
    this.unsubs.forEach((u) => u());
    this.input.dispose();
    this.hud.dispose();
    this.fx.dispose();
    this.mapRender.dispose();
    this.myModel?.dispose();
    for (const r of this.remotes.values()) r.model.dispose();
    for (const d of this.debris) (d.mesh.material as THREE.Material).dispose();
    this.debrisGeo.dispose();
    this.debrisMat.dispose();
    this.phys.world.free();
  }
}

function tupleToPose(m: Snapshot["m"][number]): Pose {
  return { x: m[1], y: m[2], z: m[3], legYaw: m[4], torsoYaw: m[5], pitch: m[6] };
}

function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

function partName(c: string) {
  return ({ legs: "LEGS", torso: "TORSO" } as Record<string, string>)[c] ?? c;
}

