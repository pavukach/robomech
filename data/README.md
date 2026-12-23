# Data

Every tunable number lives here. Edit a value, reload, done: no code or doc change needed.

| File | Holds |
|---|---|
| `mechs.json` | Chassis: speed, turn rates, ability, HP, hitbox dims, hardpoints (class, mount, default fire group, swap set and stow pose, built-in weapon `fixed`, `offInMode`), colour |
| `weapons.json` | Weapons: damage, rate, clip, reload, range, falloff, projectile, durability, colour, which model it uses |
| `npcs.json` | Raid enemies: HP, speed, hull and turret turn rates, gun pitch limits (degrees), hull hit box, model, movement (ground, hover, fly) and hover height, gun (a weapon id, plus `gun` overrides), fire interval, range, suicide blast, score, drop, max alive, cap cost and pack size (no weapon and no blast = harmless) |
| `raid.json` | Raid mode: duration, wave timing and size, NPC caps, drop height, slope and step limits, hover spring, score values, pickup radius, lifetime and repair share |
| `game.json` | Global constants: fire group count, respawn time, wait between matches, pilots a public room is filled to, slow, self-repair (charge, time, speed and reload penalty), regeneration delay, turbo flame size, lock-on (lock time, cone, drain, missile flight), armour torso share, default falloff floor, model scale, gravity, barrel lengths, weapon model size and hit boxes, pitch limits, aim convergence, lag-compensation cap, the tutorial (map, mech, marker angles, target and walk distances, repair damage), render quality tiers and adaptive resolution |
| `cosmetics.json` | Credits: starting amount and match payout; paints (pattern, colours, scale, price), hardpoint price share, decals (shape, colour, price) |
| `destruction.json` | Piece size and HP by material, ground cell size, raster cell, bedrock floor depth, cell layers and minimum ground over the floor, hill flattening, destruction rate, debris lifetime and cap. Read by the bake too, so edits re-bake |

Colours are `#rrggbb`. Hardpoint `offset` is torso-local (+X left, +Y up, +Z forward). Weapon fields are documented on `WeaponDef` in `src/content/weapons.ts`, chassis fields on `ChassisDef` in `src/content/mechs.ts`.

A new weapon or chassis is a new entry here (a new weapon *shape* also needs a model in `src/models/`).
