# Mechs

Numbers: `data/mechs.json`. Code: `src/content/mechs.ts`, `src/sim/movement.ts`.

## Chassis

| id | Role |
|---|---|
| `wisp` | Light: fastest, turns quickest, the only one with an ability (jump). Fewest hardpoints, light arms, one medium shoulder. |
| `bastion` | Medium: balanced. Medium arms, light shoulders. |
| `goliath` | Heavy: slow, most HP, heavy arms, medium shoulders and a light chest weapon. |

Height (10–20 m, see [Scale](game-design.md#scale)), hitbox size, HP and turn rates all grow with class; speed shrinks (the heavier the slower). Bots have no stats of their own: they use their chassis.

## Hardpoints

Each hardpoint has a **class** (light / medium / heavy), a **mount** (arm or torso) and a default fire group. Arms carry the biggest weapons of their chassis. See [weapons.md](weapons.md#fire-groups) for groups.

## Mobility

Mechs are all-terrain: they step over ~4 m ledges and climb steep hills (about 70°) at full speed. Even without a jump, they can scramble up exposed crater walls by moving into them. Bots use the same movement, and change direction (and jump, if they can) when they notice they are stuck. Legs place their feet on the real ground ([models.md](models.md#animation)).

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
