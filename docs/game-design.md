# Game design

**This is the spec; code must match** (see `AGENTS.md`). Topic details live in their own files:

| Topic | Doc | Code |
|---|---|---|
| Chassis, health, turning | [mechs.md](mechs.md) | `src/content/mechs.ts` |
| Weapons and their numbers | [weapons.md](weapons.md) | `src/content/weapons.ts` |
| Damage, durability, aiming | [combat.md](combat.md) | `src/sim/`, `src/scenes/GameScene.ts` |
| Netcode, rooms, signalling | [netcode.md](netcode.md) | `src/net/` |
| Interface and copy rules | [ui-design.md](ui-design.md) | `src/game/Hud.ts`, `src/style.css`, `src/ui/` |

## Premise

Third-person 3D mech arena shooter. Browser-only, peer-to-peer: one player's client hosts the match and is the source of truth.

## Controls

WASD move (camera relative) · mouse aim · LMB / RMB fire groups · R reload · Space ability (Wisp: jump) · Tab scoreboard · Esc menu (the match keeps running).

## Mechs and weapons

- Three chassis (light **Wisp**, medium **Bastion**, heavy **Goliath**) with 3–5 hardpoints each. A weapon only fits a hardpoint of its own class.
- **Loadouts:** 5 slots, each with its own mech and weapons, edited in the Hangar.
  - Mechs and weapons are picked in a full-screen carousel: the candidate in the centre (drag to rotate), previous and next faded at the sides, and stats below with the difference from what's equipped.
  - Weapons also get a damage-over-distance chart.
- **Abilities:** some mechs have an ability on Space. Only the Wisp has one: Jump (about 8 m high, 5 s cooldown, shown as a bar on the HUD).
- **Torso and legs** turn separately: legs toward the movement direction, the torso toward the camera at a limited rate. See [mechs.md](mechs.md#turning).

## Destruction

Buildings are made of 2 m blocks with 450 HP each. Destroying a block collapses the blocks stacked above it. The host decides what breaks; clients spawn cosmetic Rapier debris.

## Modes

Free-for-all and Team Deathmatch, with score and time limits. **Practice** is an offline match against simple bots.

## Decisions

- **Health ×10, damage unchanged** (requested "so the game has a more tactical feel"): all mech component HP and building block HP are ten times the original, weapon damage is on the original scale. A fight takes roughly 10× longer than before.
- **Per-weapon durability** was added for "weapons have a bit different health": see [combat.md](combat.md#weapon-durability).

## Open

- **PvE:** bots already run through the host input pipeline (`src/sim/Bot.ts`), so PvE mostly means adding real AI and spawning bots in online rooms.
