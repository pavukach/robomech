# Mechs

Numbers: `data/mechs.json`. Code: `src/content/mechs.ts`, `src/sim/movement.ts`.

## Chassis

| id | Role |
|---|---|
| `wisp` | Light: fastest, turns quickest. Jump. Fewest hardpoints, light arms, one medium shoulder. |
| `ferret` | Light: dasher. Dash. Three light hardpoints and little HP. |
| `bastion` | Medium: balanced, no ability. Medium arms, light shoulders. |
| `ibex` | Medium: jumper. A lower, longer jump than Wisp's. Medium arms and one light shoulder, less HP than Bastion. |
| `beek` | Medium: a ball on four spider legs. Roll. One heavy weapon on top and two light ones on the sides. |
| `janus` | Medium: weapon swapper. Swap between two sets of weapons. |
| `goliath` | Heavy: slow, most HP, heavy arms, medium shoulders and a light chest weapon. Turbo. |
| `paladin` | Medium (PALADIN MK. II): a heavy right arm, a light shoulder and a built-in SH-LD on the left arm. Guard. |
| `fortress` | Heavy (FORTRESS-S): three heavy weapons (both arms and the top). Siege. |
| `goliath-l` | Heavy (GOLIATH-L): Goliath with light weapons on all five hardpoints. Turbo. |
| `kestrel` | Light: Wisp's layout with better speed, turning and HP. No ability. |
| `bulwark` | Heavy: Goliath's layout with more HP and more speed. No ability. |

Height (10–20 m, see [Scale](game-design.md#scale)), hitbox size, HP and turn rates all grow with class; speed shrinks (the heavier the slower). Bots have no stats of their own: they use their chassis.

## Abilities

An ability is bound to **Space** and shares one cooldown (`ability.cooldown` in `data/mechs.json`). The sim runs it in `stepMove`, so host and predicting client agree; the ability mode and the key state travel with the movement state ([netcode.md](netcode.md#wire-format)).

| Ability | Effect |
|---|---|
| **Jump** | On the ground: launch upwards. Not with broken legs. |
| **Dash** | A short, committed burst of speed in the direction you are moving (or looking, if standing). Works in the air; steering is locked for its duration. Not with broken legs. |
| **Roll** | Toggle. The legs retract and the mech becomes a ball, unaffected by broken legs. The movement keys pick **the direction to roll in**; the ball's heading swings round to it at a limited rate (`turnRate`), so it curves and can't flip round in an instant, and it rolls along its heading at a multiple of its speed (`speedMul`), reaching it (and stopping when let go) over a short `inertia`. **The weapons retract into the ball:** they can't fire (and their passives are off, as if stowed), but they keep reloading at half speed (`reloadMul`). Hits on a ball land on the body only (no legs, no weapons), and the ball sits on the ground. Press again to stand. The cooldown stops it flickering. |
| **Swap** | Toggle between two weapon sets (`set` 0 or 1 on each hardpoint). Only the active set can fire. **A set brought out is unloaded** and reloads from empty, so a swap costs a full reload: it is balanced around fighting with one set, with the other as a change of plan. The stowed set stays on the mech (top weapons on the back, arm weapons slid back along the forearm: [models.md](models.md#ability-animation)) and can still be hit there; damage wears it down. |

| **Guard** | Toggle. The built-in shield plate swings from beside the arm to **a wall across the front** (it covers the front instead of the side). In this mode the mech is slower (`speedMul`) and the `offInMode` weapon (the light one) is shut: it can't fire, but keeps reloading. |
| **Siege** | Toggle. The mech can't move (`speedMul` 0) and weapons reload faster (`reloadMul`). Legs and torso still turn. |
| **Turbo** | Toggle with a windup. Pressing it makes the mech **stand still for the cooldown** (2 s), after which turbo is on: faster (`speedMul`) but reloading slower (`reloadMul`). Pressing again stands it still for the same time before turbo ends. Reload stays slow during that switch-off. |

Every ability shows on the model, including the ones that only change numbers (turbo's jets heat up and burn, siege plants jacks): [models.md](models.md#ability-animation).

Bots use jump, dash, roll and swap (not guard, siege or turbo): jump and dash to get unstuck, dash around a target, roll while travelling and unroll to fight, swap to the long set beyond about 130 m and back inside 90 m.

## Hardpoints

A hardpoint may also have **features** (`features` in `data/mechs.json`), things it can host beyond its class. `shield` marks an arm with room beside it for a shield plate; a weapon that needs a feature doesn't fit hardpoints without it (the hangar shows it as incompatible). Passive and support weapons fit by class.

A hardpoint can have a **built-in weapon** (`fixed` in `data/mechs.json`): the loadout always has it there and the hangar doesn't let you change it (the Paladin's shield). `offInMode` marks a weapon that shuts down while the ability mode is on (Guard).

Each hardpoint has a **class** (light / medium / heavy), a **mount** (arm or torso) and a default fire group. Arms carry the biggest weapons of their chassis. See [weapons.md](weapons.md#fire-groups) for groups.

## Mobility

Mechs are all-terrain: they step over ~4 m ledges and climb steep hills (about 70°) at full speed. Even without a jump, they can scramble up the walls of pits they dug by moving into them. Bots use the same movement, and change direction (and jump, if they can) when they notice they are stuck. Legs plant their feet on the real ground and step over ledges ([models.md](models.md#animation)).

## Health

Only the **torso** and the **legs** have HP; an arm's health is its weapon's durability, and every weapon can be hit on its own ([combat.md](combat.md#damage)).

- Losing the torso kills the mech.
- Destroyed legs halve speed.
- A weapon at zero durability goes offline; the mech keeps fighting.
- Respawn restores everything.

## Turning

Two independent turn rates per chassis:

- **Legs** turn toward the movement direction. Full speed only when aligned. Walking backwards (reduced speed, legs facing the view) is only for pressing **back**, diagonals included; pressing forward after looking behind turns the legs round.
- **Torso** follows the camera yaw at a limited rate. Weapons point where the torso points, not where the camera looks. Pitch is not rate-limited.

Effect on aiming and HUD: [combat.md](combat.md#aiming).

## Decisions

- **Legs walking backwards when looking behind** was a complaint about the old rule (backwards whenever the movement pointed away from the legs): the keys now decide, not the legs' heading.
- **"Halve reload in sphere form instead of disabling it"** was read as: the ball's weapons reload at half speed (not twice as fast). Value: `reloadMul` on the roll ability.
- **"Weapons retract inside the ball, can't fire but still reload, just slower":** retracted counts as stowed everywhere (no firing, no passives, no barrier, no hit box of their own, `STOWED` on the HUD), except that reloads and recharges keep running at `reloadMul`. A manual reload (R) works while rolled.
- **Ball inertia** is carried in the movement state (`rx`, `rz`), so prediction replays it exactly. A wall it can't climb takes the speed going into it; slopes and seams in the ground take none (keeping only the speed it actually moved made it crawl up any hill and lose speed on flat ground).
- **"Ball: simple movement, can't turn instantly, the keys change its rolling direction, quick to top speed":** the keys set the direction to roll in; the heading swings round to it at `turnRate` (so reversing is a U-turn), and the speed follows over a short `inertia`. A force model with coasting and slope pull was tried and dropped as too slow.
- **"Light and heavy bots with better stats, no abilities":** read as two new chassis (not raid NPCs): `kestrel` (better Wisp) and `bulwark` (better Goliath, noticeably faster). Names are mine. Each has its own model, in its parent's family ([models.md](models.md#chassis)).
- **Turbo windup:** the ability cooldown *is* the standstill, and the mode flips when it ends (no extra network state). Reload during the switch-off stays slow.
- **Guard shield "turns forward":** a plate across the front, centred (not around the arm); hit-box and model share `coverFrontZ`. The Paladin's right arm is heavy and the light weapon sits on the right shoulder, which the plate hides, hence it shuts down.
- **Siege and Guard toggle instantly** (only turbo has a windup), with the ability cooldown between presses.
- **All hardpoints default to fire group 1** (saved presets keep the groups they have).
- **"Not Bastion-L but Goliath-L, and give turbo to Goliath":** `bastion-l` became `goliath-l` (Goliath's body, HP and speed, five light hardpoints, Turbo). Goliath got the same Turbo so it plays differently from Bulwark, the no-ability heavy. Saved presets on `bastion-l` fall back like any removed chassis.
