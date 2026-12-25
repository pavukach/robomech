import { GAME } from "../content/data";
import { prof } from "../core/profiler";
import { getMap, type MapDef } from "../content/world";
import { DESTRUCTION } from "../content/data";
import { chassis, HP_PARTS, mountActive, PITCH_MAX, PITCH_MIN, type ChassisDef, type Component, type HpPart, type V3 } from "../content/mechs";
import { falloff, weaponOrNull, type WeaponDef } from "../content/weapons";
import type { Loadout } from "../content/loadout";
import { F_JUMP, F_REPAIR, type Fx, type GameMode, type HitMark, type HostMsg, type InputCmd, type MatchInit, type PlayerInfo, type ScoreEntry, type SnapMech, type Snapshot } from "../net/protocol";
import { createKCC, createMechCollider, createWorld, destroyPieces, hitPiece, mechCapsule, mechMass, npcMass, Q_MOVE, Q_STATIC, RAPIER, stepWorld, type PhysWorld } from "./physics";
import { abilityBurst, needsRepair, repairing, stepMove, type MoveState, type Mover } from "./movement";
import { DT, hitBoxes, lerpPose, normalize, pointBoxDist, rayBox, type Cover, type HitBox, type Pose } from "./kinematics";
import { WeaponState, WState } from "./weaponState";
import { barrier, mods } from "./passives";
import { stepWeapons, type Shot } from "./shots";
import { Bot } from "./Bot";
import { Raid, type Npc } from "./Raid";
import { RAID } from "../content/npcs";
import { sanitizeLoadout } from "../content/loadout";
import { flightLimit, lockRay, newLock, newMissile, NO_LOCK, steer, type LockState, type Missile } from "./lock";

/** max lag compensation in ticks (600 ms): client interp delay (≤ 20 ticks) + upstream latency */
const REWIND_MAX = GAME.rewindMaxTicks;
const HISTORY = REWIND_MAX + 4;
const RESPAWN_TIME = GAME.respawnTime;
const MAX_INPUT_CREDIT = 12;
const BLEED = DESTRUCTION.bleed;

/** what a hit landed on: a hit zone, and the mount when it was a weapon's own box */
type Zone = { comp: Component; mount?: number };
const TORSO: Zone = { comp: "torso" };

interface SimMech {
  info: PlayerInfo;
  chassis: ChassisDef;
  loadout: Loadout;
  mover: Mover;
  st: MoveState;
  pitch: number;
  hp: Record<HpPart, number>;
  alive: boolean;
  respawn: number;
  weapons: (WeaponState | null)[];
  queue: InputCmd[];
  lastSeq: number;
  credit: number;
  history: { tick: number; pose: Pose }[];
  kills: number;
  deaths: number;
  /** total damage dealt this match: see HostSim.damage */
  damageDealt: number;
  hm: HitMark[];
  /** raid mode points: NPC and pilot kills, scrap */
  score: number;
  bot: Bot | null;
  /** LKR mark: the attacker whose damage to this mech is multiplied, for how long */
  mark: { by: number; t: number; mul: number } | null;
  /** seconds since it last took damage (the regeneration passive waits for GAME.regenDelay) */
  sinceHit: number;
  /** lock-on (sim/lock.ts), and the lock-speed tag its IC-L hits put on a target */
  lock: LockState;
  boost: { key: number; t: number; mul: number } | null;
}

interface Projectile {
  owner: number;
  mount: number;
  /** a lock-on missile: the target it steers to and its guidance state */
  target?: number;
  missile?: Missile;
  def: Shot["def"];
  pos: V3;
  vel: V3;
  travelled: number;
  /** shooter's view delay in ticks at fire time; targets are rewound by this much */
  lag: number;
}

export interface OutMsg {
  to: number | null; // null = broadcast
  msg: HostMsg;
}

export interface SimConfig {
  map: string;
  mode: GameMode;
  scoreLimit: number;
  timeLimit: number;
  /** the tutorial (docs/tutorial.md): a raid with no waves */
  tutorial?: boolean;
}

export class HostSim {
  tick = 0;
  map: MapDef;
  phys: PhysWorld;
  mechs = new Map<number, SimMech>();
  projectiles: Projectile[] = [];
  /** damage taken by shards that are still standing */
  wear = new Map<number, number>();
  destroyed = new Set<number>();
  /** structure id -> its pieces */
  private structures = new Map<number, number[]>();
  private supportedBy = new Map<number, Set<number>>();
  out: OutMsg[] = [];
  fx: { owner: number; fx: Fx }[] = [];
  timeLeft: number;
  ended = false;
  private boxes: HitBox[] = [];
  raid: Raid | null = null;
  private shots: Shot[] = [];

  constructor(public cfg: SimConfig) {
    this.map = getMap(cfg.map);
    this.phys = createWorld(this.map);
    for (const p of this.map.pieces) {
      if (p.ground) continue;
      if (p.footing !== undefined && p.footing >= 0) {
        const supported = this.supportedBy.get(p.footing) ?? new Set<number>();
        supported.add(p.s);
        this.supportedBy.set(p.footing, supported);
      }
      const list = this.structures.get(p.s);
      if (list) list.push(p.id);
      else this.structures.set(p.s, [p.id]);
    }
    this.timeLeft = cfg.timeLimit;
    if (cfg.mode === "raid") this.raid = new Raid(this);
  }

  // ------------------------------------------------------------------ players

  addPlayer(info: PlayerInfo): void {
    if (this.mechs.has(info.id)) return;
    const c = chassis(info.loadout.chassis);
    const world = this.phys.world;
    const collider = createMechCollider(world, c, 0, -100, 0);
    const m: SimMech = {
      info,
      chassis: c,
      loadout: info.loadout,
      mover: { kcc: createKCC(world, c), collider, chassis: c },
      // pilots start out of the arena, waiting to deploy (requestRespawn): they pick their preset first
      st: { x: 0, y: -200, z: 0, legYaw: 0, torsoYaw: 0, vy: 0, grounded: false, jumpCd: 0, slow: 0, rep: 0, mode: 0, abHeld: false, rx: 0, rz: 0 },
      pitch: 0,
      hp: { ...c.hp },
      alive: false,
      respawn: 0,
      weapons: [],
      queue: [],
      lastSeq: -1,
      credit: MAX_INPUT_CREDIT,
      history: [],
      kills: 0,
      deaths: 0,
      damageDealt: 0,
      hm: [],
      bot: info.bot ? new Bot(info.id) : null,
      mark: null,
      score: 0,
      sinceHit: 0,
      lock: newLock(),
      boost: null,
    };
    this.mechs.set(info.id, m);
    collider.setEnabled(false);
    if (m.bot) this.spawn(m);
  }

  removePlayer(id: number): void {
    const m = this.mechs.get(id);
    if (!m) return;
    this.phys.world.removeCharacterController(m.mover.kcc);
    this.phys.world.removeCollider(m.mover.collider, false);
    this.mechs.delete(id);
    this.projectiles = this.projectiles.filter((p) => p.owner !== id);
  }

  queueInputs(id: number, cmds: InputCmd[]): void {
    const m = this.mechs.get(id);
    if (!m) return;
    for (const c of cmds) {
      if (c.s > m.lastSeq && !m.queue.some((q) => q.s === c.s)) m.queue.push(c);
    }
    if (m.queue.length > 30) m.queue.splice(0, m.queue.length - 30);
  }

  private spawn(m: SimMech): void {
    const team = this.cfg.mode === "tdm" ? m.info.team : null;
    const candidates = this.map.spawns.filter((s) => team === null || s.team === team);
    // pick the spawn furthest from living enemies
    let best = candidates[0];
    let bestD = -1;
    for (const s of candidates) {
      let d = Infinity;
      for (const o of this.mechs.values()) {
        if (o === m || !o.alive || o.st.y < -150) continue;
        if (team !== null && o.info.team === team) continue;
        d = Math.min(d, Math.hypot(o.st.x - s.x, o.st.z - s.z));
      }
      d += Math.random() * 40;
      if (d > bestD) {
        bestD = d;
        best = s;
      }
    }
    const c = m.chassis;
    let yaw = Math.atan2(-best.x, -best.z);
    // the tutorial's pilot always deploys on the same spot (docs/tutorial.md)
    if (this.cfg.tutorial && !m.bot) {
      const [x, z, deg] = GAME.tutorial.start;
      best = { ...best, x, z };
      yaw = (deg * Math.PI) / 180;
    }
    m.st = { x: best.x, y: this.groundY(best.x, best.z) + 3, z: best.z, legYaw: yaw, torsoYaw: yaw, vy: 0, grounded: false, jumpCd: 0, slow: 0, rep: 0, mode: 0, abHeld: false, rx: 0, rz: 0 };
    m.pitch = 0;
    m.mark = null;
    m.lock = newLock();
    m.boost = null;
    m.hp = { ...c.hp };
    m.alive = true;
    m.respawn = 0;
    m.weapons = c.mounts.map((_, i) => {
      const w = weaponOrNull(m.loadout.weapons[i]);
      return w ? new WeaponState(w) : null;
    });
    m.mover.collider.setEnabled(true);
    m.mover.collider.setTranslation({ x: m.st.x, y: m.st.y + 12, z: m.st.z });
    m.history.length = 0;
  }

  /** tutorial: take a share of a pilot's torso and legs HP, never all of it */
  hurt(id: number, share: number): void {
    const m = this.mechs.get(id);
    if (!m || !m.alive) return;
    for (const k of HP_PARTS) m.hp[k] = Math.max(1, Math.round(m.hp[k] - m.chassis.hp[k] * share));
  }

  /** tutorial: put an AI pilot at (x, z), still, with a share of its HP and every second weapon offline */
  placeBot(id: number, x: number, z: number, share: number): void {
    const m = this.mechs.get(id);
    if (!m || !m.bot) return;
    m.bot.still = true;
    const y = this.groundY(x, z) + 3;
    m.st.x = x;
    m.st.y = y;
    m.st.z = z;
    m.st.vy = 0;
    m.mover.collider.setTranslation({ x, y: y + 12, z });
    for (const k of HP_PARTS) m.hp[k] = Math.max(1, Math.round(m.chassis.hp[k] * share));
    m.weapons.forEach((w, i) => {
      if (w && i % 2 === 1) w.hp = 0;
    });
  }

  /** ground surface height at a point: the real one, since the ground is ordinary pieces, not a formula. `from`: look
   *  down from this height (under a bridge or overhang: the ground below it, not the top) */
  groundY(x: number, z: number, from = 300): number {
    const hit = this.phys.world.castRay(new RAPIER.Ray({ x, y: from, z }, { x: 0, y: -1, z: 0 }), from + 400, true, undefined, Q_STATIC);
    return hit ? from - hit.timeOfImpact : 0;
  }

  private pose(m: SimMech): Pose {
    return { x: m.st.x, y: m.st.y, z: m.st.z, legYaw: m.st.legYaw, torsoYaw: m.st.torsoYaw, pitch: m.pitch, mode: m.st.mode };
  }

  private poseAt(m: SimMech, tick: number): Pose {
    const h = m.history;
    if (h.length === 0) return this.pose(m);
    const t = Math.max(this.tick - REWIND_MAX, Math.min(this.tick, tick));
    for (let i = h.length - 1; i > 0; i--) {
      const b = h[i];
      const a = h[i - 1];
      if (a.tick <= t && t <= b.tick) {
        const f = b.tick === a.tick ? 0 : (t - a.tick) / (b.tick - a.tick);
        return lerpPose(a.pose, b.pose, f);
      }
    }
    return t < h[0].tick ? h[0].pose : h[h.length - 1].pose;
  }

  // ------------------------------------------------------------- host handoff

  /**
   * Carry on a match from the last snapshot this peer had, after the host left (docs/netcode.md#host-handoff). The
   * players are added first. Lost: shells in flight, wear on standing pieces, other pilots' ammo and weapon timers
   * (each pilot's own come back with `resumePilot`). `elapsed`: ticks since that snapshot, so the clock goes on.
   */
  restore(s: Snapshot, scores: ScoreEntry[], destroyed: number[], elapsed: number): void {
    this.tick = s.k + Math.max(0, Math.round(elapsed));
    this.timeLeft = s.time;
    const ids = destroyed.filter((id) => !this.destroyed.has(id));
    for (const id of ids) this.destroyed.add(id);
    if (ids.length) destroyPieces(this.phys, ids);
    const byId = new Map(scores.map((e) => [e.id, e]));
    for (const [id, x, y, z, ly, ty, pitch, flags, hpT, hpL, off, respawn, score] of s.m) {
      const m = this.mechs.get(id);
      if (!m) continue;
      const c = m.chassis;
      const alive = !!(flags & 1);
      m.st = { x, y, z, legYaw: ly, torsoYaw: ty, vy: 0, grounded: false, jumpCd: 0, slow: 0, rep: 0, mode: (flags >> 1) & 1, abHeld: false, rx: 0, rz: 0 };
      m.pitch = pitch;
      m.alive = alive;
      m.respawn = respawn;
      m.hp = { torso: hpT, legs: hpL };
      m.mark = null;
      m.lock = newLock();
      m.boost = null;
      m.weapons = c.mounts.map((_, i) => {
        const w = weaponOrNull(m.loadout.weapons[i]);
        if (!w) return null;
        const ws = new WeaponState(w);
        if (off & (1 << i)) ws.hp = 0;
        return ws;
      });
      m.score = score;
      const e = byId.get(id);
      if (e) {
        m.kills = e.kills;
        m.deaths = e.deaths;
        m.damageDealt = e.damage;
      }
      m.history.length = 0;
      m.mover.collider.setEnabled(alive);
      m.mover.collider.setTranslation({ x, y: y + mechCapsule(c).centerY, z });
    }
    this.raid?.restore(s.npc, s.pk);
  }

  /** a pilot back after a handoff: its own exact state (its `me`) and the last input the old host had applied */
  resumePilot(id: number, seq: number, me: Snapshot["me"] | undefined): void {
    const m = this.mechs.get(id);
    if (!m) return;
    if (Number.isFinite(seq)) m.lastSeq = seq;
    m.queue = [];
    if (!me || !m.alive || ![me.x, me.y, me.z, me.ly, me.ty, me.vy].every(Number.isFinite)) return;
    m.st = { ...m.st, x: me.x, y: me.y, z: me.z, legYaw: me.ly, torsoYaw: me.ty, vy: me.vy, grounded: !!(me.g & 1), abHeld: !!(me.g & 2), mode: (me.g >> 2) & 1, jumpCd: me.jc, slow: me.sl, rep: me.rp ?? 0, rx: me.rx, rz: me.rz };
    if (Array.isArray(me.w)) m.weapons.forEach((w, i) => w && Array.isArray(me.w[i]) && me.w[i].length && w.load(me.w[i]));
    if (Number.isFinite(me.lk) && Number.isFinite(me.lp)) m.lock = { key: me.lk, t: me.lp, dist: Number(me.ld) || 0 };
    m.mover.collider.setTranslation({ x: me.x, y: me.y + mechCapsule(m.chassis).centerY, z: me.z });
  }

  // --------------------------------------------------------------------- step

  step(): void {
    if (this.ended) return;
    this.tick++;
    if (!this.cfg.tutorial) this.timeLeft -= DT; // the tutorial has no time limit

    prof.begin("mechs");
    for (const m of this.mechs.values()) {
      if (m.mark && (m.mark.t -= DT) <= 0) m.mark = null;
      if (m.boost && (m.boost.t -= DT) <= 0) m.boost = null;
      this.regen(m);
      if (m.bot) prof.time("bots", () => this.queueInputs(m.info.id, [m.bot!.think(this, m.info.id, m.lastSeq + 1)]));
      m.credit = Math.min(MAX_INPUT_CREDIT, m.credit + 1);
      if (m.queue.length) {
        m.queue.sort((a, b) => a.s - b.s);
        let n = 0;
        for (const cmd of m.queue) {
          if (cmd.s <= m.lastSeq) continue;
          if (m.credit < 1) break;
          m.credit--;
          prof.time("commands", () => this.processCmd(m, cmd));
          n++;
        }
        m.queue = m.queue.filter((c) => c.s > m.lastSeq);
        void n;
      }
    }

    prof.end();
    prof.time("raid", () => this.raid?.step());
    prof.time("projectiles", () => this.stepProjectiles());

    for (const m of this.mechs.values()) {
      if (!m.alive) {
        // bots redeploy on their own; pilots press Deploy once the timer is out (requestRespawn)
        m.respawn = Math.max(0, m.respawn - DT);
        if (m.respawn <= 0 && m.bot) this.spawn(m);
      }
    }

    prof.time("physics", () => stepWorld(this.phys.world));

    for (const m of this.mechs.values()) {
      m.history.push({ tick: this.tick, pose: this.pose(m) });
      if (m.history.length > HISTORY) m.history.shift();
    }

    if (this.timeLeft <= 0) this.endMatch();
  }

  private processCmd(m: SimMech, cmd: InputCmd): void {
    m.lastSeq = cmd.s;
    if (!m.alive) return;
    const legsBroken = m.hp.legs <= 0;
    stepMove(m.mover, m.st, { mx: cmd.mx, mz: cmd.mz, y: cmd.y, jump: (cmd.f & F_JUMP) !== 0, repair: (cmd.f & F_REPAIR) !== 0, damaged: needsRepair(m.chassis, m.hp, m.weapons) }, legsBroken, DT, mods(m.chassis, m.weapons, m.st.mode));
    // self-repair: past the charge, everything gains a share of its max per tick, so zero to full takes the repair time and a
    // lightly damaged mech is done sooner (the next input sees nothing damaged and ends it)
    if (repairing(m.st)) this.repair(m, DT / GAME.repair.time);
    this.pushFrom(m.mover.kcc, m.mover.collider, mechMass(m.chassis));
    m.pitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, Number(cmd.p) || 0));
    this.stepLock(m, cmd);
    this.shots.length = 0;
    // firing a weapon cancels a self-repair, like a hit does
    if (stepWeapons(m.chassis, m.loadout, m.weapons, this.pose(m), cmd, m.info.id, DT, this.shots, m.st.mode, m.st.rep > 0, m.lock)) m.st.rep = 0;
    for (const s of this.shots) {
      if (s.def.kind === "hitscan") {
        const end = this.hitscan(m, s, cmd.rt);
        this.fx.push({ owner: m.info.id, fx: ["h", m.info.id, s.mount, r2(end[0]), r2(end[1]), r2(end[2])] });
      } else {
        const sp = s.def.projectileSpeed ?? 100;
        const missile = s.def.lock && s.target !== undefined ? newMissile(s.origin, s.dist ?? 0, s.def.lock) : undefined;
        if (missile) missile.climbTo = Math.round(missile.climbTo * 10) / 10; // as the clients get it
        this.projectiles.push({
          owner: m.info.id,
          mount: s.mount,
          target: missile ? s.target : undefined,
          missile,
          def: s.def,
          pos: [...s.origin],
          vel: [s.dir[0] * sp, s.dir[1] * sp, s.dir[2] * sp],
          travelled: 0,
          lag: Math.max(0, Math.min(REWIND_MAX, this.tick - (Number(cmd.rt) || this.tick))),
        });
        const fx = ["p", m.info.id, s.mount, cmd.s, s.pellet, r2(s.origin[0]), r2(s.origin[1]), r2(s.origin[2]), r3(s.dir[0]), r3(s.dir[1]), r3(s.dir[2])];
        if (missile) fx.push(s.target!, Math.round(missile.climbTo * 10) / 10);
        this.fx.push({ owner: m.info.id, fx: fx as Fx });
      }
    }
  }

  /** world point a lock aims for on a target (pilot id, or -1 - NPC id), its size, and whether it can be locked */
  private lockTarget(key: number): { at: V3; r: number } | null {
    if (key >= 0) {
      const o = this.mechs.get(key);
      if (!o || !o.alive) return null;
      return { at: [o.st.x, o.st.y + o.chassis.dims.torsoY, o.st.z], r: o.chassis.dims.radius };
    }
    const n = this.raid?.npcs.get(-1 - key);
    if (!n || n.dropping) return null;
    return { at: [n.x, n.y + n.type.half[1], n.z], r: Math.max(n.type.half[0], n.type.half[2]) };
  }

  /** the pilot's lock-on (docs/weapons.md#lock-on): the enemy nearest the aim point, within the cone (walls don't block it), builds the lock; losing it drains it */
  private stepLock(m: SimMech, cmd: InputCmd): void {
    const L = m.lock;
    let reach = 0;
    const need = GAME.lock.time;
    m.weapons.forEach((w, i) => {
      if (w?.def.lock && w.hp > 0 && mountActive(m.chassis, i, m.st.mode)) reach = Math.max(reach, w.def.range);
    });
    if (reach <= 0) {
      L.key = NO_LOCK;
      L.t = 0;
      return;
    }
    const eye: V3 = [m.st.x, m.st.y + m.chassis.dims.torsoY, m.st.z];
    const cam = lockRay(m.chassis, [m.st.x, m.st.y, m.st.z], cmd.y, Math.max(PITCH_MIN, Math.min(PITCH_MAX, Number(cmd.p) || 0)));
    const cone = Math.cos((GAME.lock.coneDeg * Math.PI) / 180);
    let best = NO_LOCK;
    let bestCos = -2;
    const consider = (key: number): void => {
      const t = this.lockTarget(key);
      if (!t) return;
      const d = Math.hypot(t.at[0] - eye[0], t.at[1] - eye[1], t.at[2] - eye[2]);
      if (d > reach || d < 1) return;
      // how well the target sits under the crosshair, seen from the camera (not from the torso)
      const vx = t.at[0] - cam.origin[0];
      const vy = t.at[1] - cam.origin[1];
      const vz = t.at[2] - cam.origin[2];
      const dc = Math.hypot(vx, vy, vz) || 1;
      const c = (cam.dir[0] * vx + cam.dir[1] * vy + cam.dir[2] * vz) / dc;
      // the cone widens by the target's own size, so a big mech up close is not lost to a tiny cone
      if (c < Math.min(cone, Math.cos(Math.atan(t.r / dc) + (GAME.lock.coneDeg * Math.PI) / 180)) || c <= bestCos) return;
      best = key;
      bestCos = c;
    };
    for (const o of this.mechs.values()) {
      if (o === m || !o.alive) continue;
      if (this.cfg.mode === "tdm" && o.info.team === m.info.team) continue;
      consider(o.info.id);
    }
    if (this.raid) for (const n of this.raid.npcs.keys()) consider(-1 - n);
    if (best !== NO_LOCK && best === L.key) {
      const boosted = m.boost && m.boost.key === best ? m.boost.mul : 1;
      L.t = Math.min(need + 0.5, L.t + DT * boosted);
    } else {
      // another target (or none): what was built drains first, then the new target starts from nothing
      L.t = Math.max(0, L.t - DT * GAME.lock.loss);
      if (L.t <= 0) {
        L.key = best;
        L.t = 0;
      }
    }
    const t = L.key === NO_LOCK ? null : this.lockTarget(L.key);
    if (!t) {
      L.key = NO_LOCK;
      L.t = 0;
      L.dist = 0;
    } else L.dist = Math.hypot(t.at[0] - eye[0], t.at[1] - eye[1], t.at[2] - eye[2]);
  }

  /** returns end point */
  private hitscan(shooter: SimMech, s: Shot, rt: number): V3 {
    const range = s.def.range;
    const ray = new RAPIER.Ray({ x: s.origin[0], y: s.origin[1], z: s.origin[2] }, { x: s.dir[0], y: s.dir[1], z: s.dir[2] });
    const hit = this.phys.world.castRay(ray, range, true, undefined, Q_STATIC);
    let best = hit ? hit.timeOfImpact : range;
    let target: SimMech | null = null;
    let zone: Zone = TORSO;
    for (const o of this.mechs.values()) {
      if (o === shooter || !o.alive) continue;
      const pose = this.poseAt(o, Number(rt) || this.tick);
      for (const b of hitBoxes(o.chassis, pose, this.boxes, this.cover(o), this.gear(o))) {
        const t = rayBox(s.origin, s.dir, b, best);
        if (t >= 0 && t < best) {
          best = t;
          target = o;
          zone = b;
        }
      }
    }
    let npcTarget: Npc | null = null;
    const nh = this.raid?.ray(s.origin, s.dir, best, Math.max(this.tick - REWIND_MAX, Math.min(this.tick, Number(rt) || this.tick)));
    if (nh) {
      best = nh.t;
      target = null;
      npcTarget = nh.npc;
    }
    const dmg = s.def.damage * falloff(s.def, best);
    if (npcTarget) this.damageNpc(npcTarget, dmg, shooter, add(s.origin, s.dir, best), s.def);
    else if (target) {
      this.damage(target, zone, dmg, shooter, s.def.id, add(s.origin, s.dir, best));
      this.effects(target, shooter, s.def);
    }
    else if (hit) {
      const p = add(s.origin, s.dir, best);
      const id = hitPiece(this.phys, hit.collider.handle);
      if (id !== undefined) this.damagePiece(id, dmg * (s.def.structureMul ?? 1), p);
    }
    this.flushDestroyed();
    return add(s.origin, s.dir, best);
  }

  private stepProjectiles(): void {
    const keep: Projectile[] = [];
    for (const p of this.projectiles) {
      p.vel[1] -= (p.def.gravity ?? 0) * DT;
      if (p.missile && p.target !== undefined && p.def.lock) {
        // a missile whose target is gone flies on straight
        const t = this.lockTarget(p.target);
        if (t) steer(p.missile, p.pos, p.vel, t.at, p.def.lock, DT);
      }
      const seg: V3 = [p.vel[0] * DT, p.vel[1] * DT, p.vel[2] * DT];
      const len = Math.hypot(seg[0], seg[1], seg[2]);
      const dir = normalize(seg);
      const ray = new RAPIER.Ray({ x: p.pos[0], y: p.pos[1], z: p.pos[2] }, { x: dir[0], y: dir[1], z: dir[2] });
      const hit = this.phys.world.castRay(ray, len, true, undefined, Q_STATIC);
      let best = hit ? hit.timeOfImpact : Infinity;
      let target: SimMech | null = null;
      let zone: Zone = TORSO;
      for (const o of this.mechs.values()) {
        if (o.info.id === p.owner || !o.alive) continue;
        for (const b of hitBoxes(o.chassis, this.poseAt(o, this.tick - p.lag), this.boxes, this.cover(o), this.gear(o))) {
          const t = rayBox(p.pos, dir, b, Math.min(best, len));
          if (t >= 0 && t < best) {
            best = t;
            target = o;
            zone = b;
          }
        }
      }
      let npcTarget: Npc | null = null;
      const nh = p.owner >= 0 ? this.raid?.ray(p.pos, dir, Math.min(best, len), this.tick - p.lag) : null; // NPC shells fly through NPCs
      if (nh) {
        best = nh.t;
        target = null;
        npcTarget = nh.npc;
      }
      if (best <= len) {
        const at = add(p.pos, dir, best);
        const owner = this.mechs.get(p.owner) ?? null;
        const mul = falloff(p.def, p.travelled + best);
        if (npcTarget) this.damageNpc(npcTarget, p.def.damage * mul, owner, at, p.def);
        else if (target) {
          this.damage(target, zone, p.def.damage * mul, owner, p.def.id, at);
          this.effects(target, owner, p.def);
        }
        else if (hit) {
          const id = hitPiece(this.phys, hit.collider.handle);
          if (id !== undefined) this.damagePiece(id, p.def.damage * mul * (p.def.structureMul ?? 1), at);
        }
        if (p.def.splash) this.splash(at, p, owner, target, mul, npcTarget);
        this.flushDestroyed();
        continue;
      }
      p.pos = add(p.pos, seg, 1);
      p.travelled += len;
      if (p.travelled < (p.missile ? flightLimit(p.def) : p.def.range)) keep.push(p);
    }
    this.projectiles = keep;
  }

  private splash(at: V3, p: Projectile, owner: SimMech | null, direct: SimMech | null, mul: number, directNpc: Npc | null = null): void {
    const r = p.def.splash!;
    if (this.raid && p.owner >= 0) for (const { npc, d } of this.raid.near(at, r, this.tick - p.lag)) if (npc !== directNpc) this.damageNpc(npc, p.def.damage * mul * 0.6 * (1 - d / r), owner, undefined, p.def);
    for (const o of this.mechs.values()) {
      if (o === direct || !o.alive) continue;
      let bestD = Infinity;
      let zone: Zone = TORSO;
      for (const b of hitBoxes(o.chassis, this.poseAt(o, this.tick - p.lag), this.boxes, this.cover(o), this.gear(o))) {
        const d = pointBoxDist(at, b);
        if (d < bestD) {
          bestD = d;
          zone = b;
        }
      }
      if (bestD < r) this.damage(o, zone, p.def.damage * mul * 0.6 * (1 - bestD / r), owner, p.def.id);
    }
    const dmg = p.def.damage * mul * (p.def.structureMul ?? 1) * 0.7;
    const hits: [number, number][] = [];
    this.phys.world.intersectionsWithShape({ x: at[0], y: at[1], z: at[2] }, { x: 0, y: 0, z: 0, w: 1 }, new RAPIER.Ball(r), (col) => {
      const id = this.phys.pieceByHandle.get(col.handle);
      if (id === undefined) return true;
      const point = col.projectPoint({ x: at[0], y: at[1], z: at[2] }, false)?.point;
      if (point) hits.push([id, Math.hypot(point.x - at[0], point.y - at[1], point.z - at[2])]);
      return true;
    }, undefined, Q_STATIC);
    for (const [id, d] of hits) this.damagePiece(id, dmg * (1 - Math.max(0, d) / r), at);
  }

  // -------------------------------------------------------------------- pushing

  /**
   * After a mover (mech or NPC) moved with its controller: whatever it ran into that moves too (another mech, an NPC
   * hull) is shoved along the part of the move that was blocked, by the mover's share of the two masses. A big mech
   * barely notices a crawler and shoves it aside; a light one leans on a siege tank in vain. Low hulls are stepped onto
   * by the controller instead (no collision left over). Host only: the pushed mech's client gets it in its snapshot.
   */
  pushFrom(kcc: RAPIER.KinematicCharacterController, self: RAPIER.Collider, mass: number): void {
    const n = kcc.numComputedCollisions();
    if (!n) return;
    const hits: [RAPIER.Collider, number, number][] = [];
    for (let i = 0; i < n; i++) {
      const c = kcc.computedCollision(i);
      // the map's own pieces (the usual obstacle, every tick of a slide along the ground) are neither mech nor NPC
      if (!c?.collider || c.collider === self || this.phys.pieceByHandle.has(c.collider.handle)) continue;
      const r = c.translationDeltaRemaining;
      if (r.x * r.x + r.z * r.z > 1e-8) hits.push([c.collider, r.x, r.z]);
    }
    // collected first: shoving the other one may use the same controller
    const a = self.translation();
    for (const [col, rx, rz] of hits) {
      const b = col.translation();
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const dl = Math.hypot(dx, dz) || 1;
      const into = (rx * dx + rz * dz) / dl; // the blocked part of the move, towards the other one
      if (into <= 0) continue;
      const o = [...this.mechs.values()].find((m) => m.alive && m.mover.collider === col);
      const npc = o ? undefined : this.raid?.byCollider(col);
      const other = o ? mechMass(o.chassis) : npc ? npcMass(npc.type.half) : 0;
      if (!other) continue;
      const k = (into * mass) / (mass + other) / dl;
      if (o) this.shoveMech(o, dx * k, dz * k);
      else if (npc) this.raid!.shove(npc, dx * k, dz * k);
    }
  }

  /** move a mech sideways with its own controller (it still can't go through walls) */
  private shoveMech(m: SimMech, dx: number, dz: number): void {
    const cap = mechCapsule(m.chassis);
    m.mover.collider.setTranslation({ x: m.st.x, y: m.st.y + cap.centerY, z: m.st.z });
    m.mover.kcc.computeColliderMovement(m.mover.collider, { x: dx, y: 0, z: dz }, undefined, Q_MOVE);
    const mv = m.mover.kcc.computedMovement();
    m.st.x += mv.x;
    m.st.z += mv.z;
    m.mover.collider.setTranslation({ x: m.st.x, y: m.st.y + cap.centerY, z: m.st.z });
  }

  /** a suicide NPC goes off: splash that hurts pilots and structures (not other NPCs) */
  blast(at: V3, def: WeaponDef): void {
    this.splash(at, { owner: -1, mount: 0, def, pos: at, vel: [0, 0, 0], travelled: 0, lag: 0 }, null, null, 1);
    this.flushDestroyed();
  }

  // ------------------------------------------------------------------- damage

  /** a pilot's hit on an NPC: the damage bonus passive applies, the kill pays out (Raid.kill) */
  /** `at`: where the hit landed, for the shooter's damage number (splash: the NPC's centre) */
  private damageNpc(n: Npc, amount: number, attacker: SimMech | null, at?: V3, def?: WeaponDef): void {
    if (!this.raid?.npcs.has(n.id) || amount <= 0) return;
    if (attacker) amount *= Raid.bonus(attacker);
    if (attacker && def?.lockBoost) attacker.boost = { key: -1 - n.id, t: def.lockBoost.time, mul: def.lockBoost.mul };
    const applied = Math.min(amount, n.hp);
    n.hp -= amount;
    if (attacker) {
      attacker.damageDealt += applied;
      this.leech(attacker, def, applied);
      if (!attacker.bot) attacker.hm.push(mark(applied, n.hp <= 0, at ?? [n.x, n.y + n.type.half[1], n.z], -1 - n.id));
    }
    if (n.hp <= 0) this.raid.kill(n, attacker?.info.id ?? -1);
  }

  /** the first deploy, or after the timer: spawn (again), as another preset if asked (the hardpoints, and so the hit boxes, may differ) */
  requestRespawn(id: number, raw: unknown): boolean {
    const m = this.mechs.get(id);
    if (!m || m.alive || m.respawn > 0 || this.ended) return false;
    const lo = sanitizeLoadout(raw);
    const c = chassis(lo.chassis);
    if (c.id !== m.chassis.id) {
      this.phys.world.removeCharacterController(m.mover.kcc);
      this.phys.world.removeCollider(m.mover.collider, false);
      m.chassis = c;
      m.mover = { kcc: createKCC(this.phys.world, c), collider: createMechCollider(this.phys.world, c, 0, -100, 0), chassis: c };
    }
    m.loadout = lo;
    m.info.loadout = lo;
    this.spawn(m);
    return true;
  }

  /** hit boxes of the shield plates beside this mech's arms (only while the shield still has durability) */
  private cover(o: SimMech): { larm?: Cover; rarm?: Cover } {
    const out: { larm?: Cover; rarm?: Cover } = {};
    o.weapons.forEach((w, i) => {
      const cv = w?.def.cover;
      const comp = o.chassis.mounts[i].comp;
      if (cv && w.hp > 0 && (comp === "larm" || comp === "rarm")) out[comp] = cv;
    });
    return out;
  }

  private gearBuf: (WeaponDef | null)[] = [];

  /** weapons that have a hit box of their own: online ones (an offline weapon's box is gone, like its model) */
  private gear(o: SimMech): (WeaponDef | null)[] {
    const g = this.gearBuf;
    g.length = o.weapons.length;
    o.weapons.forEach((w, i) => (g[i] = w && w.hp > 0 ? w.def : null));
    return g;
  }

  /** IC-S slows, LKR marks: applied on a hit, never on a teammate */
  private effects(t: SimMech, attacker: SimMech | null, def: WeaponDef): void {
    if (!attacker || !t.alive) return;
    if (this.cfg.mode === "tdm" && attacker.info.team === t.info.team) return;
    if (def.slow) t.st.slow = Math.max(t.st.slow, def.slow);
    if (def.lockBoost) attacker.boost = { key: t.info.id, t: def.lockBoost.time, mul: def.lockBoost.mul };
    if (def.mark) t.mark = { by: attacker.info.id, t: def.mark.time, mul: def.mark.mul };
  }

  /** `at`: where the hit landed, for the shooter's damage number (splash: the target's torso) */
  private damage(t: SimMech, zone: Zone, amount: number, attacker: SimMech | null, weaponId: string, at?: V3): void {
    if (!t.alive || amount <= 0) return;
    if (attacker === t) return;
    if (attacker && this.cfg.mode === "tdm" && attacker.info.team === t.info.team) return;
    // any hit stops a self-repair (charging or under way) and the regeneration passive for a while
    t.st.rep = 0;
    t.sinceHit = 0;
    const def = weaponOrNull(weaponId);
    // which part takes the hit: a weapon (an arm has no HP: its weapon is its health; a weapon's own box wears that
    // weapon), the legs, or the torso (also where a hit on an offline weapon or destroyed legs ends up)
    let weaponHit: WeaponState | null = null;
    let part: HpPart = "torso";
    const comp = zone.comp;
    if (zone.mount !== undefined || comp === "larm" || comp === "rarm") {
      const i = zone.mount ?? t.chassis.mounts.findIndex((m) => m.comp === comp);
      const w = i >= 0 ? t.weapons[i] : null;
      if (w && w.hp > 0) weaponHit = w;
    } else if (comp === "legs" && t.hp.legs > 0) part = "legs";
    // modifiers: the attacker's damage bonus, the LKR mark on the target, the target's armour
    // (all of it on weapons and legs, a share of it on the torso)
    if (attacker) {
      amount *= 1 + mods(attacker.chassis, attacker.weapons, attacker.st.mode).damage;
      if (t.mark && t.mark.by === attacker.info.id) amount *= t.mark.mul;
    }
    const armour = mods(t.chassis, t.weapons, t.st.mode).armour;
    amount *= 1 - (!weaponHit && part === "torso" ? armour * GAME.armourTorso : armour);
    // credited damage is what was actually removed (clamped), not the raw hit: no overkill inflation
    const credit = (applied: number, killed: boolean) => {
      if (attacker) attacker.damageDealt += applied;
      if (attacker) this.leech(attacker, def, applied);
      if (attacker && !attacker.bot) attacker.hm.push(mark(applied, killed, at ?? [t.st.x, t.st.y + t.chassis.dims.torsoY, t.st.z], t.info.id));
    };
    // a barrier (SH-HD) soaks the hit first: its ammo is its hit points, and running dry overheats it
    const bar = barrier(t.chassis, t.weapons, t.st.mode);
    if (bar) {
      const take = Math.min(bar.ammo, amount);
      bar.ammo -= take;
      bar.sinceFire = 0;
      amount -= take;
      credit(take, false);
      if (bar.ammo < 1) {
        bar.ammo = 0;
        bar.state = WState.Overheated;
        bar.timer = bar.def.reloadTime;
      }
      if (amount <= 0) return;
    }
    // the whole hit goes to the component that was hit
    if (weaponHit) {
      const applied = Math.min(amount, weaponHit.hp);
      weaponHit.hp = Math.max(0, weaponHit.hp - amount);
      credit(applied, false);
      return;
    }
    const applied = Math.min(amount, t.hp[part]);
    t.hp[part] = Math.max(0, t.hp[part] - amount);
    const killed = part === "torso" && t.hp.torso <= 0;
    credit(applied, killed);
    if (t.hp[part] > 0) return;
    if (killed) this.kill(t, attacker, weaponId);
    else this.out.push({ to: null, msg: { t: "part", mech: t.info.id, comp: part } });
  }

  private kill(t: SimMech, attacker: SimMech | null, weaponId: string): void {
    t.alive = false;
    t.respawn = RESPAWN_TIME;
    t.deaths++;
    t.mover.collider.setEnabled(false);
    if (attacker && attacker !== t) attacker.kills++;
    this.out.push({
      to: null,
      msg: {
        t: "kill",
        killer: attacker?.info.id ?? -1,
        victim: t.info.id,
        weapon: weaponId,
        scores: this.scores(),
        teamScores: this.teamScores(),
      },
    });
    if (this.raid) {
      this.raid.addPickup(t.st.x, t.st.y + 2, t.st.z, RAID.playerRemnant, 1);
      if (attacker && attacker !== t) {
        attacker.score += RAID.playerKill;
        this.out.push({ to: attacker.info.id, msg: { t: "pts", v: RAID.playerKill, what: t.info.name.toUpperCase() } });
      }
      return; // a raid runs for its full time
    }
    const limit = this.cfg.scoreLimit;
    if (this.cfg.mode === "tdm") {
      if (this.teamScores().some((s) => s >= limit)) this.endMatch();
    } else if (attacker && attacker.kills >= limit) this.endMatch();
  }

  /** destroyed this tick, sent as one message per impact */
  private broken: number[] = [];
  private brokenAt: V3 = [0, 0, 0];

  private maxHp(id: number): number {
    const p = this.map.pieces[id];
    return DESTRUCTION.materials[p ? p.mat : "ground"]?.hp ?? 300;
  }

  /**
   * `bleed`: a hit on a shard also wears its neighbours, by a share that grows with the damage of
   * the shot, so a big weapon opens a wider fracture than a weak one chipping at one shard. The shard that
   * was hit takes the full damage regardless. One hop only; false on the recursive call so it can't cascade.
   */
  private damagePiece(id: number, amount: number, at: V3, bleed = true): void {
    if (this.destroyed.has(id) || amount <= 0) return;
    const p = this.map.pieces[id];
    const td = DESTRUCTION.terrainDamage;
    const dealt = p.ground ? td.ref * (amount / td.ref) ** td.exp : amount;
    const w = (this.wear.get(id) ?? 0) + dealt * DESTRUCTION.damageScale;
    if (w < this.maxHp(id)) this.wear.set(id, w);
    else {
      this.wear.delete(id);
      this.destroyed.add(id);
      this.broken.push(id);
      this.brokenAt = at;
    }
    if (bleed) {
      const share = amount * Math.min(BLEED.max, amount / BLEED.ref);
      if (share > 0.05) for (const nb of p.nb) this.damagePiece(nb, share, at, false);
    }
  }

  /** remove what broke, collapse what lost its support, tell every client */
  private flushDestroyed(): void {
    if (!this.broken.length) return;
    const ids = this.broken;
    this.broken = [];
    // collapse: pieces of the touched structures no longer connected to a grounded piece
    const touched = new Set<number>();
    for (const id of ids) {
      const p = this.map.pieces[id];
      if (!p.ground) touched.add(p.s);
      else for (const s of this.supportedBy.get(id) ?? []) touched.add(s);
    }
    for (const s of touched) {
      const members = this.structures.get(s)!;
      const held = new Set<number>();
      const stack = members.filter((id) => {
        const { footing } = this.map.pieces[id];
        return footing !== undefined && !this.destroyed.has(footing) && !this.destroyed.has(id);
      });
      for (const id of stack) held.add(id);
      while (stack.length) {
        const id = stack.pop()!;
        for (const nb of this.map.pieces[id].nb) {
          if (held.has(nb) || this.destroyed.has(nb)) continue;
          held.add(nb);
          stack.push(nb);
        }
      }
      for (const id of members) {
        if (held.has(id) || this.destroyed.has(id)) continue;
        this.destroyed.add(id);
        this.wear.delete(id);
        ids.push(id);
      }
    }
    destroyPieces(this.phys, ids);
    const at = this.brokenAt;
    this.out.push({ to: null, msg: { t: "destroy", ids, ox: r2(at[0]), oy: r2(at[1]), oz: r2(at[2]) } });
  }

  // ------------------------------------------------------------------ queries

  scores(): ScoreEntry[] {
    return [...this.mechs.values()].map((m) => ({ id: m.info.id, kills: m.kills, deaths: m.deaths, damage: Math.round(m.damageDealt), score: Math.round(m.score) }));
  }

  teamScores(): [number, number] {
    const s: [number, number] = [0, 0];
    for (const m of this.mechs.values()) s[m.info.team] += m.kills;
    return s;
  }

  private endMatch(): void {
    if (this.ended) return;
    this.ended = true;
    const scores = this.scores();
    const ts = this.teamScores();
    let winner: string;
    if (this.cfg.mode === "raid") {
      const top = [...this.mechs.values()].sort((a, b) => b.score - a.score)[0];
      winner = top ? `${top.info.name} wins` : "Draw";
    } else if (this.cfg.mode === "tdm") winner = ts[0] === ts[1] ? "Draw" : ts[0] > ts[1] ? "Team Blue wins" : "Team Red wins";
    else {
      const top = [...this.mechs.values()].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths)[0];
      winner = top ? `${top.info.name} wins` : "Draw";
    }
    this.out.push({ to: null, msg: { t: "end", scores, teamScores: ts, winner } });
  }

  /**
   * A repair (a pack, or a tick of self-repair): `share` of every part's max comes back, torso, legs and weapons. A
   * destroyed weapon or legs come back online with it (docs/combat.md#repair).
   */
  repair(m: { chassis: ChassisDef; hp: Record<HpPart, number>; weapons: (WeaponState | null)[] }, share: number): void {
    for (const k of HP_PARTS) if (m.hp[k] > 0 || k === "legs") m.hp[k] = Math.min(m.chassis.hp[k], m.hp[k] + m.chassis.hp[k] * share);
    for (const w of m.weapons) if (w) w.hp = Math.min(w.def.hp, w.hp + w.def.hp * share);
  }

  /**
   * Heal the most damaged working part (lowest share of its max among torso, legs and online weapons) by `amount(max)`
   * HP; what it cannot take goes on to the next one. Regeneration and leech; destroyed parts stay destroyed.
   */
  private healMost(m: SimMech, amount: (max: number) => number): void {
    for (let n = 0; n < 8; n++) {
      let best: { cur: number; max: number; set: (v: number) => void } | null = null;
      for (const k of HP_PARTS) {
        const cur = m.hp[k];
        const max = m.chassis.hp[k];
        if (cur > 0 && cur < max && (!best || cur / max < best.cur / best.max)) best = { cur, max, set: (v) => (m.hp[k] = v) };
      }
      for (const w of m.weapons) {
        if (w && w.hp > 0 && w.hp < w.def.hp && (!best || w.hp / w.def.hp < best.cur / best.max)) best = { cur: w.hp, max: w.def.hp, set: (v) => (w.hp = v) };
      }
      if (!best) return;
      const give = amount(best.max);
      if (give <= 0) return;
      const room = best.max - best.cur;
      best.set(Math.min(best.max, best.cur + give));
      if (give <= room) return;
      const left = give - room;
      amount = () => left;
    }
  }

  /** the regeneration passive (RGN-M): a share of the max per second to the most damaged part, a while after the last hit */
  private regen(m: SimMech): void {
    if (!m.alive) return;
    m.sinceHit += DT;
    const r = mods(m.chassis, m.weapons, m.st.mode).regen;
    if (r > 0 && m.sinceHit >= GAME.regenDelay) this.healMost(m, (max) => max * r * DT);
  }

  /** a leech weapon (EZ-D): a share of the damage it actually dealt comes back to the shooter's most damaged part */
  private leech(attacker: SimMech, def: WeaponDef | null | undefined, applied: number): void {
    if (def?.leech && attacker.alive && applied > 0) this.healMost(attacker, () => applied * def.leech!);
  }

  /** Line of sight test against static geometry (used by bots). */
  los(a: V3, b: V3): boolean {
    const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = Math.hypot(d[0], d[1], d[2]);
    const n = normalize(d);
    const hit = this.phys.world.castRay(new RAPIER.Ray({ x: a[0], y: a[1], z: a[2] }, { x: n[0], y: n[1], z: n[2] }), len, true, undefined, Q_STATIC);
    return !hit;
  }

  /** read-only view for bots */
  mechView(id: number) {
    const m = this.mechs.get(id);
    if (!m) return null;
    return { info: m.info, chassis: m.chassis, st: m.st, torsoYaw: m.st.torsoYaw, alive: m.alive, hp: m.hp, weapons: m.weapons };
  }

  allMechs() {
    return [...this.mechs.keys()].map((id) => this.mechView(id)!);
  }

  /**
   * What every recipient's snapshot has in common: the mechs, NPCs and pickups. Built once per snapshot tick and handed
   * to `snapshotFor`, which adds what is the recipient's own; the codec quantizes it once for all (docs/netcode.md).
   */
  sharedSnapshot(): Pick<Snapshot, "k" | "m" | "npc" | "pk" | "time"> {
    const mechs: SnapMech[] = [];
    for (const o of this.mechs.values()) {
      mechs.push([
        o.info.id,
        r2(o.st.x),
        r2(o.st.y),
        r2(o.st.z),
        r3(o.st.legYaw),
        r3(o.st.torsoYaw),
        r3(o.pitch),
        (o.alive ? 1 : 0) | (o.st.mode << 1) | (o.st.slow > 0 ? 4 : 0) | (o.mark ? 8 : 0) | (barrier(o.chassis, o.weapons, o.st.mode) ? 16 : 0) | (o.st.rep > 0 ? 32 : 0) | (abilityBurst(o.chassis, o.st) ? 64 : 0) | (repairing(o.st) ? 128 : 0),
        Math.ceil(o.hp.torso),
        Math.ceil(o.hp.legs),
        o.weapons.reduce((mask, w, i) => (w && w.hp <= 0 ? mask | (1 << i) : mask), 0),
        Math.max(0, Math.ceil(o.respawn)),
        Math.round(o.score),
      ]);
    }
    return {
      k: this.tick,
      m: mechs,
      npc: this.raid?.snapNpcs() ?? [],
      pk: this.raid?.snapPickups() ?? [],
      time: Math.max(0, Math.ceil(this.timeLeft)),
    };
  }

  snapshotFor(id: number, shared = this.sharedSnapshot()): Snapshot {
    const m = this.mechs.get(id);
    const snap: Snapshot = { t: "s", ...shared, a: m?.lastSeq ?? -1, fx: this.fx.filter((f) => f.owner !== id).map((f) => f.fx) };
    if (m) {
      snap.me = {
        x: m.st.x,
        y: m.st.y,
        z: m.st.z,
        ly: m.st.legYaw,
        ty: m.st.torsoYaw,
        vy: m.st.vy,
        g: (m.st.grounded ? 1 : 0) | (m.st.abHeld ? 2 : 0) | (m.st.mode << 2),
        jc: m.st.jumpCd,
        sl: m.st.slow,
        rp: m.st.rep,
        rx: m.st.rx,
        rz: m.st.rz,
        lk: m.lock.key,
        lp: m.lock.t,
        ld: m.lock.dist,
        w: m.weapons.map((w) => (w ? w.serialize() : [])),
      };
    }
    return snap;
  }

  /** hit markers earned since the last call (sent reliably so a lost snapshot doesn't eat them) */
  drainHits(id: number): HitMark[] {
    return this.mechs.get(id)?.hm.splice(0) ?? [];
  }

  clearFx(): void {
    this.fx.length = 0;
  }

  initFor(id: number, players: PlayerInfo[]): MatchInit {
    return {
      map: this.cfg.map,
      mode: this.cfg.mode,
      scoreLimit: this.cfg.scoreLimit,
      timeLimit: this.cfg.timeLimit,
      tick: this.tick,
      players,
      destroyed: [...this.destroyed],
      scores: this.scores(),
      you: id,
    };
  }

  dispose(): void {
    this.phys.world.free();
  }
}

function add(a: V3, d: V3, t: number): V3 {
  return [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t];
}
function r2(v: number) {
  return Math.round(v * 100) / 100;
}
/** a hit marker: the point is rounded to 0.1 m (it only places a damage number) */
function mark(applied: number, killed: boolean, at: V3, tgt: number): HitMark {
  const r1 = (v: number) => Math.round(v * 10) / 10;
  return [Math.round(applied), killed ? 1 : 0, r1(at[0]), r1(at[1]), r1(at[2]), tgt];
}
function r3(v: number) {
  return Math.round(v * 1000) / 1000;
}
