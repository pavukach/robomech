import { npcRig, type NpcDef } from "../content/npcs";
import { dirFrom, yawRotate, type HitBox } from "./kinematics";

/** where an NPC is: hull base point, hull heading, turret heading (world) and gun elevation (up positive) */
export interface NpcPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  aim: number;
  pitch: number;
}

/**
 * The hit boxes of an NPC, the same on the host (hit tests) and the clients (aim rays): the hull box, and for an armed
 * hull the turret box (yawed with the turret, on the ring) and the barrel box (yawed and pitched with the gun). They
 * all wear the one NPC. Shared by `Raid` and `NpcRender`, so what is drawn is what is hit.
 */
export function npcBoxes(def: NpcDef, p: NpcPose, out: HitBox[] = []): HitBox[] {
  out.length = 0;
  const [, hy] = def.half;
  out.push({ comp: "torso", cx: p.x, cy: p.y + hy, cz: p.z, yaw: p.yaw, h: def.half });
  const rig = npcRig(def);
  if (!def.def || !rig) return out;
  const ring = yawRotate(rig.ring, p.yaw);
  const rx = p.x + ring[0];
  const ry = p.y + ring[1];
  const rz = p.z + ring[2];
  const tc = yawRotate(rig.turret.at, p.aim);
  out.push({ comp: "torso", cx: rx + tc[0], cy: ry + tc[1], cz: rz + tc[2], yaw: p.aim, h: rig.turret.half });
  const tr = yawRotate(rig.trunnion, p.aim);
  const d = dirFrom(p.aim, p.pitch);
  const half = rig.gun / 2;
  out.push({
    comp: "torso",
    cx: rx + tr[0] + d[0] * half,
    cy: ry + tr[1] + d[1] * half,
    cz: rz + tr[2] + d[2] * half,
    yaw: p.aim,
    pitch: p.pitch,
    h: [rig.gunHalf, rig.gunHalf, half],
  });
  return out;
}

/** the gun's pitch pivot in the world (where shots start from, along the barrel) */
export function npcTrunnion(def: NpcDef, p: NpcPose): [number, number, number] {
  const rig = npcRig(def)!;
  const a = yawRotate(rig.ring, p.yaw);
  const b = yawRotate(rig.trunnion, p.aim);
  return [p.x + a[0] + b[0], p.y + a[1] + b[1], p.z + a[2] + b[2]];
}

/** a box's rotation as a quaternion: yaw about Y, then nose-up pitch about its own X (as HitBox) */
export function boxQuat(yaw: number, pitch = 0): { x: number; y: number; z: number; w: number } {
  const cy = Math.cos(yaw / 2);
  const sy = Math.sin(yaw / 2);
  const cx = Math.cos(-pitch / 2);
  const sx = Math.sin(-pitch / 2);
  return { x: cy * sx, y: sy * cx, z: -sy * sx, w: cy * cx };
}
