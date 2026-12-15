import { NPCS, RAID, npcRig, type NpcDef } from "../content/npcs";
import type { V3 } from "../content/mechs";
import { RAPIER, createNpcKCC, GROUPS_NPC, Q_NPC_MOVE } from "./physics";
import { GAME } from "../content/data";
import { DT, normalize, pointBoxDist, rayBox, angleDiff, approachAngle, wrapAngle, dirFrom, yawRotate, type HitBox } from "./kinematics";
import { mods } from "./passives";
import type { HostSim } from "./HostSim";
import type { SnapNpc, SnapPick } from "../net/protocol";

/** Raid mode (docs/raid.md): NPCs drop from the sky: tanks hunt the pilots, haulers wander harmlessly, engineers leave a repair pack. A destroyed pilot's remnant is score on the ground. */

export interface Npc {
  id: number;
  type: NpcDef;
  idx: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** turret heading, world yaw (stays put while the hull turns under it) */
  aim: number;
  /** gun elevation, rad, up positive */
  pitch: number;
  hp: number;
  /** still on its parachute */
  dropping: boolean;
  fireCd: number;
  target: number;
  retarget: number;
  stuck: number;
  /** wander heading while unstuck-ing */
  free: number;
  /** unarmed NPCs drive between random waypoints (NaN: pick one) */
  wx: number;
  wz: number;
  /** on the ground: its box, moved by the NPC character controller; and its fall speed */
  body: RAPIER.Collider | null;
  vy: number;
  /** seconds it has been pushing against something without getting anywhere */
  blocked: number;
}

export interface Pickup {
  id: number;
  x: number;
  y: number;
  z: number;
  v: number;
  life: number;
  /** 0 = repair pack, 1 = a destroyed pilot's remnant */
  kind: 0 | 1;
}

export class Raid {
  npcs = new Map<number, Npc>();
  pickups = new Map<number, Pickup>();
  private nextId = 1;
  private wave = RAID.firstWave;
  private box: HitBox = { comp: "torso", cx: 0, cy: 0, cz: 0, yaw: 0, h: [1, 1, 1] };
  private kcc: RAPIER.KinematicCharacterController;

  constructor(private sim: HostSim) {
    this.kcc = createNpcKCC(sim.phys.world, RAID.climb, RAID.step);
  }

  step(): void {
    this.wave -= DT;
    if (this.wave <= 0) {
      this.wave = RAID.waveInterval;
      this.spawnWave();
    }
    for (const n of this.npcs.values()) this.stepNpc(n);
    this.stepPickups();
  }

  // ------------------------------------------------------------------ spawning

  private humans(): number {
    let n = 0;
    for (const m of this.sim.mechs.values()) if (!m.bot) n++;
    return Math.max(1, n);
  }

  private spawnWave(): void {
    const cap = RAID.baseAlive + RAID.perPlayer * this.humans();
    const [lo, hi] = RAID.waveSize;
    let n = lo + Math.floor(Math.random() * (hi - lo + 1));
    n = Math.min(n, cap - this.npcs.size);
    if (n <= 0) return;
    const alive = new Map<number, number>();
    for (const o of this.npcs.values()) alive.set(o.idx, (alive.get(o.idx) ?? 0) + 1);
    const half = this.sim.map.half - 40;
    const cx = (Math.random() * 2 - 1) * half;
    const cz = (Math.random() * 2 - 1) * half;
    for (let i = 0; i < n; i++) {
      // weighted pick among the types still under their own cap
      const open = NPCS.map((t, k) => (t.max !== undefined && (alive.get(k) ?? 0) >= t.max ? 0 : t.weight));
      const total = open.reduce((a, b) => a + b, 0);
      if (total <= 0) return;
      let r = Math.random() * total;
      let idx = 0;
      for (; idx < NPCS.length - 1; idx++) {
        r -= open[idx];
        if (r <= 0) break;
      }
      alive.set(idx, (alive.get(idx) ?? 0) + 1);
      const x = Math.max(-half, Math.min(half, cx + (Math.random() - 0.5) * 50));
      const z = Math.max(-half, Math.min(half, cz + (Math.random() - 0.5) * 50));
      const id = this.nextId++;
      const yaw = Math.random() * Math.PI * 2 - Math.PI;
      this.npcs.set(id, {
        id,
        type: NPCS[idx],
        idx,
        x,
        y: this.sim.groundY(x, z) + RAID.dropHeight + Math.random() * 30,
        z,
        yaw,
        aim: yaw,
        pitch: 0,
        hp: NPCS[idx].hp,
        dropping: true,
        fireCd: 1 + Math.random() * 2,
        target: -1,
        retarget: 0,
        stuck: 0,
        free: 0,
        wx: NaN,
        wz: NaN,
        body: null,
        vy: 0,
        blocked: 0,
      });
    }
  }

  // ------------------------------------------------------------------------ AI

  private stepNpc(n: Npc): void {
    const t = n.type;
    if (n.dropping) {
      n.y -= RAID.fallSpeed * DT;
      const g = this.sim.groundY(n.x, n.z);
      if (n.y <= g) {
        n.y = g;
        n.dropping = false;
        // landed: from now on it is a box in the world, driven by the character controller
        n.body = this.sim.phys.world.createCollider(RAPIER.ColliderDesc.cuboid(...t.half).setCollisionGroups(GROUPS_NPC));
        this.place(n);
      }
      return;
    }
    // pick the nearest living pilot; the ones in sight first
    const armed = !!t.def;
    n.retarget -= DT;
    if (armed && n.retarget <= 0) {
      n.retarget = 0.6;
      n.target = -1;
      let best = Infinity;
      for (const m of this.sim.mechs.values()) {
        if (!m.alive || m.st.y < -150) continue;
        const d = Math.hypot(m.st.x - n.x, m.st.z - n.z);
        const seen = d < t.range * 1.3 && this.sim.los([n.x, n.y + t.half[1] * 2, n.z], [m.st.x, m.st.y + m.chassis.dims.torsoY, m.st.z]);
        const score = seen ? d : d + 1000;
        if (score < best) {
          best = score;
          n.target = m.info.id;
        }
      }
    }
    const m = armed && n.target >= 0 ? this.sim.mechs.get(n.target) : undefined;
    let want = n.yaw;
    let go = false;
    let dist = Infinity;
    if (m && m.alive) {
      const dx = m.st.x - n.x;
      const dz = m.st.z - n.z;
      dist = Math.hypot(dx, dz);
      want = Math.atan2(dx, dz);
      go = dist > t.hold;
    }
    if (!armed) {
      // harmless: drive between random points of the arena
      if (!(Math.hypot(n.wx - n.x, n.wz - n.z) > 15)) {
        const half = this.sim.map.half - 40;
        n.wx = (Math.random() * 2 - 1) * half;
        n.wz = (Math.random() * 2 - 1) * half;
      }
      want = Math.atan2(n.wx - n.x, n.wz - n.z);
      go = true;
    }
    if (n.stuck > 0) {
      // blocked: turn away and drive free for a moment
      n.stuck -= DT;
      want = n.free;
      go = true;
    }
    n.yaw = approachAngle(n.yaw, want, t.turn * DT);
    const turnErr = Math.abs(angleDiff(want, n.yaw));
    const step = go && turnErr < 1.0 ? t.speed * DT * (0.3 + 0.7 * Math.max(0, Math.cos(turnErr))) : 0;
    this.drive(n, Math.sin(n.yaw) * step, Math.cos(n.yaw) * step);
    if (!t.def) {
      n.aim = n.yaw;
      return;
    }
    // the turret tracks the target on its own (the hull may be steering elsewhere); without one it eases back forward
    const piv = this.trunnion(n);
    let wantAim = n.yaw;
    let wantPitch = 0;
    const tp: V3 | null = m && m.alive ? [m.st.x, m.st.y + m.chassis.dims.torsoY, m.st.z] : null;
    if (tp) {
      const dx = tp[0] - piv[0];
      const dy = tp[1] - piv[1];
      const dz = tp[2] - piv[2];
      const flat = Math.hypot(dx, dz);
      // a ballistic weapon aims over the drop: raise the aim by the fall over the flight time
      const drop = 0.5 * (t.def.gravity ?? 0) * (Math.hypot(flat, dy) / (t.def.projectileSpeed ?? 200)) ** 2;
      wantAim = Math.atan2(dx, dz);
      wantPitch = Math.atan2(dy + drop, flat);
    }
    const rate = t.turretTurn * DT * (tp ? 1 : 0.5);
    const lo = (t.pitch[0] * Math.PI) / 180;
    const hi = (t.pitch[1] * Math.PI) / 180;
    n.aim = approachAngle(n.aim, wantAim, rate);
    const pitchTo = Math.max(lo, Math.min(hi, wantPitch));
    n.pitch += Math.max(-rate, Math.min(rate, pitchTo - n.pitch));
    // fire when the gun is on target, from its muzzle
    n.fireCd -= DT;
    const aimErr = Math.max(Math.abs(angleDiff(wantAim, n.aim)), Math.abs(wantPitch - n.pitch));
    if (tp && dist <= t.range && aimErr < 0.05 && n.fireCd <= 0) {
      const d = dirFrom(n.aim, n.pitch);
      const gl = npcRig(t).gun;
      const o: V3 = [piv[0] + d[0] * gl, piv[1] + d[1] * gl, piv[2] + d[2] * gl];
      if (this.sim.los(o, tp)) {
        n.fireCd = t.interval * (0.9 + Math.random() * 0.2);
        this.fire(n, o, d);
      }
    }
  }

  /** put the NPC's box where the NPC is (the box's centre is half its height up) */
  private place(n: Npc): void {
    if (!n.body) return;
    n.body.setTranslation({ x: n.x, y: n.y + n.type.half[1], z: n.z });
    n.body.setRotation({ x: 0, y: Math.sin(n.yaw / 2), z: 0, w: Math.cos(n.yaw / 2) });
  }

  /**
   * Drive by (dx, dz) this tick with the character controller: it slides along walls, climbs slopes up to
   * RAID.climb and ledges up to RAID.step, and rests on the ground with its whole box, so it rolls over a hole
   * narrower than itself instead of dropping in. Gravity pulls it down when it drives off an edge. Getting nowhere
   * for a moment counts as stuck: it turns away and drives free.
   */
  private drive(n: Npc, dx: number, dz: number): void {
    const body = n.body;
    if (!body) return;
    this.place(n);
    n.vy -= GAME.gravity * DT;
    this.kcc.computeColliderMovement(body, { x: dx, y: n.vy * DT, z: dz }, undefined, Q_NPC_MOVE);
    const mv = this.kcc.computedMovement();
    const lim = this.sim.map.half - 6;
    n.x = Math.max(-lim, Math.min(lim, n.x + mv.x));
    n.y += mv.y;
    n.z = Math.max(-lim, Math.min(lim, n.z + mv.z));
    if (this.kcc.computedGrounded()) n.vy = 0;
    if (n.y < -100) n.y = this.sim.groundY(n.x, n.z);
    this.place(n);
    const want = Math.hypot(dx, dz);
    n.blocked = want > 0 && Math.hypot(mv.x, mv.z) < want * 0.3 ? n.blocked + DT : 0;
    if (n.blocked > 0.25 && n.stuck <= 0) {
      n.blocked = 0;
      n.stuck = 1.2;
      n.wx = NaN;
      n.free = wrapAngle(n.yaw + (Math.random() < 0.5 ? 1 : -1) * (1.2 + Math.random()));
    }
  }

  /** the gun's pitch pivot in the world: the turret ring on the hull, then the trunnion on the turret */
  private trunnion(n: Npc): V3 {
    const r = npcRig(n.type);
    const a = yawRotate(r.ring, n.yaw);
    const b = yawRotate(r.trunnion, n.aim);
    return [n.x + a[0] + b[0], n.y + a[1] + b[1], n.z + a[2] + b[2]];
  }

  private fire(n: Npc, o: V3, aim: V3): void {
    const t = n.type;
    const def = t.def!;
    const sp = def.projectileSpeed ?? 200;
    const a = (t.spread * Math.PI) / 180;
    const dir = normalize([aim[0] + (Math.random() - 0.5) * a * 2, aim[1] + (Math.random() - 0.5) * a * 2, aim[2] + (Math.random() - 0.5) * a * 2]);
    this.sim.projectiles.push({
      owner: -n.id,
      mount: 0,
      def,
      pos: [...o],
      vel: [dir[0] * sp, dir[1] * sp, dir[2] * sp],
      travelled: 0,
      lag: 0,
    });
    const r2 = (v: number) => Math.round(v * 100) / 100;
    const r3 = (v: number) => Math.round(v * 1000) / 1000;
    this.sim.fx.push({ owner: -n.id, fx: ["n", t.weaponIdx, n.id, r2(o[0]), r2(o[1]), r2(o[2]), r3(dir[0]), r3(dir[1]), r3(dir[2])] });
  }

  // ------------------------------------------------------------------ hit tests

  private boxOf(n: Npc): HitBox {
    const b = this.box;
    b.cx = n.x;
    b.cy = n.y + n.type.half[1];
    b.cz = n.z;
    b.yaw = n.yaw;
    b.h = n.type.half;
    return b;
  }

  /** nearest NPC along a ray, closer than `maxT` */
  ray(o: V3, dir: V3, maxT: number): { t: number; npc: Npc } | null {
    let best: { t: number; npc: Npc } | null = null;
    for (const n of this.npcs.values()) {
      const t = rayBox(o, dir, this.boxOf(n), best ? best.t : maxT);
      if (t >= 0 && t < (best ? best.t : maxT)) best = { t, npc: n };
    }
    return best;
  }

  /** NPCs within `r` of a point, with their distance (for splash) */
  near(p: V3, r: number): { npc: Npc; d: number }[] {
    const out: { npc: Npc; d: number }[] = [];
    for (const n of this.npcs.values()) {
      const d = pointBoxDist(p, this.boxOf(n));
      if (d < r) out.push({ npc: n, d });
    }
    return out;
  }

  // ------------------------------------------------------------------- pickups

  addPickup(x: number, y: number, z: number, v: number, kind: 0 | 1): void {
    const id = this.nextId++;
    this.pickups.set(id, { id, x, y, z, v, life: RAID.pickupLife, kind });
  }

  kill(n: Npc, killer: number): void {
    this.npcs.delete(n.id);
    if (n.body) this.sim.phys.world.removeCollider(n.body, false);
    const t = n.type;
    this.sim.out.push({ to: null, msg: { t: "boom", x: n.x, y: n.y + t.half[1], z: n.z, r: t.half[2] * 1.6 } });
    if (t.drop === "heal") this.addPickup(n.x, this.sim.groundY(n.x, n.z) + 2, n.z, 0, 0);
    const m = this.sim.mechs.get(killer);
    if (m) {
      m.score += t.score;
      this.sim.out.push({ to: killer, msg: { t: "pts", v: t.score, what: t.name } });
    }
  }

  private stepPickups(): void {
    const r = RAID.pickupRadius;
    for (const p of this.pickups.values()) {
      p.life -= DT;
      if (p.life <= 0) {
        this.pickups.delete(p.id);
        continue;
      }
      for (const m of this.sim.mechs.values()) {
        if (!m.alive || Math.hypot(m.st.x - p.x, m.st.z - p.z) > r || Math.abs(m.st.y - p.y) > 25) continue;
        if (p.kind) {
          m.score += p.v;
          this.sim.out.push({ to: m.info.id, msg: { t: "pts", v: p.v, what: "REMNANT" } });
        } else {
          this.sim.repair(m, RAID.healShare);
          this.sim.out.push({ to: m.info.id, msg: { t: "pts", v: 0, what: "REPAIRED" } });
        }
        this.pickups.delete(p.id);
        break;
      }
    }
  }

  // ------------------------------------------------------------------ snapshot

  snapNpcs(): SnapNpc[] {
    return [...this.npcs.values()].map((n) => [n.id, n.idx, n.x, n.y, n.z, n.yaw, Math.ceil(n.hp), n.dropping ? 1 : 0, n.aim, n.pitch]);
  }

  snapPickups(): SnapPick[] {
    return [...this.pickups.values()].map((p) => [p.id, p.x, p.y, p.z, p.kind]);
  }

  /** shared with HostSim.damage: the attacker's damage bonus applies to NPCs too */
  static bonus(attacker: { chassis: Parameters<typeof mods>[0]; weapons: Parameters<typeof mods>[1]; st: { mode: number } }): number {
    return 1 + mods(attacker.chassis, attacker.weapons, attacker.st.mode).damage;
  }
}
