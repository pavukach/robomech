# Netcode

Code: `src/net/`, `src/sim/HostSim.ts`, `src/scenes/GameScene.ts`.

## Topology

- **Star:** clients connect to the host only; the host's client is the source of truth.
- Two channels per link:
  - `rel`: reliable, ordered, JSON. Lobby, kills, hit markers, destruction, roster, match end.
  - `unrel`: unordered, no retransmits, binary (`src/net/codec.ts`). Inputs and snapshots.
- The host's own player goes through an in-memory channel and the same codec, so it uses the same code path as remote players.
- **Network modes:** *Metered* (WebRTC data channels, signalling by Metered, TURN relay as fallback) or *Local* (`BroadcastChannel` between tabs, for development: add `?net=local`).

## Host

Runs `HostSim` at a fixed tick in a Web Worker timer (a backgrounded tab keeps ticking) and sends snapshots at a lower rate. Validates loadouts, input rate and NaN values.

## Wire format

Layout is documented at the top of `src/net/codec.ts`; change it and `src/net/protocol.ts` together.

- **Input:** movement, camera yaw and pitch, the aim point, the render tick for lag compensation, and a flag byte: bits 0–4 are the **fire groups to fire this tick** (the client already resolved toggles and mouse buttons), then reload and jump.
- **Snapshot:** the recipient's own state (`me`) at full precision, since reconciliation replays inputs from it and even float32 rounding makes the character controller diverge: position, yaw, torso yaw, vertical speed, jump cooldown, every weapon's ammo, state, timers and durability. Other mechs are quantized: pose, alive flag, torso and legs HP, a bitmask of offline weapons, respawn timer. Shot effects for other players' tracers and projectiles.
- **Hit markers** are a reliable message, not in the snapshot, so a lost snapshot can't drop them.

## Client

- Sends every input tick, repeating the last few inputs for redundancy. Commands are quantized as the wire does *before* prediction, so the client simulates exactly what the host receives.
- **Predicts** movement, torso turning and weapons with the same deterministic code as the host.
- **Reconciles** against the host's acknowledged state, replays unacknowledged inputs, smooths the visual error.
- **Interpolates** other mechs in the past; the delay adapts to snapshot jitter, and it extrapolates briefly if snapshots run dry.
- Shows link RTT and `P2P` or `RELAY`.
- Spread and projectile IDs are seeded by player, input sequence, mount and pellet, so predicted shots match the host's.

## Lag compensation

Inputs carry the client's render tick. The host rewinds the other mechs' hitboxes to it for hitscan, projectiles and splash (projectiles use the shooter's view delay at fire time). The rewind is capped (`rewindMaxTicks` in `data/game.json`), and the host keeps slightly more history than that.

## Rooms and signalling

Code: `src/content/rooms.ts`, `src/core/session.ts`.

- **Public rooms** are a fixed list shown in the lobby with no network traffic. The first pilot to open an empty one hosts it; if two claim it at once, the lower peer ID keeps it.
- **Private rooms** are unlisted; join by a 5-character code.
- **The signalling quota is the constraint** (Metered free plan: monthly message cap and a concurrent connection cap). Hence:
  - Joining a public room first looks for a host; with none, the pilot hosts, and the status connection and the room join start in parallel.
  - Public hosts publish status only when it changes, as a slow heartbeat, and in reply to a lobby query. Replies are coalesced.
  - Clients ask "who is the host" only as a fallback.
  - Game traffic never touches the quota; it runs over the data channels.

## Limitations

- Host leaves = room closes (no host migration).
- The host is trusted; no anti-cheat.
- Snapshots are full, not delta-compressed.
- Signalling stays connected during matches (one connection per player, two for a public host).
- No audio.
