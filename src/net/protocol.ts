import type { Loadout } from "../content/loadout";

export type GameMode = "ffa" | "tdm" | "raid";

export interface RoomSettings {
  name: string;
  mode: GameMode;
  map: string;
  maxPlayers: number;
  /** listed in the lobby browser */
  public: boolean;
  /** id of the fixed public room (content/rooms.ts) this is; its settings are locked */
  fixed?: string;
  scoreLimit: number;
  timeLimit: number; // seconds
}

export interface PlayerInfo {
  id: number;
  name: string;
  team: 0 | 1;
  ready: boolean;
  loadout: Loadout;
  host: boolean;
  bot?: boolean;
}

export interface RoomState {
  code: string;
  settings: RoomSettings;
  players: PlayerInfo[];
  phase: "lobby" | "game";
}

export interface ScoreEntry {
  id: number;
  kills: number;
  deaths: number;
  /** total damage dealt this match (the actual HP/durability removed, not raw hit damage) */
  damage: number;
  /** raid mode: points from NPC kills, player kills and picked-up scrap */
  score: number;
}

export interface MatchInit {
  map: string;
  mode: GameMode;
  scoreLimit: number;
  timeLimit: number;
  tick: number;
  players: PlayerInfo[];
  destroyed: number[];
  scores: ScoreEntry[];
  you: number;
}

/** One fixed-step input. */
export interface InputCmd {
  s: number; // sequence
  mx: number; // strafe right (-1..1), camera relative
  mz: number; // forward (-1..1)
  y: number; // torso yaw (= camera yaw)
  p: number; // pitch
  f: number; // input flags: bits 0..4 = fire groups 1..5 (see F_* below)
  a: [number, number, number]; // aim point
  rt: number; // client's render tick (for hit rewind)
}

/** snapshot mech tuple: id, x, y, z, legYaw, torsoYaw, pitch, flags (bit 0 alive, 1 ability mode, 2 slowed, 3 marked, 4 barrier up, 5 self-repair charging or under way, 6 ability burst (turbo switching, dashing, jump takeoff), 7 self-repair under way), hpTorso, hpLegs, offline-weapons bitmask (bit = mount index), respawnIn, score */
export type SnapMech = [number, number, number, number, number, number, number, number, number, number, number, number, number];

/** fx: ["h", mechId, mountIdx, ex, ey, ez] hitscan tracer to end point
 *      ["p", mechId, mountIdx, seq, pellet, ox, oy, oz, dx, dy, dz] projectile spawn
 *      ["p", ..., dz, targetKey, climbTo] a lock-on missile: the target it homes on (pilot id, or -1 - NPC id) and the height it climbs to */
export type Fx =
  | ["n", number, number, number, number, number, number, number, number] // NPC shot: weapon index, npc id, origin, dir
  | ["h", number, number, number, number, number]
  | ["p", number, number, number, number, number, number, number, number, number, number]
  | ["p", number, number, number, number, number, number, number, number, number, number, number, number];

/** NPC: id, type index, x, y, z (the hull's base, as drawn), yaw, hp, flags (bit 0 = still on its parachute), gun yaw and
 *  pitch (world, rad, up positive), hull tilt (nose down, left side up) */
export type SnapNpc = [number, number, number, number, number, number, number, number, number, number, number, number];
/** scrap pickup: id, x, y, z, kind (0 scrap, 1 a destroyed pilot's remnant) */
export type SnapPick = [number, number, number, number, number];

export interface Snapshot {
  t: "s";
  k: number; // host tick
  a: number; // last processed input seq of recipient
  m: SnapMech[];
  me?: { x: number; y: number; z: number; ly: number; ty: number; vy: number; g: number /* bit 0 grounded, bit 1 ability key held, bit 2 ability mode */; jc: number; sl: number; /* self-repair progress, s */ rp: number; /* ball roll velocity */ rx: number; rz: number; /* lock-on: target key, seconds built up, distance to it */ lk: number; lp: number; ld: number; w: number[][] };
  fx: Fx[];
  npc: SnapNpc[];
  pk: SnapPick[];
  time: number; // seconds remaining
}

/** back after a host handoff: the pilot id it had, the last input the old host applied, and its own full state */
export interface Resume {
  id: number;
  seq: number;
  me?: Snapshot["me"];
}

export type ClientMsg =
  | { t: "join"; name: string; loadout: Loadout; bake: string; resume?: Resume } // bake: BAKE_HASH, peers must share piece ids
  | { t: "ready"; v: boolean }
  | { t: "team"; v: 0 | 1 }
  | { t: "loadout"; loadout: Loadout }
  | { t: "chat"; text: string }
  | { t: "in"; c: InputCmd[] }
  | { t: "respawn"; loadout: Loadout } // first deploy, or after the timer: spawn (again), with this loadout
  | { t: "leave" };

export type HostMsg =
  | { t: "welcome"; you: number }
  | { t: "reject"; reason: string }
  | { t: "room"; room: RoomState }
  | { t: "chat"; from: string; text: string }
  | { t: "start"; init: MatchInit }
  | { t: "kill"; killer: number; victim: number; weapon: string; scores: ScoreEntry[]; teamScores: [number, number] }
  | { t: "destroy"; ids: number[]; ox: number; oy: number; oz: number }
  | { t: "part"; mech: number; comp: string }
  | { t: "pts"; v: number; what: string } // to one player: points just earned (v 0: just the label)
  | { t: "boom"; x: number; y: number; z: number; r: number } // an NPC blew up
  | { t: "hm"; v: HitMark[] } // hit markers for recipient (reliable)
  | { t: "roster"; players: PlayerInfo[]; scores: ScoreEntry[] }
  | { t: "end"; scores: ScoreEntry[]; teamScores: [number, number]; winner: string }
  | Snapshot;

/** a hit marker: damage credited, killed 0/1, where it landed (world, rounded to 0.1 m), target key (pilot id, or -1 - NPC id) */
export type HitMark = [number, number, number, number, number, number];

/** InputCmd.f flags. Fire group g (1..5) is bit g - 1. */
export const F_GROUPS = 31;
export const F_RELOAD = 32;
export const F_JUMP = 64;
/** self-repair key held (H) */
export const F_REPAIR = 128;
export const groupBit = (g: number): number => 1 << (g - 1);
