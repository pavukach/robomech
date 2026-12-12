# Netcode

Code: `src/net/`, `src/sim/HostSim.ts`, `src/scenes/GameScene.ts`. **This is the spec; code must match** (see `AGENTS.md`).

## Topology

- **Star:** clients open data channels to the host only. The host's client is the source of truth.
- Each link has two channels:
  - `rel`: reliable and ordered, JSON. For the lobby, kills, hit markers, destruction, roster and match end.
  - `unrel`: unordered with no retransmits, binary (`src/net/codec.ts`). For inputs and snapshots.
- The host's own player connects through an in-memory channel that round-trips through the same codec, so it uses exactly the same code path as remote players.
- Network modes: **Metered** (WebRTC data channels, signalling by Metered, TURN relay when a direct path fails) or **Local** (`BroadcastChannel` between tabs, for development).

## Host

Runs `HostSim` at 60 Hz in a Web Worker timer, so a backgrounded tab keeps ticking. Sends a snapshot to each client at 30 Hz. Validates loadouts, input rate (a credit of 12 inputs) and NaN values.

## Wire format

| Message | Channel | Size | Rate |
|---|---|---|---|
| Snapshot (8 players) | `unrel` | ~330 B (JSON was ~800 B) | 30 Hz, ≈ 9.6 KiB/s per client |
| Inputs (3 commands) | `unrel` | 113 B | 60 Hz, ≈ 6.6 KiB/s |

- Positions are fixed-point (1 cm), angles are 16-bit.
- The **recipient's own state** (`me`) is exact float64: position, leg yaw, **torso yaw (`ty`)**, vertical speed, jump cooldown, plus every weapon's ammo, state, timers and **durability**. Reconciliation replays inputs from it, and even float32 rounding makes the character controller diverge.
- Other mechs: position, leg yaw, torso yaw, pitch, alive flag, component HP, respawn timer.
- Shot effects (`fx`) for other players' tracers and projectiles.
- **Hit markers** are not in the snapshot: they are a reliable `hm` message so a lost snapshot can't drop them.

The layout is documented at the top of `src/net/codec.ts`; change it and `protocol.ts` together.

## Client

- Sends every input tick, with the last 3 inputs repeated for redundancy. Commands are quantized the way the wire does before they are predicted, so the client simulates exactly what the host receives.
- **Predicts** its own movement, torso turning and weapons with the same deterministic code as the host (`stepMove`, `stepWeapons`).
- **Reconciles** against the host's acknowledged state, replays unacknowledged inputs, and smooths out the visual error.
- **Interpolates** other mechs in the past. The delay adapts to measured snapshot jitter (4–20 ticks: two snapshot intervals plus a margin). If snapshots run dry it extrapolates for up to 100 ms.
- Shows link RTT and whether the connection is `P2P` or `RELAY` in the HUD.
- **Deterministic spread and projectile IDs** (seeded by player, input sequence, mount and pellet) so a client's predicted shots match the host's.

## Lag compensation

Inputs carry the client's render tick. The host rewinds the other mechs' hitboxes to that tick for:

- hitscan shots,
- projectiles and splash: they use the shooter's view delay at fire time.

The rewind is capped at **0.6 s** (36 ticks; the adaptive interpolation delay tops out at 20 ticks). The host keeps 40 ticks of pose history per mech.

## Rooms

Code: `src/content/rooms.ts`, `src/core/session.ts`.

- **Public rooms** are a fixed list (Alpha, Bravo, Charlie, Delta) shown in the lobby with no network traffic.
  - The first pilot to open an empty one becomes its host.
  - If two pilots claim the same room at once, the lower peer ID keeps it and the other rejoins as a client.
  - Their settings are locked.
- **Private rooms** are custom rooms that aren't listed. Join them with a 5-character code (channel `robomech/room/<CODE>`).

## Signalling budget

The Metered free plan allows 100k `publish`/`send` calls a month and 100 concurrent connections. `subscribe` and presence are free.

- Public room hosts publish a small status on `robomech/lobby` only when it changes (at most every 3 s), as a 60 s heartbeat, and in reply to a lobby browser's query. Replies are coalesced: under ~100 messages per room-hour. The original 3 s adverts cost 1,200.
- Clients ask "who is the host" only as a fallback (the host announces itself to every joiner).
- Game traffic never touches the signalling quota. It runs over the data channels.

## Limitations

- **Host leaves = room closes.** No host migration. Players can reopen a public room and someone else becomes host.
- **The host is trusted.** No anti-cheat.
- **Snapshots aren't delta-compressed.** Each carries the full state, which is fine for 8 players.
- **Signalling stays connected during matches:** each player holds one of the 100 free concurrent connections, and a public host holds two.
- **No audio.**
