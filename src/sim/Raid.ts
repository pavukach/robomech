import { NPCS, RAID, type NpcDef } from "../content/npcs";
import type { V3 } from "../content/mechs";
import { RAPIER, Q_STATIC } from "./physics";
import { DT, normalize, pointBoxDist, rayBox, angleDiff, approachAngle, wrapAngle, type HitBox } from "./kinematics";
import { mods } from "./passives";
import type { HostSim } from "./HostSim";
import type { SnapNpc, SnapPick } from "../net/protocol";

/** Raid mode (docs/raid.md): NPC tanks drop from the sky and hunt the pilots; their scrap, and a destroyed pilot's remnant, is score on the ground. */

export interface Npc {
  id: number;
  type: NpcDef;
  idx: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  /** still on its parachute */
  dropping: boolean;
  fireCd: number;
  target: number;
  retarget: number;
  stuck: number;
  /** wander heading while unstuck-ing */
  free: number;
}

export interface Pickup {
  id: number;
  x: number;
  y: number;
  z: number;
  v: number;
  life: number;
  kind: 0 | 1;
}

export class Raid {
  npcs = new Map<number, Npc>();
  pickups = new Map<number, Pickup>();
  private nextId = 1;
  private wave = RAID.firstWave;
  private box: HitBox = { comp: "torso", cx: 0, cy: 0, cz: 0, yaw: 0, h: [1, 1, 1] };

  constructor(private sim: HostSim) {}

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
    const half = this.sim.map.half - 40;
    const cx = (Math.random() * 2 - 1) * half;
    const cz = (Math.random() * 2 - 1) * half;
    const total = NPCS.reduce((s, t) => s + t.weight, 0);
    for (let i = 0; i < n; i++) {
      let r = Math.random() * total;
      let idx = 0;
      for (; idx < NPCS.length - 1; idx++) {
        r -= NPCS[idx].weight;
        if (r <= 0) break;
      }
      const x = Math.max(-half, Math.min(half, cx + (Math.random() - 0.5) * 50));
      const z = Math.max(-half, Math.min(half, cz + (Math.random() - 0.5) * 50));
      const id = this.nextId++;
      this.npcs.set(id, {
        id,
        type: NPCS[idx],
        idx,
        x,
        y: this.sim.groundY(x, z) + RAID.dropHeight + Math.random() * 30,
        z,
        yaw: Math.random() * Math.PI * 2 - Math.PI,
        hp: NPCS[idx].hp,
        dropping: true,
        fireCd: 1 + Math.random() * 2,
        target: -1,
        retarget: 0,
        stuck: 0,
        free: 0,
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
      }
      return;
    }
    // pick the nearest living pilot; the ones in sight first
    n.retarget -= DT;
    if (n.retarget <= 0) {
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
    const m = n.target >= 0 ? this.sim.mechs.get(n.target) : undefined;
    let want = n.yaw;
    let go = false;
    let dist = Infinity;
    let aimErr = Math.PI;
    if (m && m.alive) {
      const dx = m.st.x - n.x;
      const dz = m.st.z - n.z;
      dist = Math.hypot(dx, dz);
      want = Math.atan2(dx, dz);
      go = dist > t.hold;
    }
    if (n.stuck > 0) {
      // blocked: turn away and drive free for a moment
      n.stuck -= DT;
      want = n.free;
      go = true;
    }
    n.yaw = approachAngle(n.yaw, want, t.turn * DT);
    aimErr = Math.abs(angleDiff(want, n.yaw));
    if (go && aimErr < 1.0) {
      const step = t.speed * DT * (0.3 + 0.7 * Math.max(0, Math.cos(aimErr)));
      const hx = Math.sin(n.yaw);
      const hz = Math.cos(n.yaw);
      const lim = this.sim.map.half - 6;
      const from = { x: n.x, y: n.y + t.half[1] * 1.5, z: n.z };
      const hit = this.sim.phys.world.castRay(new RAPIER.Ray(from, { x: hx, y: 0, z: hz }), step + t.half[2], true, undefined, Q_STATIC);
      if (hit) {
        if (n.stuck <= 0) {
          n.stuck = 1.2;
          n.free = wrapAngle(n.yaw + (Math.random() < 0.5 ? 1 : -1) * (1.2 + Math.random()));
        }
      } else {
        n.x = Math.max(-lim, Math.min(lim, n.x + hx * step));
        n.z = Math.max(-lim, Math.min(lim, n.z + hz * step));
      }
    }
    const g = this.sim.groundY(n.x, n.z);
    n.y += (g - n.y) * Math.min(1, DT * 10);
    // fire
    n.fireCd -= DT;
    if (m && m.alive && dist <= t.range && aimErr < 0.12 && n.fireCd <= 0) {
      const o: V3 = [n.x + Math.sin(n.yaw) * t.half[2], n.y + t.half[1] * 1.6, n.z + Math.cos(n.yaw) * t.half[2]];
      const tp: V3 = [m.st.x, m.st.y + m.chassis.dims.torsoY, m.st.z];
      if (this.sim.los(o, tp)) {
        n.fireCd = t.interval * (0.9 + Math.random() * 0.2);
        this.fire(n, o, tp);
      }
    }
  }

  private fire(n: Npc, o: V3, at: V3): void {
    const t = n.type;
    // a ballistic weapon aims over the drop: raise the aim by the fall over the flight time
    const d = normalize([at[0] - o[0], at[1] - o[1], at[2] - o[2]]);
    const dist = Math.hypot(at[0] - o[0], at[1] - o[1], at[2] - o[2]);
    const sp = t.def.projectileSpeed ?? 200;
    const drop = 0.5 * (t.def.gravity ?? 0) * (dist / sp) ** 2;
    const aim = normalize([d[0] * dist, d[1] * dist + drop, d[2] * dist]);
    const a = (t.spread * Math.PI) / 180;
    const dir = normalize([aim[0] + (Math.random() - 0.5) * a * 2, aim[1] + (Math.random() - 0.5) * a * 2, aim[2] + (Math.random() - 0.5) * a * 2]);
    this.sim.projectiles.push({
      owner: -n.id,
      mount: 0,
      def: t.def,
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
    this.pickups.set(id, { id, x, y, z, v, life: RAID.scrapLife, kind });
  }

  kill(n: Npc, killer: number): void {
    this.npcs.delete(n.id);
    const t = n.type;
    this.sim.out.push({ to: null, msg: { t: "boom", x: n.x, y: n.y + t.half[1], z: n.z, r: t.half[2] * 1.6 } });
    for (let i = 0; i < t.scrap; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 3 + Math.random() * 7;
      const x = n.x + Math.cos(a) * r;
      const z = n.z + Math.sin(a) * r;
      this.addPickup(x, this.sim.groundY(x, z) + 2, z, RAID.scrapValue, 0);
    }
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
        m.score += p.v;
        this.sim.out.push({ to: m.info.id, msg: { t: "pts", v: p.v, what: p.kind ? "REMNANT" : "SCRAP" } });
        this.pickups.delete(p.id);
        break;
      }
    }
  }

  // ------------------------------------------------------------------ snapshot

  snapNpcs(): SnapNpc[] {
    return [...this.npcs.values()].map((n) => [n.id, n.idx, n.x, n.y, n.z, n.yaw, Math.ceil(n.hp), n.dropping ? 1 : 0]);
  }

  snapPickups(): SnapPick[] {
    return [...this.pickups.values()].map((p) => [p.id, p.x, p.y, p.z, p.kind]);
  }

  /** shared with HostSim.damage: the attacker's damage bonus applies to NPCs too */
  static bonus(attacker: { chassis: Parameters<typeof mods>[0]; weapons: Parameters<typeof mods>[1]; st: { mode: number } }): number {
    return 1 + mods(attacker.chassis, attacker.weapons, attacker.st.mode).damage;
  }
}
