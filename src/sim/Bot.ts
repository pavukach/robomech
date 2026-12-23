import type { V3 } from "../content/mechs";
import { F_JUMP, type InputCmd } from "../net/protocol";
import type { HostSim } from "./HostSim";
import { angleDiff, approachAngle } from "./kinematics";

/** Very simple practice bot: wanders, turns toward visible enemies and shoots with some inaccuracy. */
export class Bot {
  private wander: [number, number] = [0, 0];
  private wanderTimer = 0;
  private yaw = 0;
  private pitch = 0;
  private strafe = 1;
  private strafeTimer = 0;
  private burst = 0;
  private targetId = -1;
  private retarget = 0;
  /** where we were a moment ago, to notice being stuck on something */
  private mark: [number, number] = [0, 0];
  private markT = 0;
  private stuck = 0;
  /** deliberately standing off a target, so not moving is not being stuck */
  private holding = false;
  /** ability key state of the previous tick: toggles need a press, so the key is released in between */
  private abDown = false;
  /** the tutorial's bot: stays where it was put (it still turns and shoots) */
  still = false;

  constructor(private id: number) {}

  think(sim: HostSim, id: number, seq: number): InputCmd {
    const me = sim.mechView(id)!;
    const dt = 1 / 60;
    const cmd: InputCmd = { s: seq, mx: 0, mz: 0, y: this.yaw, p: this.pitch, f: 0, a: [0, 0, 0], rt: sim.tick };
    if (!me.alive) return cmd;
    const eye: V3 = [me.st.x, me.st.y + me.chassis.dims.torsoY, me.st.z];

    // target selection
    this.retarget -= dt;
    if (this.retarget <= 0) {
      this.retarget = 0.5;
      this.targetId = -1;
      let best = 300;
      for (const o of sim.allMechs()) {
        if (o.info.id === id || !o.alive) continue;
        if (sim.cfg.mode === "tdm" && o.info.team === me.info.team) continue;
        const tp: V3 = [o.st.x, o.st.y + o.chassis.dims.torsoY, o.st.z];
        const d = Math.hypot(tp[0] - eye[0], tp[1] - eye[1], tp[2] - eye[2]);
        if (d < best && sim.los(eye, tp)) {
          best = d;
          this.targetId = o.info.id;
        }
      }
      // raid: the NPC tanks are targets too (their ids are negative)
      for (const n of sim.raid?.npcs.values() ?? []) {
        const tp: V3 = [n.x, n.y + n.type.half[1], n.z];
        const d = Math.hypot(tp[0] - eye[0], tp[1] - eye[1], tp[2] - eye[2]);
        if (d < best && sim.los(eye, tp)) {
          best = d;
          this.targetId = -n.id;
        }
      }
    }
    // the target as a point: a pilot's torso, or an NPC's hull
    let t: { alive: boolean; p: V3 } | null = null;
    if (this.targetId > 0 || (this.targetId === 0 && sim.mechView(0))) {
      const m = sim.mechView(this.targetId);
      if (m) t = { alive: m.alive, p: [m.st.x, m.st.y + m.chassis.dims.torsoY * 0.9, m.st.z] };
    } else if (this.targetId < 0) {
      const n = sim.raid?.npcs.get(-this.targetId);
      if (n) t = { alive: true, p: [n.x, n.y + n.type.half[1], n.z] };
    }

    // stuck on a wall, a tree or a ledge: change direction for a while, and jump if this chassis can
    this.markT += dt;
    if (this.markT >= 1.2) {
      const moved = Math.hypot(me.st.x - this.mark[0], me.st.z - this.mark[1]);
      this.mark = [me.st.x, me.st.z];
      this.markT = 0;
      if (moved < 2 && !this.holding) {
        this.stuck = 1.5;
        this.strafe = -this.strafe;
        this.wanderTimer = 0;
      }
    }
    this.stuck = Math.max(0, this.stuck - dt);
    const ab = me.chassis.ability?.id;
    // jump and dash get the bot out of trouble; roll and swap are toggles decided below
    let press = this.stuck > 0 && (ab === "jump" || ab === "dash");

    let desiredYaw = this.yaw;
    let moveX = 0;
    let moveZ = 0;
    if (t && t.alive) {
      const tp: V3 = t.p;
      const dx = tp[0] - eye[0];
      const dz = tp[2] - eye[2];
      const dist = Math.hypot(dx, dz);
      desiredYaw = Math.atan2(dx, dz);
      const desiredPitch = Math.atan2(tp[1] - eye[1], dist);
      this.pitch += (desiredPitch - this.pitch) * 0.1;
      // strafe around target
      this.strafeTimer -= dt;
      if (this.strafeTimer <= 0) {
        this.strafe = Math.random() < 0.5 ? -1 : 1;
        this.strafeTimer = 1 + Math.random() * 2;
      }
      moveX = this.strafe;
      moveZ = dist > 110 ? 1 : dist < 55 ? -0.6 : 0;
      this.holding = moveZ === 0 && !this.stuck;
      const err = Math.abs(angleDiff(desiredYaw, me.torsoYaw)); // fire once the torso has caught up
      this.burst -= dt;
      if (this.burst < -1.2) this.burst = 0.6 + Math.random() * 1.5;
      if (err < 0.15 && this.burst > 0) cmd.f |= Math.random() < 0.85 ? 1 : 3;
      const noise = 0.035 * dist;
      cmd.a = [tp[0] + (Math.random() - 0.5) * noise, tp[1] + (Math.random() - 0.5) * noise, tp[2] + (Math.random() - 0.5) * noise];
    } else {
      this.holding = false;
      this.wanderTimer -= dt;
      const wx = this.wander[0] - me.st.x;
      const wz = this.wander[1] - me.st.z;
      if (this.wanderTimer <= 0 || Math.hypot(wx, wz) < 15) {
        const h = sim.map.half - 40;
        this.wander = [(Math.random() * 2 - 1) * h, (Math.random() * 2 - 1) * h];
        this.wanderTimer = 6 + Math.random() * 6;
      }
      desiredYaw = Math.atan2(wx, wz);
      this.pitch *= 0.95;
      moveZ = 1;
      const f: V3 = [Math.sin(this.yaw), 0, Math.cos(this.yaw)];
      cmd.a = [eye[0] + f[0] * 250, eye[1], eye[2] + f[2] * 250];
    }
    // roll: a ball while travelling without a target, unrolled to fight. swap: set 0 is the close-range set, set 1 the long one.
    const mode = me.st.mode;
    if (ab === "roll") {
      const want = t && t.alive ? 0 : 1;
      if (mode !== want && me.st.jumpCd <= 0) press = true;
    } else if (ab === "swap" && t && t.alive) {
      const dist = Math.hypot(t.p[0] - me.st.x, t.p[2] - me.st.z);
      const want = dist > 130 ? 1 : dist < 90 ? 0 : mode;
      if (mode !== want && me.st.jumpCd <= 0) press = true;
    }
    if (ab === "dash" && t && t.alive && me.st.jumpCd <= 0) press = true; // dash around the target
    if (press && !(this.abDown && (ab === "roll" || ab === "swap"))) cmd.f |= F_JUMP;
    this.abDown = press;
    this.yaw = approachAngle(this.yaw, desiredYaw, 3 * dt);
    cmd.y = this.yaw;
    cmd.p = this.pitch;
    cmd.mx = moveX;
    cmd.mz = moveZ;
    if (this.still) {
      cmd.mx = 0;
      cmd.mz = 0;
      cmd.f &= ~F_JUMP;
    }
    void this.id;
    return cmd;
  }
}
