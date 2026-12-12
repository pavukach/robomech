import type { GameMode, RoomSettings } from "../net/protocol";

/**
 * Fixed public rooms. The lobby lists these without any network traffic; the first pilot to
 * enter an empty one becomes its host. Live occupancy comes from small status messages the
 * host publishes only when something changes. Custom rooms are private (join by code).
 *
 * Codes contain "-", which random private codes never do, so the two can't collide.
 */
export interface PublicRoom {
  code: string;
  name: string;
  mode: GameMode;
  map: string;
}

export const PUBLIC_ROOMS: PublicRoom[] = [
  { code: "PUB-ALPHA", name: "Alpha", mode: "ffa", map: "foundry" },
  { code: "PUB-BRAVO", name: "Bravo", mode: "ffa", map: "outpost" },
  { code: "PUB-CHARLIE", name: "Charlie", mode: "tdm", map: "foundry" },
  { code: "PUB-DELTA", name: "Delta", mode: "tdm", map: "outpost" },
];

export const PUBLIC_MAX_PLAYERS = 8;

export function publicRoomSettings(r: PublicRoom): RoomSettings {
  return {
    name: r.name,
    mode: r.mode,
    map: r.map,
    maxPlayers: PUBLIC_MAX_PLAYERS,
    public: true,
    scoreLimit: r.mode === "tdm" ? 30 : 15,
    timeLimit: 600,
  };
}
