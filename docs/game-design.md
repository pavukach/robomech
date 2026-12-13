# Game design

Third-person 3D mech arena shooter. Browser-only, peer-to-peer: one player's client hosts the match and is the source of truth.

**The docs are the spec: they say what the game is, not which numbers it uses.** All tunable values live in [`data/`](../data/README.md).

| Topic | Doc | Code |
|---|---|---|
| Chassis, health, turning | [mechs.md](mechs.md) | `src/content/mechs.ts` |
| Weapons, fire groups | [weapons.md](weapons.md) | `src/content/weapons.ts`, `src/sim/` |
| Damage, aiming, match flow | [combat.md](combat.md) | `src/sim/`, `src/scenes/GameScene.ts` |
| Mech and weapon models | [models.md](models.md) | `src/models/`, `src/render/MechModel.ts` |
| Netcode, rooms | [netcode.md](netcode.md) | `src/net/` |
| Interface and copy | [ui-design.md](ui-design.md) | `src/game/Hud.ts`, `src/style.css`, `src/ui/` |

## Pillars

- Three chassis (light **Wisp**, medium **Bastion**, heavy **Goliath**), each with several hardpoints. A weapon only fits a hardpoint of its own class.
- **Loadouts:** five slots, edited in the Hangar. Mechs and weapons are picked in a full-screen carousel with stats and a damage-over-distance chart.
- **Torso and legs** turn separately: legs toward the movement, torso toward the camera at a limited rate.
- Only the Wisp has an ability (Jump, on a cooldown).
- **Destruction:** buildings are made of blocks; destroying one collapses what is stacked on it. The host decides what breaks, clients spawn cosmetic debris.
- **Modes:** free-for-all and team deathmatch with score and time limits. **Practice** is an offline match against simple bots.

## Controls

WASD move · mouse aim · LMB / RMB fire · 1–5 toggle fire groups · R reload · Space ability · Tab scoreboard · Esc menu (the match keeps running). Fire buttons are explained in [weapons.md](weapons.md#fire-groups).

## Decisions

- **Health is high and damage is scaled to match** ("a more tactical feel"). The balance rules are in [weapons.md](weapons.md#balance).
- **Open:** PvE. Bots already run through the host input pipeline (`src/sim/Bot.ts`); what's missing is real AI and spawning bots in online rooms.
