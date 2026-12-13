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
| `docs/models.md` | `src/models/*`, `src/render/MechModel.ts` |
| `docs/combat.md` | `src/sim/HostSim.ts`, `src/sim/shots.ts` (`weaponAim`), `src/scenes/GameScene.ts` |
| `docs/netcode.md` | `src/net/*`, `src/content/rooms.ts`, `src/core/session.ts`, lag compensation in `HostSim.ts` |
| `docs/ui-design.md` | `src/game/Hud.ts`, `src/style.css`, `src/ui/*` |

Changing the wire format means changing `src/net/protocol.ts` and `src/net/codec.ts` together, and the Wire format section of `docs/netcode.md`.

## Commands

- `npm run typecheck` / `npm run build` (typechecks, then builds). Run both before finishing.
- `npm run dev` starts Vite. Add `?net=local` to test multiplayer between tabs without a Metered key. `/models.html` is the model viewer.
- Throwaway scripts and test output go in the scratchpad, not in the repo.

## Conventions

- `src/sim/` is shared by the host and the predicting client and must stay **deterministic**: no `Math.random`, no wall-clock time. Anything that affects shots, movement or weapon state is simulated in both places.
- State the client predicts (movement, torso yaw, weapon state) travels in the snapshot's `me` part at full precision. Everything else may be quantized.
- UI copy rules are in `docs/ui-design.md`: names, not descriptions; short uppercase nouns; no tutorial text in the main UI.
- The repo has no commits yet. Don't commit unless asked.
