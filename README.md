# ROBOMECH

Third-person 3D mech arena shooter. Browser-only, peer-to-peer: one player's client hosts the match and is the source of truth.

**Stack:** TypeScript · Vite · three.js · Rapier (`@dimforge/rapier3d-compat`) · Poki netlib (`@poki/netlib`).

## Run

```sh
npm install
npm run dev
```

`npm run typecheck` checks types, `npm run build` typechecks and builds. Both `dev` and `build` run the map bake (`npm run bake` runs it alone); its output in `src/generated/` is not checked in.

### GitHub Pages

Set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**. Each push to `main` builds and publishes `dist/` at [pavukach.github.io/robomech/](https://pavukach.github.io/robomech/). To redeploy, run **Actions → Deploy to GitHub Pages → Run workflow** on `main`.

### Network modes

| Mode | When | How it works |
|---|---|---|
| **Netlib** | default | [Poki netlib](https://github.com/poki/netlib): free hosted signalling and lobby list, game traffic over P2P WebRTC data channels, or a TURN relay when a direct path fails |
| **Local** | `?net=local` | `BroadcastChannel`. Multiplayer between tabs of the same browser, for development |

No key is needed. `VITE_NETLIB_GAME_ID` (optional, any UUID) separates your lobbies from other builds; the default is fixed in `src/net/netlib.ts`. The older Metered transport is still in `src/net/metered.ts` but not used.

## Docs

The docs are the spec: the code follows them, and they are updated with every change (see [AGENTS.md](AGENTS.md)).

- [Game design](docs/game-design.md): overview, controls, modes, decisions
- [Mechs](docs/mechs.md): chassis, hardpoints, health, turning
- [Weapons](docs/weapons.md): roster, reload and falloff rules, fire groups, balance
- [Combat](docs/combat.md): damage, aiming (cross and dot), match flow
- [Destruction](docs/destruction.md): pieces, collapse, terrain, debris, the build-time bake
- [Netcode](docs/netcode.md): topology, wire format, lag compensation, rooms, signalling budget
- [UI design](docs/ui-design.md): cockpit interface, HUD, copy rules
- [Cosmetics](docs/cosmetics.md): credits, paint, decals
- [Models](docs/models.md): mech and weapon models as code, style, viewer (`/models.html`)

All tunable numbers (stats, damage, ranges, respawn...) are in [`data/`](data/README.md), not in the docs or the code.

## Architecture

```
data/        tunable numbers (JSON): mechs, weapons, game constants, destruction
scripts/     build-time bake: map pieces, support graph, terrain, fracture templates
src/
  content/   data: mechs, weapons, rooms, map layouts, baked world loader, loadout validation
  generated/ bake output (not checked in)
  sim/       shared deterministic simulation: movement (Rapier KCC), weapon state, shots,
             kinematics/hitboxes, HostSim (authoritative match), Bot
  net/       protocol types, binary codec, transports (netlib / local; Metered kept, unused), RoomHost, RoomClient
  models/    mech and weapon models as code (low-poly kit, specs, dev viewer)
  render/    mech rig and animation, map renderer (pieces, terrain sectors), debris, effects
  game/      HUD, input
  ui/        carousel picker, stat definitions
  scenes/    Title, Hangar (customisation), Lobby (browser + room), Game
```
