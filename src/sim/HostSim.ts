import { buildMap, type MapDef } from "../content/maps";
import { chassis, PITCH_MAX, PITCH_MIN, type ChassisDef, type Component, type V3 } from "../content/mechs";
import { falloff, weaponOrNull } from "../content/weapons";
import type { Loadout } from "../content/loadout";
import type { Fx, GameMode, HostMsg, InputCmd, MatchInit, PlayerInfo, ScoreEntry, SnapMech, Snapshot } from "../net/protocol";
import { createKCC, createMechCollider, createWorld, Q_STATIC, RAPIER, removeChunk, type PhysWorld } from "./physics";
import { stepMove, type MoveState, type Mover } from "./movement";
import { DT, hitBoxes, lerpPose, normalize, pointBoxDist, rayBox, yawRotate, type HitBox, type Pose } from "./kinematics";
import { WeaponState } from "./weaponState";
import { stepWeapons, type Shot } from "./shots";
import { Bot } from "./Bot";

/** max lag compensation in ticks (600 ms): client interp delay (≤ 20 ticks) + upstream latency */
const REWIND_MAX = 36;
const HISTORY = REWIND_MAX + 4;
const RESPAWN_TIME = 5;
const MAX_INPUT_CREDIT = 12;
/** share of a hit on a component that also wears down the weapon mounted nearest the impact */
const WEAPON_WEAR = 0.4;

interface SimMech {
  info: PlayerInfo;
  chassis: ChassisDef;
  loadout: Loadout;
  mover: Mover;
  st: MoveState;
  pitch: number;
  hp: Record<Component, number>;
  alive: boolean;
  respawn: number;
  weapons: (WeaponState | null)[];
  queue: InputCmd[];
  lastSeq: number;
  credit: number;
  history: { tick: number; pose: Pose }[];
  kills: number;
  deaths: number;
  hm: [number, number][];
  bot: Bot | null;
}

interface Projectile {
  owner: number;
  mount: number;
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
}

export class HostSim {
  tick = 0;
  map: MapDef;
  phys: PhysWorld;
  mechs = new Map<number, SimMech>();
  projectiles: Projectile[] = [];
  chunkHp: number[];
  destroyed = new Set<number>();
  out: OutMsg[] = [];
  fx: { owner: number; fx: Fx }[] = [];
  timeLeft: number;
  ended = false;
  private boxes: HitBox[] = [];
  private shots: Shot[] = [];

  constructor(public cfg: SimConfig) {
    this.map = buildMap(cfg.map);
    this.phys = createWorld(this.map);
    this.chunkHp = this.map.chunks.map((c) => c.hp);
    this.timeLeft = cfg.timeLimit;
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
      st: { x: 0, y: 0, z: 0, legYaw: 0, torsoYaw: 0, vy: 0, grounded: false, jumpCd: 0 },
      pitch: 0,
      hp: { ...c.hp },
      alive: true,
      respawn: 0,
      weapons: [],
      queue: [],
      lastSeq: -1,
      credit: MAX_INPUT_CREDIT,
      history: [],
      kills: 0,
      deaths: 0,
      hm: [],
      bot: info.bot ? new Bot(info.id) : null,
    };
    this.mechs.set(info.id, m);
    this.spawn(m);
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
        if (o === m || !o.alive || o.st.y < -50) continue;
        if (team !== null && o.info.team === team) continue;
        d = Math.min(d, Math.hypot(o.st.x - s.x, o.st.z - s.z));
      }
      d += Math.random() * 15;
      if (d > bestD) {
        bestD = d;
        best = s;
      }
    }
    const c = m.chassis;
    const yaw = Math.atan2(-best.x, -best.z);
    m.st = { x: best.x, y: 1, z: best.z, legYaw: yaw, torsoYaw: yaw, vy: 0, grounded: false, jumpCd: 0 };
    m.pitch = 0;
    m.hp = { ...c.hp };
    m.alive = true;
    m.respawn = 0;
    m.weapons = c.mounts.map((_, i) => {
      const w = weaponOrNull(m.loadout.weapons[i]);
      return w ? new WeaponState(w) : null;
    });
    m.mover.collider.setEnabled(true);
    m.mover.collider.setTranslation({ x: m.st.x, y: m.st.y + 5, z: m.st.z });
    m.history.length = 0;
  }

  private pose(m: SimMech): Pose {
    return { x: m.st.x, y: m.st.y, z: m.st.z, legYaw: m.st.legYaw, torsoYaw: m.st.torsoYaw, pitch: m.pitch };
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

  // --------------------------------------------------------------------- step

  step(): void {
    if (this.ended) return;
    this.tick++;
    this.timeLeft -= DT;

    for (const m of this.mechs.values()) {
      if (m.bot) this.queueInputs(m.info.id, [m.bot.think(this, m.info.id, m.lastSeq + 1)]);
      m.credit = Math.min(MAX_INPUT_CREDIT, m.credit + 1);
      if (m.queue.length) {
        m.queue.sort((a, b) => a.s - b.s);
        let n = 0;
        for (const cmd of m.queue) {
          if (cmd.s <= m.lastSeq) continue;
          if (m.credit < 1) break;
          m.credit--;
          this.processCmd(m, cmd);
          n++;
        }
        m.queue = m.queue.filter((c) => c.s > m.lastSeq);
        void n;
      }
    }

    this.stepProjectiles();

    for (const m of this.mechs.values()) {
      if (!m.alive) {
        m.respawn -= DT;
        if (m.respawn <= 0) this.spawn(m);
      }
    }

    this.phys.world.step();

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
    stepMove(m.mover, m.st, { mx: cmd.mx, mz: cmd.mz, y: cmd.y, jump: (cmd.f & 8) !== 0 }, legsBroken, DT);
    m.pitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, Number(cmd.p) || 0));
    this.shots.length = 0;
    const disabled = (i: number) => {
      const comp = m.chassis.mounts[i].comp;
      return comp !== "torso" && m.hp[comp] <= 0;
    };
    stepWeapons(m.chassis, m.loadout, m.weapons, disabled, this.pose(m), cmd, m.info.id, DT, this.shots);
    for (const s of this.shots) {
      if (s.def.kind === "hitscan") {
        const end = this.hitscan(m, s, cmd.rt);
        this.fx.push({ owner: m.info.id, fx: ["h", m.info.id, s.mount, r2(end[0]), r2(end[1]), r2(end[2])] });
      } else {
        const sp = s.def.projectileSpeed ?? 100;
        this.projectiles.push({
          owner: m.info.id,
          mount: s.mount,
          def: s.def,
          pos: [...s.origin],
          vel: [s.dir[0] * sp, s.dir[1] * sp, s.dir[2] * sp],
          travelled: 0,
          lag: Math.max(0, Math.min(REWIND_MAX, this.tick - (Number(cmd.rt) || this.tick))),
        });
        this.fx.push({
          owner: m.info.id,
          fx: ["p", m.info.id, s.mount, cmd.s, s.pellet, r2(s.origin[0]), r2(s.origin[1]), r2(s.origin[2]), r3(s.dir[0]), r3(s.dir[1]), r3(s.dir[2])],
        });
      }
    }
  }

  /** returns end point */
  private hitscan(shooter: SimMech, s: Shot, rt: number): V3 {
    const range = s.def.range;
    const ray = new RAPIER.Ray({ x: s.origin[0], y: s.origin[1], z: s.origin[2] }, { x: s.dir[0], y: s.dir[1], z: s.dir[2] });
    const hit = this.phys.world.castRay(ray, range, true, undefined, Q_STATIC);
    let best = hit ? hit.timeOfImpact : range;
    let target: SimMech | null = null;
    let comp: Component = "torso";
    for (const o of this.mechs.values()) {
      if (o === shooter || !o.alive) continue;
      const pose = this.poseAt(o, Number(rt) || this.tick);
      for (const b of hitBoxes(o.chassis, pose, this.boxes)) {
        const t = rayBox(s.origin, s.dir, b, best);
        if (t >= 0 && t < best) {
          best = t;
          target = o;
          comp = b.comp;
        }
      }
    }
    const dmg = s.def.damage * falloff(s.def, best);
    if (target) this.damage(target, comp, dmg, shooter, s.def.id, add(s.origin, s.dir, best));
    else if (hit) {
      const cid = this.phys.chunkByHandle.get(hit.collider.handle);
      if (cid !== undefined) {
        const p = add(s.origin, s.dir, best);
        this.damageChunk(cid, dmg * (s.def.structureMul ?? 1), p);
      }
    }
    return add(s.origin, s.dir, best);
  }

  private stepProjectiles(): void {
    const keep: Projectile[] = [];
    for (const p of this.projectiles) {
      p.vel[1] -= (p.def.gravity ?? 0) * DT;
      const seg: V3 = [p.vel[0] * DT, p.vel[1] * DT, p.vel[2] * DT];
      const len = Math.hypot(seg[0], seg[1], seg[2]);
      const dir = normalize(seg);
      const ray = new RAPIER.Ray({ x: p.pos[0], y: p.pos[1], z: p.pos[2] }, { x: dir[0], y: dir[1], z: dir[2] });
      const hit = this.phys.world.castRay(ray, len, true, undefined, Q_STATIC);
      let best = hit ? hit.timeOfImpact : Infinity;
      let target: SimMech | null = null;
      let comp: Component = "torso";
      for (const o of this.mechs.values()) {
        if (o.info.id === p.owner || !o.alive) continue;
        for (const b of hitBoxes(o.chassis, this.poseAt(o, this.tick - p.lag), this.boxes)) {
          const t = rayBox(p.pos, dir, b, Math.min(best, len));
          if (t >= 0 && t < best) {
            best = t;
            target = o;
            comp = b.comp;
          }
        }
      }
      if (best <= len) {
        const at = add(p.pos, dir, best);
        const owner = this.mechs.get(p.owner) ?? null;
        const mul = falloff(p.def, p.travelled + best);
        if (target) this.damage(target, comp, p.def.damage * mul, owner, p.def.id, at);
        else if (hit) {
          const cid = this.phys.chunkByHandle.get(hit.collider.handle);
          if (cid !== undefined) this.damageChunk(cid, p.def.damage * mul * (p.def.structureMul ?? 1), at);
        }
        if (p.def.splash) this.splash(at, p, owner, target, mul);
        continue;
      }
      p.pos = add(p.pos, seg, 1);
      p.travelled += len;
      if (p.travelled < p.def.range) keep.push(p);
    }
    this.projectiles = keep;
  }

  private splash(at: V3, p: Projectile, owner: SimMech | null, direct: SimMech | null, mul: number): void {
    const r = p.def.splash!;
    for (const o of this.mechs.values()) {
      if (o === direct || !o.alive) continue;
      let bestD = Infinity;
      let comp: Component = "torso";
      for (const b of hitBoxes(o.chassis, this.poseAt(o, this.tick - p.lag), this.boxes)) {
        const d = pointBoxDist(at, b);
        if (d < bestD) {
          bestD = d;
          comp = b.comp;
        }
      }
      if (bestD < r) this.damage(o, comp, p.def.damage * mul * 0.6 * (1 - bestD / r), owner, p.def.id, at);
    }
    const dmg = p.def.damage * mul * (p.def.structureMul ?? 1);
    for (const c of this.map.chunks) {
      if (this.destroyed.has(c.id)) continue;
      const d = Math.hypot(c.x - at[0], c.y - at[1], c.z - at[2]) - 1;
      if (d < r) this.damageChunk(c.id, dmg * 0.7 * (1 - Math.max(0, d) / r), at);
    }
  }

  // ------------------------------------------------------------------- damage

  /** the weapon mounted closest to the impact on `comp` takes a share of the hit */
  private wearWeapon(t: SimMech, comp: Component, amount: number, at: V3): void {
    const p = this.pose(t);
    let best = -1;
    let bestD = Infinity;
    t.chassis.mounts.forEach((m, i) => {
      const w = t.weapons[i];
      if (m.comp !== comp || !w || w.hp <= 0) return;
      const o = yawRotate(m.offset, p.torsoYaw);
      const d = Math.hypot(p.x + o[0] - at[0], p.y + t.chassis.dims.torsoY + o[1] - at[1], p.z + o[2] - at[2]);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    const w = best >= 0 ? t.weapons[best] : null;
    if (w) w.hp = Math.max(0, w.hp - amount * WEAPON_WEAR);
  }

  private damage(t: SimMech, comp: Component, amount: number, attacker: SimMech | null, weaponId: string, at: V3): void {
    if (!t.alive || amount <= 0) return;
    if (attacker === t) return;
    if (attacker && this.cfg.mode === "tdm" && attacker.info.team === t.info.team) return;
    if (comp !== "torso" && t.hp[comp] <= 0) comp = "torso";
    this.wearWeapon(t, comp, amount, at);
    t.hp[comp] = Math.max(0, t.hp[comp] - amount);
    const killed = comp === "torso" && t.hp.torso <= 0;
    if (attacker && !attacker.bot) attacker.hm.push([Math.round(amount), killed ? 1 : 0]);
    if (t.hp[comp] > 0) return;
    if (killed) this.kill(t, attacker, weaponId);
    else this.out.push({ to: null, msg: { t: "part", mech: t.info.id, comp } });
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
    const limit = this.cfg.scoreLimit;
    if (this.cfg.mode === "tdm") {
      if (this.teamScores().some((s) => s >= limit)) this.endMatch();
    } else if (attacker && attacker.kills >= limit) this.endMatch();
  }

  private damageChunk(id: number, amount: number, at: V3): void {
    if (this.destroyed.has(id)) return;
    this.chunkHp[id] -= amount;
    if (this.chunkHp[id] > 0) return;
    const ids: number[] = [];
    let cur = id;
    while (cur >= 0 && !this.destroyed.has(cur)) {
      this.destroyed.add(cur);
      removeChunk(this.phys, cur);
      ids.push(cur);
      cur = this.map.chunks[cur].above;
    }
    this.out.push({ to: null, msg: { t: "destroy", ids, ox: r2(at[0]), oy: r2(at[1]), oz: r2(at[2]) } });
  }

  // ------------------------------------------------------------------ queries

  scores(): ScoreEntry[] {
    return [...this.mechs.values()].map((m) => ({ id: m.info.id, kills: m.kills, deaths: m.deaths }));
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
    if (this.cfg.mode === "tdm") winner = ts[0] === ts[1] ? "Draw" : ts[0] > ts[1] ? "Team Blue wins" : "Team Red wins";
    else {
      const top = [...this.mechs.values()].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths)[0];
      winner = top ? `${top.info.name} wins` : "Draw";
    }
    this.out.push({ to: null, msg: { t: "end", scores, teamScores: ts, winner } });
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

  snapshotFor(id: number): Snapshot {
    const m = this.mechs.get(id);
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
        o.alive ? 1 : 0,
        Math.ceil(o.hp.torso),
        Math.ceil(o.hp.larm),
        Math.ceil(o.hp.rarm),
        Math.ceil(o.hp.legs),
        Math.max(0, Math.ceil(o.respawn)),
      ]);
    }
    const snap: Snapshot = {
      t: "s",
      k: this.tick,
      a: m?.lastSeq ?? -1,
      m: mechs,
      fx: this.fx.filter((f) => f.owner !== id).map((f) => f.fx),
      time: Math.max(0, Math.ceil(this.timeLeft)),
    };
    if (m) {
      snap.me = {
        x: m.st.x,
        y: m.st.y,
        z: m.st.z,
        ly: m.st.legYaw,
        ty: m.st.torsoYaw,
        vy: m.st.vy,
        g: m.st.grounded ? 1 : 0,
        jc: m.st.jumpCd,
        w: m.weapons.map((w) => (w ? w.serialize() : [])),
      };
    }
    return snap;
  }

  /** hit markers earned since the last call (sent reliably so a lost snapshot doesn't eat them) */
  drainHits(id: number): [number, number][] {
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
function r3(v: number) {
  return Math.round(v * 1000) / 1000;
}
