# Game design

Third-person 3D mech arena shooter. Browser-only, peer-to-peer: one player's client hosts the match and is the source of truth.

**The docs are the spec: they say what the game is, not which numbers it uses.** All tunable values live in [`data/`](../data/README.md).

| Topic | Doc | Code |
|---|---|---|
| Chassis, health, turning | [mechs.md](mechs.md) | `src/content/mechs.ts` |
| Weapons, fire groups | [weapons.md](weapons.md) | `src/content/weapons.ts`, `src/sim/` |
| Damage, aiming, match flow | [combat.md](combat.md) | `src/sim/`, `src/scenes/GameScene.ts` |
| Mech and weapon models | [models.md](models.md) | `src/models/`, `src/render/MechModel.ts` |
| Destruction, terrain, the bake | [destruction.md](destruction.md) | `scripts/bake/`, `src/sim/`, `src/render/` |
| Netcode, rooms | [netcode.md](netcode.md) | `src/net/` |
| Interface and copy | [ui-design.md](ui-design.md) | `src/game/Hud.ts`, `src/style.css`, `src/ui/` |

## Scale

Mechs are giants: **10–20 m tall** (Wisp about 12, Bastion 15, Goliath 18). Everything else is sized against them:

- **Arena:** about 400 m across. Weapon ranges run from a few tens of metres to several hundred.
- **Terrain:** hills 30–40 m high, ravines 16–22 m deep, a 12–18 m mech steps over ~4 m ledges and climbs slopes up to about 70°.
- **Structures:** buildings are 18–36 m tall with doors a Goliath fits through; trees are 20–40 m, taller than any mech; bridges are 25 m wide.
- **Units** are metres and seconds everywhere (stats in the Hangar, `data/`). Models are drawn at a smaller design size and scaled up ([models.md](models.md#scale)).

## Pillars

- Three chassis (light **Wisp**, medium **Bastion**, heavy **Goliath**), each with several hardpoints. A weapon only fits a hardpoint of its own class.
- **Loadouts:** five slots, edited in the Hangar. Mechs and weapons are picked in a full-screen carousel with stats and a damage-over-distance chart.
- **Torso and legs** turn separately: legs toward the movement, torso toward the camera at a limited rate.
- Only the Wisp has an ability (Jump, on a cooldown).
- **Destruction:** everything but the arena walls breaks, hills and trees included. Structures collapse when they lose support. The host decides what breaks; each client shatters it into its own cosmetic debris. See [destruction.md](destruction.md).
- **Modes:** free-for-all and team deathmatch with score and time limits. **Practice** is an offline match against simple bots.

## Controls

WASD move · mouse aim · LMB / RMB fire · 1–5 select the active fire group · R reload · Space ability · Tab scoreboard · Esc menu (the match keeps running). Fire buttons are explained in [weapons.md](weapons.md#fire-groups).

## Decisions

- **Health is high and damage is scaled to match** ("a more tactical feel"). The balance rules are in [weapons.md](weapons.md#balance).
- **Scale:** "bots should be big, 10–20 m tall" → one global factor (2.5×) over the old mechs, so every model keeps its proportions. Weapon ranges, projectile speeds, splash and gravity were doubled-to-2.5×, arena and terrain tiles grew to match; speeds grew less than size so the mechs feel heavy (Goliath crosses its own height in about 1.5 s).
- **Maps replaced:** Foundry and Outpost (blocks and compounds) gave way to Highlands and Badlands (hills, forests, mesas, ravines, a few buildings and bridges).
- **Open:** PvE. Bots already run through the host input pipeline (`src/sim/Bot.ts`); what's missing is real AI and spawning bots in online rooms.
