import type { Loadout } from "../content/loadout";

export type GameMode = "ffa" | "tdm";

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
}

export interface MatchInit {
  map: string;
  mode: GameMode;
  scoreLimit: number;
  timeLimit: number;
  tick: number;
  players: PlayerInfo[];
  destroyed: number[];
  cuts: [number, number][];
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

/** snapshot mech tuple: id, x, y, z, legYaw, torsoYaw, pitch, alive, hpTorso, hpLegs, offline-weapons bitmask (bit = mount index), respawnIn */
export type SnapMech = [number, number, number, number, number, number, number, number, number, number, number, number];

/** fx: ["h", mechId, mountIdx, ex, ey, ez] hitscan tracer to end point
 *      ["p", mechId, mountIdx, seq, pellet, ox, oy, oz, dx, dy, dz] projectile spawn */
export type Fx =
  | ["h", number, number, number, number, number]
  | ["p", number, number, number, number, number, number, number, number, number, number];

export interface Snapshot {
  t: "s";
  k: number; // host tick
  a: number; // last processed input seq of recipient
  m: SnapMech[];
  me?: { x: number; y: number; z: number; ly: number; ty: number; vy: number; g: number; jc: number; w: number[][] };
  fx: Fx[];
  time: number; // seconds remaining
}

export type ClientMsg =
  | { t: "join"; name: string; loadout: Loadout; bake: string } // bake: BAKE_HASH, peers must share piece ids
  | { t: "ready"; v: boolean }
  | { t: "team"; v: 0 | 1 }
  | { t: "loadout"; loadout: Loadout }
  | { t: "chat"; text: string }
  | { t: "in"; c: InputCmd[] }
  | { t: "leave" };

export type HostMsg =
  | { t: "welcome"; you: number }
  | { t: "reject"; reason: string }
  | { t: "room"; room: RoomState }
  | { t: "chat"; from: string; text: string }
  | { t: "start"; init: MatchInit }
  | { t: "kill"; killer: number; victim: number; weapon: string; scores: ScoreEntry[]; teamScores: [number, number] }
  | { t: "destroy"; ids: number[]; cuts: [number, number][]; ox: number; oy: number; oz: number }
  | { t: "part"; mech: number; comp: string }
  | { t: "hm"; v: [number, number][] } // hit markers for recipient: [damage, killed 0/1] (reliable)
  | { t: "roster"; players: PlayerInfo[]; scores: ScoreEntry[] }
  | { t: "end"; scores: ScoreEntry[]; teamScores: [number, number]; winner: string }
  | Snapshot;

/** InputCmd.f flags. Fire group g (1..5) is bit g - 1. */
export const F_GROUPS = 31;
export const F_RELOAD = 32;
export const F_JUMP = 64;
export const groupBit = (g: number): number => 1 << (g - 1);
