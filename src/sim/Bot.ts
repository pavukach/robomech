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
      let best = 240;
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
    }
    const t = this.targetId >= 0 ? sim.mechView(this.targetId) : null;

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
    if (this.stuck > 0) cmd.f |= F_JUMP;

    let desiredYaw = this.yaw;
    let moveX = 0;
    let moveZ = 0;
    if (t && t.alive) {
      const tp: V3 = [t.st.x, t.st.y + t.chassis.dims.torsoY * 0.9, t.st.z];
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
    this.yaw = approachAngle(this.yaw, desiredYaw, 3 * dt);
    cmd.y = this.yaw;
    cmd.p = this.pitch;
    cmd.mx = moveX;
    cmd.mz = moveZ;
    void this.id;
    return cmd;
  }
}
