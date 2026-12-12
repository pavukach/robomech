# AGENTS.md: Robomech

**The docs in `docs/` are the source of truth.** The owner works mostly in the docs: they describe what the game should be, and the code follows. Treat a doc as the spec, not as a changelog of what the code happens to do.

## Workflow

1. **Read first.** Before changing behaviour, read the doc for that area (index below).
2. **Docs first, then code, in the same change.** When asked for a gameplay, balance, netcode or UI change:
   1. update the doc (rules, numbers, the "Decisions" section if you had to interpret something),
   2. change the code to match,
   3. verify (below).
   Never leave a doc and the code disagreeing at the end of a task.
3. **If the owner edits a doc**, that is an instruction: read the diff (`git diff docs/`) and make the code match it.
4. **If you find drift** (doc and code differ and you weren't asked to change either), say so and ask which one is right. Don't silently pick.
5. **Record interpretations.** If a request was ambiguous and you chose a reading, write it in the doc's `Decisions` section so it can be corrected there. Ask first when the choice changes a lot (for example a ×10 vs +10 on health).
6. **Numbers live in tables** in the docs and must equal the values in code. Derived columns are computed from the stats columns. Recompute them whenever a stat changes.
7. **Adding something new** (a weapon, chassis, mechanic, message type) means adding its row or section to the doc. Removing something means removing it from the docs too.

## Doc ↔ code map

| Doc | Code |
|---|---|
| `docs/game-design.md` | overview; points to the others |
| `docs/mechs.md` | `src/content/mechs.ts`, `src/sim/movement.ts`, building HP in `src/content/maps.ts` |
| `docs/weapons.md` | `src/content/weapons.ts`, `src/sim/weaponState.ts`, `src/sim/shots.ts`, `src/render/MechModel.ts` (models), `src/render/Effects.ts` |
| `docs/combat.md` | `src/sim/HostSim.ts`, `src/sim/shots.ts` (`weaponAim`), `src/scenes/GameScene.ts` (cross and dot) |
| `docs/netcode.md` | `src/net/*`, `src/content/rooms.ts`, `src/core/session.ts`, lag compensation in `HostSim.ts` |
| `docs/ui-design.md` | `src/game/Hud.ts`, `src/style.css`, `src/ui/*` |

Changing the wire format means changing `src/net/protocol.ts` and `src/net/codec.ts` together, and the table in `docs/netcode.md`.

## Commands

- `npm run typecheck` / `npm run build` (typechecks, then builds). Run both before finishing; a build that passes is the minimum bar.
- `npm run dev` starts Vite. Add `?net=local` to the URL to test multiplayer between tabs of one browser without a Metered key.
- Throwaway scripts and test output go in the scratchpad, not in the repo.

## Conventions

- `src/sim/` is shared by the host and the predicting client and must stay **deterministic**: no `Math.random`, no wall-clock time. Anything that affects shots, movement or weapon state is simulated in both places.
- State the client needs to predict (movement, torso yaw, weapon state) travels in the snapshot's `me` part at full precision. Everything else may be quantized.
- UI copy rules are in `docs/ui-design.md`: names, not descriptions; short uppercase nouns; no tutorial text in the main UI.
- The repo has no commits yet. Don't commit unless asked.
