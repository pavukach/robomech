# ROBOMECH

Third-person 3D mech arena shooter. Browser-only, peer-to-peer: one player's client hosts the match and is the source of truth.

**Stack:** TypeScript · Vite · three.js · Rapier (`@dimforge/rapier3d-compat`) · Metered Realtime (`@metered-ca/realtime`).

## Run

```sh
npm install
cp .env.example .env      # optionally put a Metered key in it
npm run dev
```

`npm run typecheck` checks types, `npm run build` typechecks and builds.

### Network modes

| Mode | When | How it works |
|---|---|---|
| **Metered** | `VITE_METERED_KEY` is set | Public room status and WebRTC signalling go through Metered. Game traffic flows over P2P WebRTC data channels, or a TURN relay when a direct path fails |
| **Local** | no key, or `?net=local` | `BroadcastChannel`. Multiplayer between tabs of the same browser, for development |

**Metered key setup:** Dashboard → Realtime Messaging → API Keys → create a **publishable** (`pk_live_…`) key. Tick **Subscribe, Publish, Presence and Send**. `Send` is off by default, but WebRTC signalling needs it. Keep "Auto-inject TURN" enabled. If the lobby says `Room status offline … closeCode=1006` (or the app asks for a `pk_live_` key), the key is wrong: Metered rejects the connection with 401. Use the publishable key, not an app ID or the TURN API key.

## Docs

The docs are the spec: the code follows them, and they are updated with every change (see [AGENTS.md](AGENTS.md)).

- [Game design](docs/game-design.md): overview, controls, modes, decisions
- [Mechs](docs/mechs.md): chassis, hardpoints, health, turning
- [Weapons](docs/weapons.md): roster, reload and falloff rules, fire groups, balance
- [Combat](docs/combat.md): damage, aiming (cross and dot), match flow
- [Netcode](docs/netcode.md): topology, wire format, lag compensation, rooms, signalling budget
- [UI design](docs/ui-design.md): cockpit interface, HUD, copy rules
- [Models](docs/models.md): mech and weapon models as code, style, viewer (`/models.html`)

All tunable numbers (stats, damage, ranges, respawn...) are in [`data/`](data/README.md), not in the docs or the code.

## Architecture

```
data/        tunable numbers (JSON): mechs, weapons, game constants
src/
  content/   data: mechs, weapons, rooms, maps (procedural, deterministic), loadout validation
  sim/       shared deterministic simulation: movement (Rapier KCC), weapon state, shots,
             kinematics/hitboxes, HostSim (authoritative match), Bot
  net/       protocol types, binary codec, transports (Metered / local), RoomHost, RoomClient
  models/    mech and weapon models as code (low-poly kit, specs, dev viewer)
  render/    mech rig and animation, map renderer (instanced destructible chunks), effects
  game/      HUD, input
  ui/        carousel picker, stat definitions
  scenes/    Title, Hangar (customisation), Lobby (browser + room), Game
```
