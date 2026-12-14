import type { GameMode, RoomSettings } from "../net/protocol";
import { RAID } from "./npcs";

/**
 * Fixed public rooms: always listed in the lobby, settings locked. The first pilot to enter an
 * empty one becomes its host. Custom rooms are listed too when their host makes them public.
 *
 * `code` identifies the room (netlib gives the live lobby its own code). In local mode it is the
 * room code itself; it contains "-", which random codes never do, so the two can't collide.
 */
export interface PublicRoom {
  code: string;
  name: string;
  mode: GameMode;
  map: string;
}

export const PUBLIC_ROOMS: PublicRoom[] = [
  { code: "PUB-ALPHA", name: "Alpha", mode: "raid", map: "highlands" },
  { code: "PUB-BRAVO", name: "Bravo", mode: "raid", map: "badlands" },
  { code: "PUB-CHARLIE", name: "Charlie", mode: "raid", map: "highlands" },
  { code: "PUB-DELTA", name: "Delta", mode: "raid", map: "badlands" },
];

export const PUBLIC_MAX_PLAYERS = 8;

export function publicRoomSettings(r: PublicRoom): RoomSettings {
  return {
    name: r.name,
    mode: r.mode,
    map: r.map,
    maxPlayers: PUBLIC_MAX_PLAYERS,
    public: true,
    fixed: r.code,
    scoreLimit: 0,
    timeLimit: RAID.duration,
  };
}
