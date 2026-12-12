import RAPIER from "@dimforge/rapier3d-compat";
import { Euler, Quaternion } from "three";
import type { BoxDef, MapDef } from "../content/maps";
import type { ChassisDef } from "../content/mechs";

export { RAPIER };

let ready: Promise<void> | null = null;
export function initPhysics(): Promise<void> {
  ready ??= RAPIER.init();
  return ready;
}

// collision groups: membership in high 16 bits, filter in low 16 bits
export const G_STATIC = 0x1;
export const G_DEBRIS = 0x2;
export const G_MECH = 0x4;
const groups = (member: number, filter: number) => ((member << 16) | filter) >>> 0;
export const GROUPS_STATIC = groups(G_STATIC, 0xffff);
export const GROUPS_DEBRIS = groups(G_DEBRIS, G_STATIC | G_DEBRIS);
export const GROUPS_MECH = groups(G_MECH, G_STATIC | G_MECH);
/** query filters */
export const Q_STATIC = groups(0xffff, G_STATIC);
export const Q_STATIC_MECH = groups(0xffff, G_STATIC | G_MECH);

const tmpQ = new Quaternion();
const tmpE = new Euler(0, 0, 0, "YXZ");

export function boxRotation(b: BoxDef): { x: number; y: number; z: number; w: number } {
  tmpE.set(b.rx ?? 0, b.ry ?? 0, 0, "YXZ");
  tmpQ.setFromEuler(tmpE);
  return { x: tmpQ.x, y: tmpQ.y, z: tmpQ.z, w: tmpQ.w };
}

function boxCollider(world: RAPIER.World, b: BoxDef): RAPIER.Collider {
  const desc = RAPIER.ColliderDesc.cuboid(b.hx, b.hy, b.hz)
    .setTranslation(b.x, b.y, b.z)
    .setRotation(boxRotation(b))
    .setCollisionGroups(GROUPS_STATIC)
    .setFriction(0.8);
  return world.createCollider(desc);
}

export interface PhysWorld {
  world: RAPIER.World;
  /** collider handle -> chunk id */
  chunkByHandle: Map<number, number>;
  chunkColliders: (RAPIER.Collider | null)[];
}

export function createWorld(map: MapDef, destroyed: Iterable<number> = []): PhysWorld {
  const world = new RAPIER.World({ x: 0, y: -30, z: 0 });
  world.timestep = 1 / 60;
  // ground
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(map.half + 50, 1, map.half + 50).setTranslation(0, -1, 0).setCollisionGroups(GROUPS_STATIC),
  );
  for (const b of map.statics) boxCollider(world, b);
  const dead = new Set(destroyed);
  const chunkByHandle = new Map<number, number>();
  const chunkColliders: (RAPIER.Collider | null)[] = map.chunks.map((c) => {
    if (dead.has(c.id)) return null;
    const col = boxCollider(world, c);
    chunkByHandle.set(col.handle, c.id);
    return col;
  });
  return { world, chunkByHandle, chunkColliders };
}

export function removeChunk(pw: PhysWorld, id: number): void {
  const c = pw.chunkColliders[id];
  if (!c) return;
  pw.chunkByHandle.delete(c.handle);
  pw.world.removeCollider(c, false);
  pw.chunkColliders[id] = null;
}

export function mechCapsule(c: ChassisDef) {
  const r = c.dims.radius;
  const halfH = Math.max(0.1, c.dims.height / 2 - r);
  return { r, halfH, centerY: halfH + r };
}

export function createMechCollider(world: RAPIER.World, c: ChassisDef, x: number, y: number, z: number): RAPIER.Collider {
  const cap = mechCapsule(c);
  return world.createCollider(
    RAPIER.ColliderDesc.capsule(cap.halfH, cap.r)
      .setTranslation(x, y + cap.centerY, z)
      .setCollisionGroups(GROUPS_MECH),
  );
}

export function createKCC(world: RAPIER.World, c: ChassisDef): RAPIER.KinematicCharacterController {
  const kcc = world.createCharacterController(0.05);
  kcc.setUp({ x: 0, y: 1, z: 0 });
  kcc.enableAutostep(0.9, 0.4, false);
  kcc.enableSnapToGround(0.7);
  kcc.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
  kcc.setMinSlopeSlideAngle((60 * Math.PI) / 180);
  kcc.setSlideEnabled(true);
  void c;
  return kcc;
}
