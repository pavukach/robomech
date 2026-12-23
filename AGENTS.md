# AGENTS.md: Robomech

**The docs in `docs/` are the source of truth for direction.** The owner works mostly in the docs: they describe what the game should be, and the code follows. **Numbers are not in the docs: they live in `data/`** (see `data/README.md`).

## Workflow

1. **Read first.** Before changing behaviour, read the doc for that area (map below).
2. **Docs first, then code, in the same change.** For a gameplay, netcode, model or UI change: update the doc (rules, and the `Decisions` section if you interpreted something), change the code to match, then verify. Never leave a doc and the code disagreeing.
3. **Balance and tuning changes are data edits.** Change `data/*.json`; don't touch code or docs unless a rule changed. Don't copy numbers into docs or code.
4. **If the owner edits a doc**, that is an instruction: read `git diff docs/` and make the code match.
5. **If you find drift** and weren't asked to change either side, say so and ask which is right.
6. **Record interpretations** of ambiguous requests in the doc's `Decisions` section. Ask first when the choice changes a lot.
7. **Adding something new** (weapon, chassis, mechanic, message type) means a data entry or a doc section; removing it removes it from both.
8. Keep docs short. Say it once, in the doc that owns it, and link from the others.

## Doc ↔ code map

| Doc | Code |
|---|---|
| `docs/game-design.md` | overview; points to the others |
| `docs/mechs.md` | `src/content/mechs.ts`, `src/sim/movement.ts`, `data/mechs.json` |
| `docs/weapons.md` | `src/content/weapons.ts`, `src/sim/weaponState.ts`, `src/sim/shots.ts`, `src/render/Effects.ts`, `data/weapons.json` |
| `docs/raid.md` | `src/sim/Raid.ts`, `src/sim/npcBoxes.ts`, `src/content/npcs.ts`, `src/render/Npcs.ts`, `src/models/npcs.ts`, `data/npcs.json`, `data/raid.json` |
| `docs/cosmetics.md` | `src/content/cosmetics.ts`, `src/core/wardrobe.ts`, `src/render/paint.ts`, `src/render/decals.ts`, the paint view in `src/scenes/HangarScene.ts`, the payout in `GameScene.onEnd`, `data/cosmetics.json` |
| `docs/models.md` | `src/models/*`, `src/render/MechModel.ts` |
| `docs/combat.md` | `src/sim/HostSim.ts`, `src/sim/shots.ts` (`weaponAim`), `src/scenes/GameScene.ts` |
| `docs/destruction.md` | `scripts/bake/*`, `src/content/maps.ts`, `src/content/mapfile.ts`, `src/content/relief.ts`, `src/content/world.ts`, `src/sim/physics.ts`, destruction in `src/sim/HostSim.ts`, `src/render/MapRender.ts`, `src/render/Debris.ts`, `data/destruction.json` |
| `docs/netcode.md` | `public/sw.js`, `src/net/*` (AI pilots: `RoomHost`, `src/sim/Bot.ts`, lobby controls in `src/scenes/LobbyScene.ts`), `src/content/rooms.ts`, `src/core/session.ts`, lag compensation in `HostSim.ts` |
| `docs/tutorial.md` | `src/game/Tutorial.ts`, the offer in `src/scenes/TitleScene.ts`, `Raid.spawnTarget`, `HostSim.hurt` and `placeBot`, `RoomHost.tutorialBot`, `Bot.still`, `tutorial` in `data/game.json` |
| `docs/ui-design.md` | `src/game/Hud.ts`, `src/style.css`, `src/ui/*` (compare page: `src/ui/ComparePage.ts`), `src/core/profiler.ts`, `src/core/errors.ts` |

Changing the wire format means changing `src/net/protocol.ts` and `src/net/codec.ts` together, and the Wire format section of `docs/netcode.md`.

## Commands

- `npm run typecheck` / `npm run build` (typechecks, then builds). Run both before finishing.
- `npm run bake` runs the map bake alone. You rarely need it: `dev` bakes on start and on every input change, `build` bakes first. Output goes to `src/generated/` (gitignored, never edit it). `typecheck` works without it.
- `npm run dev` starts Vite. Add `?net=local` to test multiplayer between tabs without any network service. `/models.html` is the model viewer. `?prof` (or `F3` in game) shows the profiler.
- Throwaway scripts and test output go in the scratchpad, not in the repo.

## Conventions

- `src/sim/` is shared by the host and the predicting client and must stay **deterministic**: no `Math.random`, no wall-clock time. Anything that affects shots, movement or weapon state is simulated in both places.
- The bake (`scripts/bake/`) must stay deterministic too: seeded `rng`, no `Math.random`. Peers compare its hash on join. If you add a bake input, add it to `INPUTS` in `scripts/bake/plugin.ts`.
- Destruction fragments are client-only and cosmetic: they must never block mechs or shots (collision groups in `src/sim/physics.ts`).
- State the client predicts (movement, torso yaw, weapon state) travels in the snapshot's `me` part at full precision. Everything else may be quantized.
- UI copy rules are in `docs/ui-design.md`: names, not descriptions; short uppercase nouns; no tutorial text in the main UI.
- Don't commit unless asked. A push to `main` builds and deploys to GitHub Pages (`.github/workflows/pages.yml`).
- Failures reach the pilot through `src/core/errors.ts` (`fault`, `report`); don't add separate error screens.
