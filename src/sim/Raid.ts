import { NPCS, RAID, type NpcDef } from "../content/npcs";
import type { V3 } from "../content/mechs";
import { RAPIER, createFlyKCC, createNpcKCC, GROUPS_NPC, npcMass, Q_NPC_MOVE, Q_STATIC } from "./physics";
import { GAME } from "../content/data";
import { DT, normalize, pointBoxDist, rayBox, angleDiff, approachAngle, wrapAngle, lerpAngle, type HitBox } from "./kinematics";
import { hullRot, npcBoxes, npcGimbal, npcMuzzle, npcWorldAim, type NpcPose } from "./npcBoxes";
import { mods } from "./passives";
import type { HostSim } from "./HostSim";
import type { SnapNpc, SnapPick } from "../net/protocol";

/**
 * Raid mode (docs/raid.md): NPCs drop from the sky (or, flyers, arrive from above): armed ones hunt the pilots, suicide
 * ones drive into them, haulers wander harmlessly, engineers leave a repair pack. A destroyed pilot's remnant is score
 * on the ground.
 */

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
  /** gun elevation, rad, up positive (world: the hull's tilt is in the mount angles, `npcGimbal`) */
  pitch: number;
  /** hull tilt (nose down, left side up), and how far the drawn hull sits above (or below) its controller box's
   *  bottom: a ground hull rests on the terrain under it, a hover hull bobs (`settle`) */
  tp: number;
  tr: number;
  dy: number;
  /** smoothed ground velocity (the lean of hover vehicles and flyers) */
  lvx: number;
  lvz: number;
  hp: number;
  /** still on its parachute */
  dropping: boolean;
  fireCd: number;
  /** shots left in the volley it is firing */
  burstLeft: number;
  target: number;
  retarget: number;
  stuck: number;
  /** wander heading while unstuck-ing */
  free: number;
  /** unarmed NPCs drive between random waypoints (NaN: pick one) */
  wx: number;
  wz: number;
  /** on the ground: its box, moved by the NPC character controller; and its vertical speed */
  body: RAPIER.Collider | null;
  vy: number;
  /** flyers: horizontal velocity, the way they circle their target (±1) and for how much longer */
  vx: number;
  vz: number;
  orbit: number;
  orbitT: number;
  /** seconds it has been pushing against something without getting anywhere */
  blocked: number;
  /** tutorial target: stands where it was put */
  still: boolean;
  /** its poses over the last few ticks, for lag compensation (a pilot's shot meets it where that pilot saw it) */
  hist: (NpcPose & { tick: number })[];
}

/** how far back a pilot's shot may rewind the NPCs (as for mechs), and how much history that needs */
const REWIND_MAX = GAME.rewindMaxTicks;
const HISTORY = REWIND_MAX + 4;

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

/** where a ground hull feels the terrain: 3 across and 5 along its bottom, as fractions of its half extents */
const GRID: [number, number][] = [];
for (const sz of [0.92, 0.46, 0, -0.46, -0.92]) for (const sx of [0.9, 0, -0.9]) GRID.push([sx, sz]);

/**
 * How a rigid hull rests on ground sampled at hull-local (x, z) → height (null: a hole): the plane
 * y = a + b·x + c·z that lies on or above every sample and is lowest at the centre. That is the face of the ground's
 * upper hull under the centre of mass: it stands on its three highest supports around it, bridges holes and dips
 * (they are below), and on a crest it balances, then tips over it as its centre passes. Of equally low ones (balanced
 * on an edge) the one nearest its slopes now (`b0`, `c0`), so it does not rock between them. Null without three
 * supports around the centre.
 */
function restPlane(s: [number, number, number | null][], b0 = 0, c0 = 0): { a: number; b: number; c: number } | null {
  const p = s.filter((q): q is [number, number, number] => q[2] !== null);
  let best: { a: number; b: number; c: number } | null = null;
  for (let i = 0; i < p.length; i++)
    for (let j = i + 1; j < p.length; j++)
      for (let k = j + 1; k < p.length; k++) {
        const [x1, z1, y1] = p[i];
        const [x2, z2, y2] = p[j];
        const [x3, z3, y3] = p[k];
        // solve a + b x + c z = y through the three
        const det = (x2 - x1) * (z3 - z1) - (x3 - x1) * (z2 - z1);
        if (Math.abs(det) < 1e-6) continue;
        // only a triangle with the centre over it holds the hull up
        const u = (x1 * z2 - x2 * z1) / det;
        const v = (x2 * z3 - x3 * z2) / det;
        const w = (x3 * z1 - x1 * z3) / det;
        if (u < -1e-9 || v < -1e-9 || w < -1e-9) continue;
        const b = ((y2 - y1) * (z3 - z1) - (y3 - y1) * (z2 - z1)) / det;
        const c = ((x2 - x1) * (y3 - y1) - (x3 - x1) * (y2 - y1)) / det;
        const a = y1 - b * x1 - c * z1;
        if (best && (a > best.a + 1e-3 || (a > best.a - 1e-3 && Math.hypot(b - b0, c - c0) >= Math.hypot(best.b - b0, best.c - c0)))) continue;
        if (p.every(([x, z, y]) => a + b * x + c * z >= y - 1e-4)) best = { a, b, c };
      }
  return best;
}

export class Raid {
  npcs = new Map<number, Npc>();
  pickups = new Map<number, Pickup>();
  private nextId = 1;
  private wave = RAID.firstWave;
  private boxes: HitBox[] = [];
  private kccs = new Map<string, RAPIER.KinematicCharacterController>();
  private flyKcc: RAPIER.KinematicCharacterController;

  constructor(private sim: HostSim) {
    this.flyKcc = createFlyKCC(sim.phys.world);
  }

  step(): void {
    this.wave -= DT;
    // the tutorial has no waves: its targets are put there by hand (`spawnTarget`)
    if (this.wave <= 0 && !this.sim.cfg.tutorial) {
      this.wave = RAID.waveInterval;
      this.spawnWave();
    }
    for (const n of this.npcs.values()) {
      this.stepNpc(n);
      // a killed one (suicide) is gone from the map already; its history goes with it
      n.hist.push({ tick: this.sim.tick, ...this.pose(n) });
      if (n.hist.length > HISTORY) n.hist.shift();
    }
    this.stepPickups();
  }

  // ------------------------------------------------------------------ spawning

  private humans(): number {
    let n = 0;
    for (const m of this.sim.mechs.values()) if (!m.bot) n++;
    return Math.max(1, n);
  }

  /** how much of the cap the NPCs alive take (small ones count less) */
  private load(): number {
    let s = 0;
    for (const o of this.npcs.values()) s += o.type.cost;
    return s;
  }

  private spawnWave(): void {
    const cap = RAID.baseAlive + RAID.perPlayer * this.humans();
    let room = cap - this.load();
    const humans = this.humans();
    // a hard limit on bodies too, and on each type (grows with the pilots), so no one kind can fill the field
    let heads = RAID.headCap + RAID.headPerPlayer * humans - this.npcs.size;
    const limit = (t: NpcDef) => (t.max === undefined ? Infinity : Math.round(t.max * (1 + 0.5 * (humans - 1))));
    // a wave brings a budget of cost, not a number of picks: small NPCs mean many bodies, big ones few
    const [lo, hi] = RAID.waveCost;
    let budget = lo + Math.random() * (hi - lo);
    const alive = new Map<number, number>();
    for (const o of this.npcs.values()) alive.set(o.idx, (alive.get(o.idx) ?? 0) + 1);
    const half = this.sim.map.half - 40;
    const cx = (Math.random() * 2 - 1) * half;
    const cz = (Math.random() * 2 - 1) * half;
    while (budget > 0 && room > 0 && heads > 0) {
      // weighted pick among the types still under their own cap and small enough for the room left
      const open = NPCS.map((t, k) => ((alive.get(k) ?? 0) >= limit(t) || t.cost > room + 1e-6 ? 0 : t.weight));
      const total = open.reduce((a, b) => a + b, 0);
      if (total <= 0) return;
      let r = Math.random() * total;
      let idx = 0;
      for (; idx < NPCS.length - 1; idx++) {
        r -= open[idx];
        if (r <= 0) break;
      }
      const t = NPCS[idx];
      // a pack comes together, as many as the room and the type's own cap allow
      const k = Math.max(1, Math.min(t.pack, Math.floor((room + 1e-6) / t.cost), limit(t) - (alive.get(idx) ?? 0), heads));
      heads -= k;
      room -= k * t.cost;
      budget -= k * t.cost;
      alive.set(idx, (alive.get(idx) ?? 0) + k);
      const spread = k > 1 ? 14 : 50;
      for (let j = 0; j < k; j++) {
        const x = Math.max(-half, Math.min(half, cx + (Math.random() - 0.5) * spread));
        const z = Math.max(-half, Math.min(half, cz + (Math.random() - 0.5) * spread));
        this.spawnNpc(idx, x, z);
      }
    }
  }

  private spawnNpc(idx: number, x: number, z: number): Npc {
    const t = NPCS[idx];
    const id = this.nextId++;
    const yaw = Math.random() * Math.PI * 2 - Math.PI;
    const fly = t.move === "fly";
    const g = this.sim.groundY(x, z);
    const n: Npc = {
      id,
      type: t,
      idx,
      x,
      // flyers arrive already flying, high up; the rest parachute down
      y: fly ? g + t.hover + 30 + Math.random() * 20 : g + RAID.dropHeight + Math.random() * 30,
      z,
      yaw,
      aim: yaw,
      pitch: 0,
      tp: 0,
      tr: 0,
      dy: 0,
      lvx: 0,
      lvz: 0,
      hp: t.hp,
      dropping: !fly,
      fireCd: 1 + Math.random() * 2,
      burstLeft: 0,
      target: -1,
      retarget: 0,
      stuck: 0,
      free: 0,
      wx: NaN,
      wz: NaN,
      body: null,
      vy: 0,
      vx: 0,
      vz: 0,
      orbit: Math.random() < 0.5 ? 1 : -1,
      orbitT: 1 + Math.random() * 3,
      blocked: 0,
      still: false,
      hist: [],
    };
    this.npcs.set(id, n);
    if (fly) this.land(n);
    return n;
  }

  /** tutorial: a harmless NPC (`hauler`, or the bulky `dummy`) that stands still on the ground at (x, z) */
  spawnTarget(x: number, z: number, type: "hauler" | "dummy" = "hauler"): Npc {
    const n = this.spawnNpc(
      NPCS.findIndex((t) => t.id === type),
      x,
      z,
    );
    n.y = this.sim.groundY(x, z);
    n.dropping = false;
    n.still = true;
    this.land(n);
    return n;
  }

  /**
   * Host handoff: carry on with the NPCs and pickups of the last snapshot. Ids are kept (the clients' views and hit
   * markers go by them); targets, cooldowns and waypoints start afresh, a pickup gets a full life.
   */
  restore(list: SnapNpc[], picks: SnapPick[]): void {
    for (const [id, idx, x, y, z, yaw, hp, flags, aim, pitch, tp, tr] of list) {
      if (!NPCS[idx]) continue;
      const n = this.spawnNpc(idx, x, z);
      this.npcs.delete(n.id);
      Object.assign(n, { id, y, yaw, aim, pitch, tp, tr, hp, dropping: !!(flags & 1) });
      this.npcs.set(id, n);
      if (!n.dropping && !n.body) this.land(n);
      else this.place(n);
      this.nextId = Math.max(this.nextId, id + 1);
    }
    for (const [id, x, y, z, kind] of picks) {
      this.pickups.set(id, { id, x, y, z, v: kind ? RAID.playerRemnant : 0, life: RAID.pickupLife, kind: kind ? 1 : 0 });
      this.nextId = Math.max(this.nextId, id + 1);
    }
  }

  /** the ground controller for this type's slope and ledge limits (one per distinct pair) */
  private groundKcc(t: NpcDef): RAPIER.KinematicCharacterController {
    const climb = t.climb ?? RAID.climb;
    const step = t.step ?? RAID.step;
    const key = `${climb}/${step}`;
    let k = this.kccs.get(key);
    if (!k) this.kccs.set(key, (k = createNpcKCC(this.sim.phys.world, climb, step)));
    return k;
  }

  /** a ground NPC driving at heading `yaw`: is there a slope or wall ahead it cannot climb? (from the terrain height) */
  private blockedAhead(n: Npc, yaw: number): boolean {
    const t = n.type;
    const len = t.half[2] * 1.5 + 5;
    const from = n.y + t.half[1] * 2 + 3;
    const climb = Math.tan(((t.climb ?? RAID.climb) * Math.PI) / 180);
    const step = t.step ?? RAID.step;
    const sx = Math.sin(yaw);
    const sz = Math.cos(yaw);
    for (const f of [0.5, 1]) {
      const rise = this.sim.groundY(n.x + sx * len * f, n.z + sz * len * f, from) - n.y;
      if (rise > step + len * f * climb) return true;
    }
    return false;
  }

  /** from now on it is a box in the world, driven by a character controller */
  private land(n: Npc): void {
    n.body = this.sim.phys.world.createCollider(RAPIER.ColliderDesc.cuboid(...n.type.half).setCollisionGroups(GROUPS_NPC));
    this.place(n);
  }

  // ------------------------------------------------------------------------ AI

  private stepNpc(n: Npc): void {
    const t = n.type;
    if (n.still) return;
    if (n.dropping) {
      n.y -= RAID.fallSpeed * DT;
      const g = this.sim.groundY(n.x, n.z);
      if (n.y <= g) {
        n.y = g;
        n.dropping = false;
        this.land(n);
      }
      return;
    }
    // pick the nearest living pilot; the ones in sight first
    const armed = !!t.def;
    const hunts = armed || !!t.suicide;
    n.retarget -= DT;
    if (hunts && n.retarget <= 0) {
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
    const m = hunts && n.target >= 0 ? this.sim.mechs.get(n.target) : undefined;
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
    if (!(m && m.alive) && (!hunts || t.move === "fly" || t.suicide)) {
      // harmless, or nobody to hunt for a flyer or a suicide NPC: drive between random points of the arena
      this.wander(n);
      want = Math.atan2(n.wx - n.x, n.wz - n.z);
      go = true;
    }
    if (t.move === "fly") this.flyStep(n, m && m.alive ? m : undefined, dist, want);
    else {
      if (n.stuck > 0) {
        // blocked: turn away and drive free for a moment
        n.stuck -= DT;
        want = n.free;
        go = true;
      }
      // terrain ahead it cannot cross: turn away now instead of running into it
      if (go && n.stuck <= 0 && !n.dropping && this.blockedAhead(n, n.yaw)) {
        n.stuck = 1.2;
        n.wx = NaN;
        n.free = wrapAngle(n.yaw + (Math.random() < 0.5 ? 1 : -1) * (0.9 + Math.random() * 0.8));
      }
      n.yaw = approachAngle(n.yaw, want, t.turn * DT);
      const turnErr = Math.abs(angleDiff(want, n.yaw));
      const step = go && turnErr < 1.0 ? t.speed * DT * (0.3 + 0.7 * Math.max(0, Math.cos(turnErr))) : 0;
      this.drive(n, Math.sin(n.yaw) * step, Math.cos(n.yaw) * step);
    }
    this.settle(n);
    if (t.suicide && this.touching(n)) {
      this.detonate(n);
      return;
    }
    if (!t.def) {
      n.aim = n.yaw;
      return;
    }
    // the turret tracks the target on its own (the hull may be steering elsewhere); without one it eases back forward.
    // Aim is a world direction; the gun's elevation limits are on its mount, so they tilt with the hull.
    const pose = this.pose(n);
    const rot = hullRot(pose);
    const piv = npcMuzzle(t, pose).piv;
    let wantAim: number;
    let wantPitch: number;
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
    } else ({ aim: wantAim, pitch: wantPitch } = npcWorldAim(pose, 0, 0, rot));
    const rate = t.turretTurn * DT * (tp ? 1 : 0.5);
    const lo = (t.pitch[0] * Math.PI) / 180;
    const hi = (t.pitch[1] * Math.PI) / 180;
    // the reachable direction nearest the wanted one: its mount pitch clamped to the limits
    const limit = (aim: number, pitch: number) => {
      const g = npcGimbal(pose, aim, pitch, rot);
      return npcWorldAim(pose, g.yaw, Math.max(lo, Math.min(hi, g.pitch)), rot);
    };
    const to = limit(wantAim, wantPitch);
    n.aim = approachAngle(n.aim, to.aim, rate);
    n.pitch += Math.max(-rate, Math.min(rate, to.pitch - n.pitch));
    // the hull tilts under the gun: keep it inside its limits
    ({ aim: n.aim, pitch: n.pitch } = limit(n.aim, n.pitch));
    // fire when the gun is on target (a target out of the gun's limits is never), from its muzzle
    n.fireCd -= DT;
    const aimErr = Math.max(Math.abs(angleDiff(wantAim, n.aim)), Math.abs(wantPitch - n.pitch));
    if (tp && dist <= t.range && aimErr < 0.05 && n.fireCd <= 0) {
      const { muzzle: o, dir: d } = npcMuzzle(t, this.pose(n));
      if (this.sim.los(o, tp)) {
        // a volley fires `burst` shots a `burstGap` apart, then the pause
        if (n.burstLeft <= 0) n.burstLeft = t.burst;
        n.burstLeft--;
        n.fireCd = n.burstLeft > 0 ? t.burstGap : t.interval * (0.9 + Math.random() * 0.2);
        this.fire(n, o, d);
      }
    }
  }

  /** pick a random point of the arena to head for, once the last one is reached (or there is none) */
  private wander(n: Npc): void {
    if (!(Math.hypot(n.wx - n.x, n.wz - n.z) > 15)) {
      const half = this.sim.map.half - 40;
      n.wx = (Math.random() * 2 - 1) * half;
      n.wz = (Math.random() * 2 - 1) * half;
    }
  }

  /**
   * A flyer moves in any direction: it closes to its standoff distance, circles its target (flipping the way now and
   * then, and when something is in its way) and keeps the hull turned to it. Its velocity eases, so it drifts a bit.
   */
  private flyStep(n: Npc, m: { st: { x: number; z: number } } | undefined, dist: number, want: number): void {
    const t = n.type;
    let vx: number;
    let vz: number;
    if (m) {
      const d = Math.max(1e-3, dist);
      const ux = (m.st.x - n.x) / d;
      const uz = (m.st.z - n.z) / d;
      const radial = Math.max(-1, Math.min(1, (d - t.hold) / 25));
      n.orbitT -= DT;
      if (n.orbitT <= 0) {
        n.orbitT = 2 + Math.random() * 3;
        n.orbit = -n.orbit;
      }
      // inside its firing range it slows (or all but stops) to shoot
      const sp = t.speed * (d <= t.range ? t.attackSpeed : 1);
      vx = (ux * radial - uz * n.orbit * 0.7) * sp;
      vz = (uz * radial + ux * n.orbit * 0.7) * sp;
    } else {
      vx = Math.sin(want) * t.speed * 0.5;
      vz = Math.cos(want) * t.speed * 0.5;
    }
    const k = Math.min(1, 2.5 * DT);
    n.vx += (vx - n.vx) * k;
    n.vz += (vz - n.vz) * k;
    n.yaw = approachAngle(n.yaw, m ? want : Math.atan2(n.vx, n.vz), t.turn * DT);
    this.drive(n, n.vx * DT, n.vz * DT);
  }

  /** a suicide NPC touching any pilot goes off */
  private touching(n: Npc): boolean {
    const hz = n.type.half[2];
    for (const m of this.sim.mechs.values()) {
      if (!m.alive) continue;
      const d = m.chassis.dims;
      if (Math.hypot(m.st.x - n.x, m.st.z - n.z) < d.radius + hz * 1.4 && n.y < m.st.y + d.height && n.y + n.type.half[1] * 2 > m.st.y) return true;
    }
    return false;
  }

  private detonate(n: Npc): void {
    const t = n.type;
    this.sim.blast([n.x, n.y + t.half[1], n.z], t.blast!);
    this.kill(n, -1);
  }

  /** put the NPC's box where the NPC is (the box's centre is half its height up) */
  private place(n: Npc): void {
    if (!n.body) return;
    n.body.setTranslation({ x: n.x, y: n.y + n.type.half[1], z: n.z });
    n.body.setRotation({ x: 0, y: Math.sin(n.yaw / 2), z: 0, w: Math.cos(n.yaw / 2) });
  }

  /**
   * Drive by (dx, dz) this tick with the character controller: it slides along walls and the hulls of others. A ground
   * vehicle climbs slopes up to RAID.climb and ledges up to RAID.step, rests on the ground with its whole box (so it
   * rolls over a hole narrower than itself instead of dropping in) and falls off an edge. A hover vehicle or flyer has no
   * steps and no gravity: a spring holds its hull `hover` metres over the highest ground under and just ahead of it.
   * Getting nowhere for a moment counts as stuck: it turns away and drives free (a flyer flips the way it circles).
   */
  private drive(n: Npc, dx: number, dz: number): void {
    const body = n.body;
    if (!body) return;
    const t = n.type;
    const ground = t.move === "ground";
    this.place(n);
    if (ground) n.vy -= GAME.gravity * DT;
    else {
      // height target: the highest ground here and half a second ahead, so it climbs a hill before it reaches it
      const ax = n.x + (dx / DT) * 0.5;
      const az = n.z + (dz / DT) * 0.5;
      // looking down from just over the hull, so under a bridge it is the ground below that counts
      const from = n.y + t.half[1] * 2 + 2;
      const target = Math.max(this.sim.groundY(n.x, n.z, from), this.sim.groundY(ax, az, from)) + t.hover;
      n.vy += ((target - n.y) * RAID.hoverSpring - n.vy * RAID.hoverDamp) * DT;
    }
    const kcc = ground ? this.groundKcc(t) : this.flyKcc;
    kcc.computeColliderMovement(body, { x: dx, y: n.vy * DT, z: dz }, undefined, Q_NPC_MOVE);
    const mv = kcc.computedMovement();
    const mx = mv.x;
    const my = mv.y;
    const mz = mv.z;
    const grounded = kcc.computedGrounded();
    // what it ran into gets shoved (reads the controller's collisions, then may reuse it: after the reads above)
    this.sim.pushFrom(kcc, body, npcMass(t.half));
    const lim = this.sim.map.half - 6;
    n.x = Math.max(-lim, Math.min(lim, n.x + mx));
    n.y += my;
    n.z = Math.max(-lim, Math.min(lim, n.z + mz));
    const kv = Math.min(1, 4 * DT);
    n.lvx += (mx / DT - n.lvx) * kv;
    n.lvz += (mz / DT - n.lvz) * kv;
    if (ground ? grounded : Math.abs(my) < Math.abs(n.vy * DT) * 0.5) n.vy = 0;
    if (n.y < -100) n.y = this.sim.groundY(n.x, n.z);
    this.place(n);
    const want = Math.hypot(dx, dz);
    n.blocked = want > 0 && Math.hypot(mx, mz) < want * 0.3 ? n.blocked + DT : 0;
    if (n.blocked > 0.25 && n.stuck <= 0) {
      n.blocked = 0;
      n.stuck = 1.2;
      n.wx = NaN;
      n.orbit = -n.orbit;
      n.free = wrapAngle(n.yaw + (Math.random() < 0.5 ? 1 : -1) * (1.2 + Math.random()));
    }
  }

  /** the NPC whose hull this is */
  byCollider(c: RAPIER.Collider): Npc | undefined {
    for (const n of this.npcs.values()) if (n.body === c) return n;
    return undefined;
  }

  /** pushed by a mech or another NPC: slide along the ground with its own controller (no gravity step, no pushing on) */
  shove(n: Npc, dx: number, dz: number): void {
    const body = n.body;
    if (!body) return;
    this.place(n);
    const kcc = n.type.move === "ground" ? this.groundKcc(n.type) : this.flyKcc;
    kcc.computeColliderMovement(body, { x: dx, y: 0, z: dz }, undefined, Q_NPC_MOVE);
    const mv = kcc.computedMovement();
    const lim = this.sim.map.half - 6;
    n.x = Math.max(-lim, Math.min(lim, n.x + mv.x));
    n.y += mv.y;
    n.z = Math.max(-lim, Math.min(lim, n.z + mv.z));
    this.place(n);
  }

  /** where it is drawn and hit: the hull on the ground (or bobbing over it), tilted; turret and gun */
  private pose(n: Npc): NpcPose {
    return { x: n.x, y: n.y + n.dy, z: n.z, yaw: n.yaw, tp: n.tp, tr: n.tr, aim: n.aim, pitch: n.pitch };
  }

  /** ground height under (x, z) looking down from `from` for `len` m; null over a hole */
  private floor(x: number, z: number, from: number, len: number): number | null {
    const hit = this.sim.phys.world.castRay(new RAPIER.Ray({ x, y: from, z }, { x: 0, y: -1, z: 0 }), len, true, undefined, Q_STATIC);
    return hit ? from - hit.timeOfImpact : null;
  }

  /**
   * The hull's attitude after it moved. A ground hull tilts to the terrain under it (pitch from front to back, roll
   * from side to side, from its four corners; a corner over a hole takes the plane of the other three, so it bridges
   * the hole), eased, then sits down on it: as low as it goes with no part of its bottom under the ground. Its
   * controller box (upright, a skin over the ground) only moves it. A hover vehicle or flyer leans into its movement
   * and bobs on its cushion. On a parachute it hangs level.
   */
  private settle(n: Npc): void {
    const t = n.type;
    const k = Math.min(1, 12 * DT);
    if (t.move !== "ground") {
      const s = Math.sin(n.yaw);
      const c = Math.cos(n.yaw);
      const fwd = n.lvx * s + n.lvz * c;
      const side = n.lvx * c - n.lvz * s;
      const fly = t.move === "fly";
      const lean = fly ? 0.012 : 0.006;
      const lim = fly ? 0.45 : 0.2;
      n.tp += (Math.max(-lim, Math.min(lim, fwd * lean)) - n.tp) * k;
      n.tr += (Math.max(-lim, Math.min(lim, -side * lean)) - n.tr) * k;
      n.dy = Math.sin(this.sim.tick * DT * (fly ? 3 : 2) + n.x) * (fly ? 0.35 : 0.12);
      return;
    }
    const [hx, hy, hz] = t.half;
    const s = Math.sin(n.yaw);
    const c = Math.cos(n.yaw);
    const from = n.y + hy * 2 + 1;
    const len = hy * 2 + 2 + (hx + hz) * 2;
    // a grid under the hull, 3 across and 5 along (+x is left, +z forward), in hull units
    const pts = GRID;
    const h = pts.map(([sx, sz]) => {
      const lx = sx * hx;
      const lz = sz * hz;
      return this.floor(n.x + c * lx + s * lz, n.z - s * lx + c * lz, from, len);
    });
    // in the air (off a ledge): nothing under it near the box
    const sink = (hx + hz) * 0.7 + 0.3;
    const air = h.every((y) => y === null || y < n.y - sink);
    let tp = n.tp;
    let tr = n.tr;
    if (air) (tp = 0), (tr = 0);
    else {
      const rest = restPlane(pts.map(([sx, sz], i) => [sx * hx, sz * hz, h[i]]), Math.tan(n.tr), -Math.tan(n.tp));
      if (rest) {
        // the plane's normal is the hull's up: (−b, 1, −c) = (−sin tr, cos tr cos tp, cos tr sin tp), scaled
        const lim = 1.2;
        tp = Math.max(-lim, Math.min(lim, Math.atan(-rest.c)));
        tr = Math.max(-lim, Math.min(lim, Math.asin(rest.b / Math.hypot(1, rest.b, rest.c))));
      }
    }
    n.tp += (tp - n.tp) * k;
    n.tr += (tr - n.tr) * k;
    if (air) {
      n.dy *= 1 - k;
      return;
    }
    // the tilted bottom's height at each sample, relative to its centre; it rests on the highest support
    const ax = Math.cos(n.tp) * Math.sin(n.tr);
    const az = -Math.sin(n.tp);
    let base = -Infinity;
    pts.forEach(([sx, sz], i) => {
      const y = h[i];
      if (y !== null) base = Math.max(base, y - (sx * hx * ax + sz * hz * az));
    });
    // never sunk deeper than the tilt can explain (something not terrain holds it up: the box's height then)
    n.dy = Math.max(-sink, Math.min(t.step ?? RAID.step, base - n.y));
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

  /** where the NPC was at `tick` (clamped to the rewind limit), between the two recorded ticks around it */
  private poseAt(n: Npc, tick: number): NpcPose {
    const h = n.hist;
    const now = this.sim.tick;
    if (h.length === 0 || tick >= now) return this.pose(n);
    const t = Math.max(now - REWIND_MAX, tick);
    for (let i = h.length - 1; i > 0; i--) {
      const b = h[i];
      const a = h[i - 1];
      if (a.tick <= t && t <= b.tick) {
        const f = b.tick === a.tick ? 0 : (t - a.tick) / (b.tick - a.tick);
        return {
          x: a.x + (b.x - a.x) * f,
          y: a.y + (b.y - a.y) * f,
          z: a.z + (b.z - a.z) * f,
          yaw: lerpAngle(a.yaw, b.yaw, f),
          aim: lerpAngle(a.aim, b.aim, f),
          pitch: a.pitch + (b.pitch - a.pitch) * f,
          tp: a.tp + (b.tp - a.tp) * f,
          tr: a.tr + (b.tr - a.tr) * f,
        };
      }
    }
    return t < h[0].tick ? h[0] : this.pose(n);
  }

  /** the NPC's hit boxes at `tick` (lag compensation): hull, and for an armed one its turret and barrel (src/sim/npcBoxes.ts) */
  private boxesOf(n: Npc, tick: number): HitBox[] {
    return npcBoxes(n.type, this.poseAt(n, tick), this.boxes);
  }

  /** nearest NPC along a ray, closer than `maxT`, with the NPCs where they were at `tick` (the shooter's view) */
  ray(o: V3, dir: V3, maxT: number, tick = this.sim.tick): { t: number; npc: Npc } | null {
    let best: { t: number; npc: Npc } | null = null;
    for (const n of this.npcs.values()) {
      for (const b of this.boxesOf(n, tick)) {
        const t = rayBox(o, dir, b, best ? best.t : maxT);
        if (t >= 0 && t < (best ? best.t : maxT)) best = { t, npc: n };
      }
    }
    return best;
  }

  /** NPCs within `r` of a point, with their distance (for splash) */
  near(p: V3, r: number, tick = this.sim.tick): { npc: Npc; d: number }[] {
    const out: { npc: Npc; d: number }[] = [];
    for (const n of this.npcs.values()) {
      let d = Infinity;
      for (const b of this.boxesOf(n, tick)) d = Math.min(d, pointBoxDist(p, b));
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
    const r = t.suicide ? t.suicide.radius * 0.7 : t.half[2] * 1.6;
    this.sim.out.push({ to: null, msg: { t: "boom", x: n.x, y: n.y + t.half[1], z: n.z, r } });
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
    return [...this.npcs.values()].map((n) => [n.id, n.idx, n.x, n.y + n.dy, n.z, n.yaw, Math.ceil(n.hp), n.dropping ? 1 : 0, n.aim, n.pitch, n.tp, n.tr]);
  }

  snapPickups(): SnapPick[] {
    return [...this.pickups.values()].map((p) => [p.id, p.x, p.y, p.z, p.kind]);
  }

  /** shared with HostSim.damage: the attacker's damage bonus applies to NPCs too */
  static bonus(attacker: { chassis: Parameters<typeof mods>[0]; weapons: Parameters<typeof mods>[1]; st: { mode: number } }): number {
    return 1 + mods(attacker.chassis, attacker.weapons, attacker.st.mode).damage;
  }
}
