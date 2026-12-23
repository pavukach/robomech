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

## Traffic principles

The host's upload is the scarce resource (it sends to everyone), so the protocol is built to send as little as possible:

1. **Binary for anything that repeats.** Snapshots, inputs, hit markers, destruction, explosions and match start are binary. Only rare lobby and roster messages stay JSON.
2. **Say a thing once.** What never changes for an entity (an NPC's type) is sent when it appears, not in every snapshot. What changes seldom (HP, score, flags) travels only when it changes.
3. **Send changes, not state.** Snapshots are deltas against the last snapshot the client acknowledged; an unchanged entity costs nothing, an unchanged field of a changed entity costs one mask bit. A full snapshot is the fallback (join, loss, a keyframe every few seconds), so a lost packet never needs a resend.
4. **Quantize to what can be seen,** except where the receiver must reproduce the host exactly (the recipient's own `me` state).
5. **Build once, send to many.** Everything that is the same for every recipient is built and quantized once per snapshot; per recipient there is only `me`, shots they did not fire, and the delta.
6. **Don't repeat inputs that carry nothing new:** commands are delta-coded against the previous one.

Anything new on the wire follows these: a binary layout in `codec.ts`, nothing per-snapshot that could be sent once, and a field that is mostly unchanged goes into a mask group.

## Wire format

Layout is documented at the top of `src/net/codec.ts` (`snapshot.ts` for the snapshot deltas); change it and `src/net/protocol.ts` together.

- **Input:** a message holds the last few consecutive commands (redundancy against loss), each delta-coded against the one before: movement axes, camera yaw and pitch, the aim point, the render tick for lag compensation, and a flag byte: bits 0–4 are the **fire groups to fire this tick** (the client already resolved toggles and mouse buttons), then reload, jump and self-repair (H held). Quantized more coarsely than floats (axes 1/127, angles 1e-4 rad, aim 1/16 m), identically on both sides (`quantizeCmd`). The message also carries the **ack**: the newest snapshot tick the client has decoded.
- **Snapshot:** a header (tick, the baseline tick it is relative to or 0 for a full one, the recipient's last applied input, time left), then the tables, then `me`, then shot effects.
  - **Tables** (mechs, NPCs, pickups): ids removed since the baseline, then per changed entity its id, a bit mask of changed **groups** (position, angles, HP, ...) and those groups only. A new entity has every group. Positions are quantized to 2.5 cm (range ±819 m, enough for the ±400 m maps). Mechs: pose, alive flag, ability mode (roll or weapon set, so models animate) and effect bits (slowed, marked, barrier up, self-repair charging or under way, self-repair under way, ability at work: turbo switching, dashing, jump takeoff), torso and legs HP, a bitmask of offline weapons, respawn timer, score. NPCs: type (only when new), pose (the hull's base as drawn, heading and tilt), HP, on-parachute flag, gun yaw and pitch in world space. Pickups: position and kind.
  - **`me`**, the recipient's own state, is exact (f64), since reconciliation replays inputs from it and even float32 rounding makes the character controller diverge: position, yaw, torso yaw, vertical speed, ability cooldown, slow and self-repair timers, the roll velocity (a rolled ball carries its speed), the lock-on (target, seconds built up, distance: the host decides it, the client's launchers fire by it), the ability mode and key state (packed into the grounded byte, so a toggle is not repeated while replaying). It is still a delta: only the fields that changed since the baseline, and only the weapons whose ammo, state, timers or durability changed. A weapon's time since firing is capped at the longest refill delay, since nothing reads it beyond that.
  - **Shot effects** for other players' tracers and projectiles (pellets of one shot share their origin; a missile also carries its target and the height it climbs to, and every client steers it by the same rules, `src/sim/lock.ts`), and NPC shots (weapon index, origin, direction). They are events: not baselined, sent once. A client holds an NPC shot until its render timeline reaches the shot's tick, so it leaves the gun where that is drawn, then flies it at up to 2.5× speed until it is where the host's shell is.
  - **Baseline and ack.** The host keeps the last snapshots it sent to each client and the client the last it decoded. The ack tells the host which one the client holds; the host diffs against it. With no ack (join, a lost baseline, a new match) or a stale one the snapshot is full, and one is forced every few seconds so any drift heals. A client that cannot decode a delta acks 0, which means "send a full one".
  - Decoded snapshots are complete (every entity), and an unchanged entity's tuple is the same object as in the previous snapshot: **tuples are immutable**.
- **Raid state** rides in the snapshot's tables, plus each pilot's score. `pts` (to one pilot: points just earned) is reliable JSON. A pilot not yet in the arena (first deploy) or destroyed sends `respawn` with the preset to deploy as; the host rebuilds that mech and re-announces the roster.
- **Loadouts** (join, lobby, `respawn`, roster) carry an optional `skin`, what the mech wears ([cosmetics.md](cosmetics.md)): reliable JSON, sent only with the loadout.
- **Hit markers** are a reliable binary message, not in the snapshot, so a lost snapshot can't drop them. Each carries the damage credited, a kill flag, where the hit landed (rounded to 0.1 m; splash: the target's centre) and a target key (pilot id, or −1 − NPC id), for the damage numbers ([ui-design.md](ui-design.md#hud)).
- **Destruction** is reliable binary: `destroy` carries broken ids (structure pieces and ground cells alike, delta-coded) and the impact point; `boom` (an NPC exploded) a position and radius. Match init includes every destroyed id (delta-coded, ahead of the JSON for the rest of the init). Fragments are local ([destruction.md](destruction.md)).
- **Join** carries the bake hash; the host rejects a client whose baked maps differ, since piece ids would not match. After a host handoff it also carries `resume` (old pilot id, last applied input, own `me` state; see [Host handoff](#host-handoff)).

## Client

- Sends every input tick, repeating the last few inputs for redundancy. Commands are quantized as the wire does *before* prediction, so the client simulates exactly what the host receives.
- **Predicts** movement, torso turning and weapons with the same deterministic code as the host.
- **Reconciles** against the host's acknowledged state, replays unacknowledged inputs, smooths the visual error.
- **Interpolates** other mechs in the past; the delay adapts to snapshot jitter, and it extrapolates briefly if snapshots run dry.
- Shows link RTT and `P2P` or `RELAY`.
- Spread and projectile IDs are seeded by player, input sequence, mount and pellet, so predicted shots match the host's.

## Lag compensation

Inputs carry the client's render tick. The host rewinds the other mechs' hitboxes to it for hitscan, projectiles and splash (projectiles use the shooter's view delay at fire time). The rewind is capped (`rewindMaxTicks` in `data/game.json`), and the host keeps slightly more history than that.

**NPCs are rewound too**, so a client is not worse off than the host against the machines: the host keeps each NPC's pose (position, hull, turret, gun) per tick and tests a pilot's hitscan, projectiles and splash against the NPCs where they were at that pilot's render tick. Clients draw the NPCs on the **same delayed, interpolated timeline** as the other mechs, so what is drawn is what the host tests. NPC shots are not rewound: they hit where the pilot really is on the host.

## Rooms and signalling

Code: `src/content/rooms.ts`, `src/core/session.ts`, `src/net/transport.ts`, `src/net/netlib.ts`.

- **One signalling connection** is opened on the title screen and kept: the lobby list, hosting and joining reuse it, so entering a room skips the handshake.
- **Each room is a netlib lobby;** the host is the lobby's leader when a player joins. Netlib picks the room code.
- **Play Online** is the main way in, and has no room to choose (`Session.quickPlay`): it reads the room list for a moment and joins the **busiest public match with room** (a custom room only if its match is already on); with none, it opens an empty fixed room (a random one, so the map varies) and hosts it.
- **Fixed public rooms** (`rooms.ts`) are entered with a single atomic *join or create* on the server, matched by room id and bake hash: the first pilot creates the lobby and hosts it, everyone after joins it. A full one gets a second lobby. **They have no lobby screen:** the host starts the match as soon as it is up and joiners are dropped into the running match.
- **Matches never stop**, in any room: when one ends, everyone sees the scores with a countdown and a `LEAVE` button, and the next match starts `nextMatch` seconds later (`data/game.json`), **on the next map** of the list (in every room, locked public ones too, so the room advert changes with it). A custom room's lobby screen is only the wait before its first match.
- **AI pilots.** A **public match** (a fixed room) is topped up with AI pilots to `publicPilots` (`data/game.json`): one leaves as each human joins and returns as one leaves. In a **custom room** the host adds and removes them on the lobby screen before the first match (`Add AI`, `Remove`), up to the room's max; they stay for the following matches, and one gives up its place if a human needs it. They run on the host like the practice bots and are not counted in the room list.
- **Custom rooms** (the smaller `Host` and `Join` buttons on the title) are private (join by code) or **public** (listed on the `Join` screen); that choice is made at creation. They have a lobby before the first match: the host can change map and time limit and starts it when everyone is ready.
- **The lobby list** comes from the server, filtered to the same bake hash. The host keeps its lobby's status (name, mode, map, host, in game) in the lobby's custom data, updated only on change; the player count is netlib's own.
- **Local mode** has no server: hosts broadcast adverts over `BroadcastChannel`, and a fixed room goes to whoever answers first, with a lower-id tie-break.

## Offline

Code: `public/sw.js`, `public/manifest.webmanifest`, registration in `src/main.ts` (production builds only, scoped to the base path).

- The game is installable (fullscreen, landscape). Hashed files under `assets/` (JS, CSS, `.rmap` maps) are cache-first and cached when first fetched; pages are network-first with the cached copy as fallback. Cross-origin traffic (signalling) is never touched.
- When a fresh `index.html` differs from the cached one, cached assets the new build no longer references are dropped. Bumping `VERSION` in `sw.js` drops every cache.

## Host handoff

Code: `RoomClient` (keeps what a new host needs, swaps its link), `Session.handoff`, `RoomHost.resume`, `HostSim.restore`, `Raid.restore`, the transports' `handoff`.

When the host leaves **during a match** (any way: closing the tab, `LEAVE MATCH`, a lost connection), the match goes on with a new host. In the room's lobby (before a custom room's first match) the room still closes.

1. **Who:** netlib elects a new lobby leader when the old one leaves; every peer is already linked to every other one. Local mode has no server: every tab still in the room calls out on the room channel for a second, and the lowest id hosts.
2. **What the new host knows:** its own client's latest snapshot (every mech's pose, HP, offline weapons, alive flag, respawn timer; the NPCs' type, pose, HP, turret and gun; pickups; time left), the roster with loadouts, the scores and the destroyed pieces. It builds a `HostSim` from that, with the tick count carried on from the snapshot plus the time since, so the clients' clocks go on.
3. **Rejoin:** each client links to the new host and sends `join` with a `resume`: its old pilot id, the last input the old host applied, and its own full state (the `me` part of its last snapshot). Ids are kept, so the roster and scores stay, and each pilot's own position and weapons are exact. The new host's own pilot moves to the in-memory channel. Clients keep their scene and input sequence; the first snapshot reconciles them. The HUD shows `HOST LOST`, then `NEW HOST`.
4. **Lost:** the old host's pilot and score, shells in flight, wear on standing pieces, NPC targets and cooldowns (they re-think), pickups' remaining life (full again), other pilots' ammo where they never come back.
5. **Gone pilots:** whoever has not come back within 10 s is dropped from the roster.
6. **Score screen:** a handoff while the scores are up starts the next match at once.
7. **Fallback:** no new host within 10 s, or it fails to build the match: the room closes, as before.

The public room advert follows the new leader (the leader may update the lobby's data).

## Limitations

- The host is trusted; no anti-cheat.
- Every client still gets every entity, however far: no interest management (a handoff needs each client to hold the whole state; far entities could be sent less often).
- Signalling stays connected during matches (one connection per player).
- A host leaving in the lobby (before a custom room's first match) closes the room; only a running match is handed off.
- No audio.

## Decisions

- **"Let the host add AIs before the battle (hosting manually), and add AIs that bump the total to 4"** was read as two rules: hand-picked AI in custom rooms, and the automatic top-up to 4 in public matches only, so a host who wants a room without AI gets one.

- **"Simplify net play: you just join an online match":** the room browser became `Play Online` (public matches have no lobby and restart on their own); creating a room and joining by code moved behind two smaller buttons. A "platoon" option was mentioned but does not exist in the game; a private room is the closest thing (friends share a code).
- **Netlib replaced Metered** for faster joins (one kept signalling connection, server-side atomic join-or-create) and a free lobby list, which made public custom rooms possible. The Metered code stays in `src/net/metered.ts`, unused.
- **The host is the lobby leader when you join**; when it leaves mid-match, netlib's next leader takes over (host handoff).
- **"Compensate for not being host":** the host's pilot had zero latency to the NPCs, while a client's shots met NPCs ~half a round trip plus the smoothing later than drawn (only mechs were rewound). NPC rewind and drawing them on the mechs' timeline close that gap. Not addressed: the host still reaches a contested pickup first by half a round trip, and sees hits confirmed at once.
- **Play Online waits for the first room list,** not for the list to start: in local mode the list starts at once and the rooms answer about a second later, so quick play always found nothing and opened a room of its own. Netlib's list arrives with its start, so online play was not affected.
- **Host handoff** was built on snapshots the clients already had, not on a state stream from the host: nothing extra on the wire while the host is there, at the cost of what only the host knew (shells in flight, structure wear, other pilots' ammo). `LEAVE MATCH` replaced the host's `CLOSE ROOM`, since leaving no longer ends the match.
- **"Traffic-efficient protocol, binary, minimum repetitive traffic":** snapshots became deltas against an acknowledged baseline, inputs delta-coded, and the frequent reliable messages binary (see [Traffic principles](#traffic-principles)). Deltas are per field group, not per field, to keep the format small to read and to write. The ack rides in the inputs the client sends anyway. Handoff is kept: the full-state snapshot it relies on is rebuilt from the deltas on the client, so it costs nothing extra. Coarser input quantization (aim to 6 cm) is applied on both sides, so prediction still matches the host.
- **Lobbies are filtered by bake hash**, so builds that would disagree on map pieces never meet. The join handshake checks it as well.
