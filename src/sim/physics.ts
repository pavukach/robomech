import type RapierNS from "@dimforge/rapier3d-compat";
import { Euler, Quaternion } from "three";
import type { BoxDef } from "../content/maps";
import type { MapDef } from "../content/world";
import { GAME } from "../content/data";
import { MECH_SCALE, type ChassisDef } from "../content/mechs";
import { Terrain, type GroundGeo, type PieceGeo } from "./ground";

/**
 * The physics engine (WebAssembly, megabytes): its own chunk, fetched by `initPhysics` and not at startup, so the
 * title screen shows without it. A live binding: set once `initPhysics` resolves; every user awaits that first
 * (the lobby, practice and the host do).
 */
export let RAPIER: typeof RapierNS = undefined as unknown as typeof RapierNS;
/** the engine's types, usable before it loads */
// eslint-disable-next-line @typescript-eslint/no-namespace
export declare namespace RAPIER {
  type World = RapierNS.World;
  type Collider = RapierNS.Collider;
  type ColliderDesc = RapierNS.ColliderDesc;
  type KinematicCharacterController = RapierNS.KinematicCharacterController;
  type Ray = RapierNS.Ray;
}

let ready: Promise<void> | null = null;
export function initPhysics(): Promise<void> {
  ready ??= import("@dimforge/rapier3d-compat").then(async (m) => {
    await m.default.init();
    RAPIER = m.default;
    if (import.meta.env.DEV) (globalThis as { __rapier?: unknown }).__rapier = m.default; // for console benchmarks
  });
  return ready;
}

// collision groups: membership in high 16 bits, filter in low 16 bits
export const G_STATIC = 0x1;
export const G_MECH = 0x4;
/** NPC hulls: solid to everyone. On the host they drive with a character controller and push and are pushed (HostSim.push);
 * on a client they stand where the NPC is drawn, so the predicted mech is blocked by (or steps onto) them too. */
export const G_NPC = 0x8;
/** an NPC's turret and barrel: hit by shots and aim rays, never in anyone's way (the host moves only the hull) */
export const G_NPC_PART = 0x10;
const groups = (member: number, filter: number) => ((member << 16) | filter) >>> 0;
export const GROUPS_STATIC = groups(G_STATIC, 0xffff);
export const GROUPS_MECH = groups(G_MECH, G_STATIC | G_MECH | G_NPC);
export const GROUPS_NPC = groups(G_NPC, G_STATIC | G_MECH | G_NPC);
export const GROUPS_NPC_PART = groups(G_NPC_PART, G_STATIC);
/** query filters */
export const Q_STATIC = groups(0xffff, G_STATIC);
export const Q_STATIC_MECH = groups(0xffff, G_STATIC | G_MECH | G_NPC | G_NPC_PART);
/** character controller movement: mechs against the world, each other and NPC hulls (low ones are stepped onto) */
export const Q_MOVE = groups(G_MECH, G_STATIC | G_MECH | G_NPC);
/** NPC movement: against the world, mechs and other NPCs */
export const Q_NPC_MOVE = groups(G_NPC, G_STATIC | G_MECH | G_NPC);

/** one controller for every NPC (it holds only settings): ground vehicles, so gentler slopes and steps than a mech */
export function createNpcKCC(world: RAPIER.World, climbDeg: number, step: number): RAPIER.KinematicCharacterController {
  const kcc = world.createCharacterController(0.1);
  kcc.setUp({ x: 0, y: 1, z: 0 });
  kcc.enableAutostep(step, step, false);
  kcc.enableSnapToGround(step);
  kcc.setMaxSlopeClimbAngle((climbDeg * Math.PI) / 180);
  kcc.setMinSlopeSlideAngle(((climbDeg + 10) * Math.PI) / 180);
  kcc.setSlideEnabled(true);
  return kcc;
}

/** hover vehicles and flyers: no steps and no snapping to the ground, they slide along whatever they hit (their height is a spring, Raid.ts) */
export function createFlyKCC(world: RAPIER.World): RAPIER.KinematicCharacterController {
  const kcc = world.createCharacterController(0.1);
  kcc.setUp({ x: 0, y: 1, z: 0 });
  kcc.setSlideEnabled(true);
  return kcc;
}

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

/**
 * One physics step. `world.step()` in this rapier build also re-syncs its JS wrappers with every collider after the
 * step (for soft bodies the engine may split off), a JS-to-WebAssembly call per collider: with ~13k static pieces that
 * was most of the step. Nothing here creates soft bodies or engine-made colliders, so the pipeline step alone is
 * enough; colliders we add or remove ourselves are tracked by `createCollider` / `removeCollider` as usual.
 */
export function stepWorld(w: RAPIER.World) {
  w.physicsPipeline.step(w.gravity, w.integrationParameters, w.islands, w.broadPhase, w.narrowPhase, w.bodies, w.colliders, w.softBodies, w.impulseJoints, w.multibodyJoints, w.ccdSolver);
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

function meshCollider(world: RAPIER.World, g: PieceGeo): RAPIER.Collider | null {
  if (!g.idx.length) return null;
  const desc = RAPIER.ColliderDesc.trimesh(g.pos, g.idx, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setCollisionGroups(GROUPS_STATIC).setFriction(0.8);
  return world.createCollider(desc);
}

export function createWorld(map: MapDef, destroyed: Iterable<number> = []): PhysWorld {
  const world = new RAPIER.World({ x: 0, y: -GAME.gravity, z: 0 });
  world.timestep = 1 / 60;
  // last-resort catch-all: nothing should fall this far, since the ground bottoms out on indestructible bedrock
  world.createCollider(RAPIER.ColliderDesc.cuboid(4000, 1, 4000).setTranslation(0, ABYSS, 0).setCollisionGroups(GROUPS_STATIC));
  for (const b of map.walls) boxCollider(world, b);
  const dead = new Set(destroyed);
  const terrain = new Terrain(map.ground, dead);
  terrainColliders.add(meshCollider(world, terrain.geometry())!);
  const pw: PhysWorld = { world, map, terrain, pieceByHandle: new Map(), pieceColliders: [] };
  pw.pieceColliders = map.pieces.map((p) => {
    if (dead.has(p.id) && !p.ground) return null;
    const col = meshCollider(world, p.mesh ?? terrain.geometry(p.id));
    if (!col) return null;
    if (p.ground) terrainColliders.add(col);
    if (!dead.has(p.id)) pw.pieceByHandle.set(col.handle, p.id); // a broken cell's floor is bedrock: no piece
    return col;
  });
  stepWorld(world); // scene queries only see colliders once the world has stepped
  return pw;
}

/**
 * Remove broken pieces. A broken ground cell leaves its bedrock floor, and its standing neighbours rebuild to show
 * the faces it covered; returns those new ground shapes by piece id.
 */
export function destroyPieces(pw: PhysWorld, ids: Iterable<number>) {
  const list = [...ids];
  const dirty = pw.terrain.remove(list);
  const surfaces = new Map<number, GroundGeo>();
  for (const id of new Set([...list, ...dirty])) {
    const c = pw.pieceColliders[id];
    if (c) {
      pw.pieceByHandle.delete(c.handle);
      pw.world.removeCollider(c, false);
      pw.pieceColliders[id] = null;
    }
    if (!dirty.has(id)) continue;
    const geo = pw.terrain.geometry(id);
    surfaces.set(id, geo);
    const col = meshCollider(pw.world, geo);
    if (!col) continue;
    terrainColliders.add(col);
    pw.pieceColliders[id] = col;
    if (!list.includes(id)) pw.pieceByHandle.set(col.handle, id);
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

/** push weights: a mech by its capsule's volume, an NPC by its hull box's (only their ratio matters) */
export function mechMass(c: ChassisDef): number {
  const r = c.dims.radius;
  return Math.PI * r * r * c.dims.height;
}
export function npcMass(half: readonly number[]): number {
  return 8 * half[0] * half[1] * half[2];
}
