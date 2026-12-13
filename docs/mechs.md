# Mechs

Numbers: `data/mechs.json`. Code: `src/content/mechs.ts`, `src/sim/movement.ts`.

## Chassis

| id | Role |
|---|---|
| `wisp` | Light: fastest, turns quickest, the only one with an ability (jump). Fewest hardpoints, light arms, one medium shoulder. |
| `bastion` | Medium: balanced. Medium arms, light shoulders. |
| `goliath` | Heavy: slow, most HP, heavy arms, medium shoulders and a light chest weapon. |

Speed, turn rates, HP and hitbox size all grow with class. Bots have no stats of their own: they use their chassis.

## Hardpoints

Each hardpoint has a **class** (light / medium / heavy), a **mount** (arm or torso) and a default fire group. Arms carry the biggest weapons of their chassis. See [weapons.md](weapons.md#fire-groups) for groups.

## Health

Only the **torso** and the **legs** have HP; an arm's health is its weapon's durability ([combat.md](combat.md#damage)).

- Losing the torso kills the mech.
- Destroyed legs halve speed.
- A weapon at zero durability goes offline; the mech keeps fighting.
- Respawn restores everything.

## Turning

Two independent turn rates per chassis:

- **Legs** turn toward the movement direction. Full speed only when aligned; moving roughly opposite to the legs means walking backwards.
- **Torso** follows the camera yaw at a limited rate. Weapons point where the torso points, not where the camera looks. Pitch is not rate-limited.

Effect on aiming and HUD: [combat.md](combat.md#aiming).
