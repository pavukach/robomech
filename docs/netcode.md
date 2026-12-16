# Netcode

Code: `src/net/`, `src/sim/HostSim.ts`, `src/scenes/GameScene.ts`.

## Topology

- **Star:** clients talk to the host only; the host's client is the source of truth. (Netlib also links clients to each other; those links stay unused.)
- Two channels per link:
  - `rel`: reliable, ordered, JSON. Lobby, kills, hit markers, destruction, roster, match end.
  - `unrel`: unordered, no retransmits, binary (`src/net/codec.ts`). Inputs and snapshots.
- The host's own player goes through an in-memory channel and the same codec, so it uses the same code path as remote players.
- **Network modes:** *Netlib* (default: [Poki netlib](https://github.com/poki/netlib) lobbies and signalling, WebRTC data channels, TURN relay as fallback) or *Local* (`BroadcastChannel` between tabs, for development: add `?net=local`). The *Metered* transport (`src/net/metered.ts`) is kept but not wired in.

## Host

Runs `HostSim` at a fixed tick in a Web Worker timer (a backgrounded tab keeps ticking) and sends snapshots at a lower rate. Validates loadouts, input rate and NaN values.

## Wire format

Layout is documented at the top of `src/net/codec.ts`; change it and `src/net/protocol.ts` together.

- **Input:** movement, camera yaw and pitch, the aim point, the render tick for lag compensation, and a flag byte: bits 0–4 are the **fire groups to fire this tick** (the client already resolved toggles and mouse buttons), then reload and jump.
- **Snapshot:** the recipient's own state (`me`) at full precision, since reconciliation replays inputs from it and even float32 rounding makes the character controller diverge: position, yaw, torso yaw, vertical speed, ability cooldown, the roll velocity (a rolled ball carries its speed), the ability mode and key state (packed into the grounded byte, so a toggle is not repeated while replaying), every weapon's ammo, state, timers and durability. Other mechs are quantized (positions to 2.5 cm, range ±819 m, enough for the ±400 m maps): pose, alive flag, ability mode (roll or weapon set, so models animate) and effect bits (slowed, marked, barrier up), torso and legs HP, a bitmask of offline weapons, respawn timer. Shot effects for other players' tracers and projectiles.
- **Raid state** rides in every snapshot: the NPCs (id, type, pose, HP, on-parachute flag, turret yaw in world space, gun pitch) and the pickups on the ground, plus each pilot's score. NPC shots are a third kind of effect (weapon index, origin, direction). `pts` (to one pilot: points just earned) and `boom` (an NPC exploded) are reliable. A pilot not yet in the arena (first deploy) or destroyed sends `respawn` with the preset to deploy as; the host rebuilds that mech and re-announces the roster.
- **Hit markers** are a reliable message, not in the snapshot, so a lost snapshot can't drop them. Each carries the damage credited, a kill flag, where the hit landed (rounded to 0.1 m; splash: the target's centre) and a target key (pilot id, or −1 − NPC id), for the damage numbers ([ui-design.md](ui-design.md#hud)).
- **Destruction** is reliable JSON: `destroy` carries broken ids (structure pieces and ground cells alike) and the impact point. Match init includes every destroyed id. Fragments are local ([destruction.md](destruction.md)).
- **Join** carries the bake hash; the host rejects a client whose baked maps differ, since piece ids would not match.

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

Code: `src/content/rooms.ts`, `src/core/session.ts`, `src/net/transport.ts`, `src/net/netlib.ts`.

- **One signalling connection** is opened on the title screen and kept: the lobby list, hosting and joining reuse it, so entering a room skips the handshake.
- **Each room is a netlib lobby;** the host is the lobby's leader when a player joins. Netlib picks the room code.
- **Play Online** is the main way in, and has no room to choose (`Session.quickPlay`): it reads the room list for a moment and joins the **busiest public match with room** (a custom room only if its match is already on); with none, it opens an empty fixed room (a random one, so the map varies) and hosts it.
- **Fixed public rooms** (`rooms.ts`) are entered with a single atomic *join or create* on the server, matched by room id and bake hash: the first pilot creates the lobby and hosts it, everyone after joins it. A full one gets a second lobby. **They have no lobby screen:** the host starts the match as soon as it is up and joiners are dropped into the running match.
- **Matches never stop**, in any room: when one ends, everyone sees the scores with a countdown and a `LEAVE` button, and the next match starts `nextMatch` seconds later (`data/game.json`), **on the next map** of the list (in every room, locked public ones too, so the room advert changes with it). A custom room's lobby screen is only the wait before its first match.
- **Custom rooms** (the smaller `Host` and `Join` buttons on the title) are private (join by code) or **public** (listed on the `Join` screen); that choice is made at creation. They have a lobby before the first match: the host can change map and time limit and starts it when everyone is ready.
- **The lobby list** comes from the server, filtered to the same bake hash. The host keeps its lobby's status (name, mode, map, host, in game) in the lobby's custom data, updated only on change; the player count is netlib's own.
- **Local mode** has no server: hosts broadcast adverts over `BroadcastChannel`, and a fixed room goes to whoever answers first, with a lower-id tie-break.

## Offline

Code: `public/sw.js`, `public/manifest.webmanifest`, registration in `src/main.ts` (production builds only, scoped to the base path).

- The game is installable (fullscreen, landscape). Hashed files under `assets/` (JS, CSS, `.rmap` maps) are cache-first and cached when first fetched; pages are network-first with the cached copy as fallback. Cross-origin traffic (signalling) is never touched.
- When a fresh `index.html` differs from the cached one, cached assets the new build no longer references are dropped. Bumping `VERSION` in `sw.js` drops every cache.

## Limitations

- Host leaves = room closes (no host migration).
- The host is trusted; no anti-cheat.
- Snapshots are full, not delta-compressed.
- Signalling stays connected during matches (one connection per player).
- If the host leaves, netlib elects a new leader, but the room still closes for everyone.
- No audio.

## Decisions

- **"Simplify net play: you just join an online match":** the room browser became `Play Online` (public matches have no lobby and restart on their own); creating a room and joining by code moved behind two smaller buttons. A "platoon" option was mentioned but does not exist in the game; a private room is the closest thing (friends share a code).
- **Netlib replaced Metered** for faster joins (one kept signalling connection, server-side atomic join-or-create) and a free lobby list, which made public custom rooms possible. The Metered code stays in `src/net/metered.ts`, unused.
- **The host is the lobby leader when you join**, not whoever netlib elects later: without host migration, a new leader means the room is gone.
- **Lobbies are filtered by bake hash**, so builds that would disagree on map pieces never meet. The join handshake checks it as well.
