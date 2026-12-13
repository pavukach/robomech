# Data

Every tunable number lives here. Edit a value, reload, done: no code or doc change needed.

| File | Holds |
|---|---|
| `mechs.json` | Chassis: speed, turn rates, ability, HP, hitbox dims, hardpoints (class, mount, default fire group), colour |
| `weapons.json` | Weapons: damage, rate, clip, reload, range, falloff, projectile, durability, colour, which model it uses |
| `game.json` | Global constants: fire group count, respawn time, default falloff floor, barrel lengths, pitch limits, aim convergence, lag-compensation cap |

Colours are `#rrggbb`. Hardpoint `offset` is torso-local (+X left, +Y up, +Z forward). Weapon fields are documented on `WeaponDef` in `src/content/weapons.ts`, chassis fields on `ChassisDef` in `src/content/mechs.ts`.

A new weapon or chassis is a new entry here (a new weapon *shape* also needs a model in `src/models/`).
