# Weapons

Numbers: `data/weapons.json`. Code: `src/content/weapons.ts`, `src/sim/weaponState.ts`, `src/sim/shots.ts`, `src/render/Effects.ts`. Shapes: [models.md](models.md).

A weapon only fits a hardpoint of its own class (light / medium / heavy). Chassis and hardpoints: [mechs.md](mechs.md).

## Roster

| Class | Weapons |
|---|---|
| Light | **Needler** close-range spray · **Laser** single-shot beam, long range · **Seer-S** long-range, no falloff, low DPS · **Sling** slow-bullet revolver |
| Medium | **Vulkan-L** machine gun, big clip · **Laser-MX** · **Salvo** close missile volley · **Seer-M** like Seer-S, weak up close · **Cooker** plasma, shallow falloff · **Pnch** single-shot cannon |
| Heavy | **Vulkan-H** machine gun with no clip · **Laser-HX** hardest hitscan · **Burst** heavy Salvo, hard cutoff · **Pnch-S** two-barrel Pnch · **Pnch-R** long-range flat shell |

Bigger class means more damage, more durability and a bigger model.

## Rules

### Reload kinds

| Kind | Behaviour |
|---|---|
| **full** | Clip empties (or R) → timed reload refills it all. |
| **partial** | Rounds trickle back after a pause without firing. Emptying the clip **overheats**: no fire until a full reload time has passed. |
| **partial, no overheat** | Same trickle, but emptying has no extra penalty. |
| **single shot** | A clip of 1: every shot has its own reload. |
| **no clip** | A single shot with a near-instant reload. The HUD shows no ammo. |

### Damage over distance

Multiplier by travelled distance: an optional ramp up from close range, full up to the **optimal** distance, then linear falloff to a floor at **max range**, where the shot ends. Special shapes: floor of 100 % is *no falloff*; optimal = max with floor 0 is a *hard cutoff*. The hangar chart draws exactly this.

### Other

- Projectile damage uses distance travelled, not distance to the shooter. Splash damages nearby targets, fading with distance.
- A per-weapon multiplier scales damage against buildings.
- **Spread** is a cone, deterministic per shot, so client prediction matches the host.
- **Durability** is the weapon's own HP; see [combat.md](combat.md#damage).
- Hangar stats: *burst DPS* is damage while the clip lasts; *sustained DPS* includes emptying the clip and waiting for the refill.

## Fire groups

Every weapon is assigned to a **group, 1 to 5**, in the Hangar. In a match:

- **1–5** toggle a group on or off (all start on). Weapons of an off group are dimmed in the HUD.
- **LMB fires the toggled groups, RMB fires every group.**
- A setting **swaps the buttons** (LMB all, RMB toggled).

Default assignment: arms in group 1, shoulders and chest in group 2.

## Balance

1. **In-class spread:** within a class, the best sustained DPS is at most about twice the worst. Burst DPS may differ much more (the clip-dump weapons).
2. **Weakest bot vs heavy:** even the weakest bot loadout must kill a heavy mech within about a minute (bots fire in bursts, spread their aim and rarely use the second group, so real DPS is well below the sustained number).

Knobs: weapon damage in `data/weapons.json`, mech HP in `data/mechs.json`.

## Decisions

- The roster replaced an older one (Autocannon, Rocket Pod, Plasma Caster, Railgun, Missile Salvo, Flak). Saved loadouts with removed ids fall back to the first weapon of that class.
- **Single shot** = clip of 1 with a reload after every shot. **No clip** (Vulkan-H) is that with a near-instant reload (as fast as the tick rate allows).
- Seer is the old Laser's rapid-recharge fire; the new Laser is the single-shot beam.
- Damage was raised across the board by one common factor to meet balance rule 2, instead of tuning each weapon.
