import RAPIER from "@dimforge/rapier3d-compat";
import { Euler, Quaternion } from "three";
import type { BoxDef } from "../content/maps";
import type { MapDef } from "../content/world";
import { GAME } from "../content/data";
import { MECH_SCALE, type ChassisDef } from "../content/mechs";
import { Terrain, type GroundGeo, type PieceGeo } from "./ground";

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
/** client-side NPC proxies: hit by aim rays, never block movement */
export const G_NPC = 0x8;
const groups = (member: number, filter: number) => ((member << 16) | filter) >>> 0;
export const GROUPS_STATIC = groups(G_STATIC, 0xffff);
/** client-only fragments: rest on the world, get pushed by mechs, never block them or shots */
export const GROUPS_DEBRIS = groups(G_DEBRIS, G_STATIC | G_DEBRIS | G_MECH);
export const GROUPS_MECH = groups(G_MECH, G_STATIC | G_MECH | G_DEBRIS);
export const GROUPS_NPC = groups(G_NPC, G_STATIC);
/** query filters */
export const Q_STATIC = groups(0xffff, G_STATIC);
export const Q_STATIC_MECH = groups(0xffff, G_STATIC | G_MECH | G_NPC);
/** character controller movement: mechs and the world, never debris */
export const Q_MOVE = groups(G_MECH, G_STATIC | G_MECH);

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
  map: MapDef;
  terrain: Terrain;
  /** collider handle -> piece id */
  pieceByHandle: Map<number, number>;
  pieceColliders: (RAPIER.Collider | null)[];
}

export const terrainColliders = new WeakSet<RAPIER.Collider>();

/** far enough below any ground piece (bedrock bottoms out well above this) that it is never seen */
const ABYSS = -600;

function meshCollider(world: RAPIER.World, g: PieceGeo): RAPIER.Collider {
  const desc = RAPIER.ColliderDesc.trimesh(g.pos, g.idx, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setCollisionGroups(GROUPS_STATIC).setFriction(0.8);
  return world.createCollider(desc);
}

export function createWorld(map: MapDef, destroyed: Iterable<number> = [], cuts: [number, number][] = []): PhysWorld {
  const world = new RAPIER.World({ x: 0, y: -GAME.gravity, z: 0 });
  world.timestep = 1 / 60;
  // last-resort catch-all: nothing should fall this far, since the ground bottoms out on indestructible bedrock
  world.createCollider(RAPIER.ColliderDesc.cuboid(4000, 1, 4000).setTranslation(0, ABYSS, 0).setCollisionGroups(GROUPS_STATIC));
  for (const b of map.walls) boxCollider(world, b);
  const terrain = new Terrain(map.ground, cuts);
  terrainColliders.add(meshCollider(world, terrain.geometry()));
  const pw: PhysWorld = { world, map, terrain, pieceByHandle: new Map(), pieceColliders: [] };
  const dead = new Set(destroyed);
  pw.pieceColliders = map.pieces.map((p) => {
    if (dead.has(p.id)) return null;
    const col = meshCollider(world, p.mesh ?? terrain.geometry(p.id));
    if (p.ground) terrainColliders.add(col);
    pw.pieceByHandle.set(col.handle, p.id);
    return col;
  });
  world.step(); // scene queries only see colliders once the world has stepped
  return pw;
}

export function destroyPieces(pw: PhysWorld, ids: Iterable<number>, cuts: [number, number][]) {
  const dirty = pw.terrain.apply(cuts);
  const surfaces = new Map<number, GroundGeo>();
  for (const id of new Set([...ids, ...dirty])) {
    const c = pw.pieceColliders[id];
    if (!c || (pw.map.pieces[id].ground && !dirty.has(id))) continue;
    pw.pieceByHandle.delete(c.handle);
    pw.world.removeCollider(c, false);
    pw.pieceColliders[id] = null;
    if (!dirty.has(id)) continue;
    const geo = pw.terrain.geometry(id);
    surfaces.set(id, geo);
    const col = meshCollider(pw.world, geo);
    terrainColliders.add(col);
    pw.pieceColliders[id] = col;
    pw.pieceByHandle.set(col.handle, id);
  }
  return surfaces;
}

/** the piece id a ray/shot hit, if any: the ground is ordinary pieces too, so this needs nothing special */
export function hitPiece(pw: PhysWorld, handle: number): number | undefined {
  return pw.pieceByHandle.get(handle);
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
  const k = MECH_SCALE; // tuned for 1× mechs
  const kcc = world.createCharacterController(0.05 * k);
  kcc.setUp({ x: 0, y: 1, z: 0 });
  // mechs are all-terrain: they step over ledges and climb steep hills that would stop a person
  kcc.enableAutostep(1.6 * k, 0.4 * k, false);
  kcc.enableSnapToGround(1.2 * k);
  kcc.setMaxSlopeClimbAngle((72 * Math.PI) / 180);
  kcc.setMinSlopeSlideAngle((80 * Math.PI) / 180);
  kcc.setSlideEnabled(true);
  void c;
  return kcc;
}
