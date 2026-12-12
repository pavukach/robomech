# Mechs

Source: `src/content/mechs.ts`. **The tables are the spec; code must match them** (see `AGENTS.md`).

## Chassis

| id | name | class | speed m/s | leg turn °/s | torso turn °/s | jump |
|---|---|---|---|---|---|---|
| `wisp` | WISP | light | 15 | 401 (7 rad/s) | 315 (5.5 rad/s) | 22 m/s up, 5 s cooldown |
| `bastion` | BASTION | medium | 11 | 218 (3.8 rad/s) | 195 (3.4 rad/s) | — |
| `goliath` | GOLIATH | heavy | 7.5 | 109 (1.9 rad/s) | 126 (2.2 rad/s) | — |

### Hardpoints

| chassis | hardpoint | class | mounted on | default group |
|---|---|---|---|---|
| wisp | left arm, right arm | light | arm | LMB |
| wisp | right shoulder | medium | torso | RMB |
| bastion | left arm, right arm | medium | arm | LMB |
| bastion | left shoulder, right shoulder | light | torso | RMB |
| goliath | left arm, right arm | heavy | arm | LMB |
| goliath | left shoulder, right shoulder | medium | torso | RMB |
| goliath | chest | light | torso | RMB |

A weapon is disabled when its component is destroyed (arm weapons) or when its own durability reaches 0 (see [combat.md](combat.md#weapon-durability)).

## Health

Component HP (the old values ×10):

| chassis | torso | left arm | right arm | legs | total |
|---|---|---|---|---|---|
| wisp | 1300 | 600 | 600 | 900 | 3400 |
| bastion | 2100 | 1000 | 1000 | 1500 | 5600 |
| goliath | 3300 | 1600 | 1600 | 2400 | 8900 |

- Losing the torso kills the mech. Destroyed legs halve speed. A destroyed arm disables its weapons.
- Destructible building blocks are ×10 as well: **450 HP** per 2 m block (`src/content/maps.ts`).
- Weapon damage was **not** scaled, so fights last about 10× longer than before. Knobs: component HP here, weapon damage in [weapons.md](weapons.md).

## Turning

Two independent turn rates, both per chassis:

- **Legs** turn toward the movement direction at `legTurnRate`. Full speed only when the legs are aligned; moving roughly opposite to the legs makes the mech walk backwards.
- **Torso** follows the camera yaw at `torsoTurnRate`. The weapons are mounted on the torso and the arms, so they point where the torso points, not where the camera looks. Pitch is not rate-limited.

How the torso lag affects aiming and the HUD: [combat.md](combat.md#aiming).

The hangar shows both turn rates in the chassis stats.
