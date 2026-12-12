# Weapons

Source: `src/content/weapons.ts`. **The tables below are the spec; code must match them** (see `AGENTS.md`).

A weapon only fits a hardpoint of its own class (light / medium / heavy). Fire groups: LMB = group 1, RMB = group 2. See [mechs.md](mechs.md) for which chassis has which hardpoints and [combat.md](combat.md) for how damage and durability work.

## Rules

### Reload kinds

| Kind | Behaviour |
|---|---|
| **full** | Clip empties (or R pressed) → timed reload refills the whole clip. |
| **partial** (recharge) | After `refillDelay` s without firing, rounds come back at `refillRate` /s. Emptying the clip completely **overheats** the weapon: no fire until the full `reloadTime` has passed. |
| **partial, no overheat** | Same recharge, but emptying the clip has no extra penalty: you wait for rounds to trickle back. (Pnch-S.) |
| **single shot** | A `full` weapon with a clip of 1: every shot is followed by its own reload. The "rate" of a single-shot weapon is `1 / reload`. |
| **no clip** | A single shot with a near-instant reload (Vulkan-H). The HUD shows no ammo and no reload state. |

### Damage over distance

Damage multiplier by travel distance `d` (see `falloff()`):

- `d < closeRange` (only some weapons): ramps linearly from `closeMul` at 0 m up to 100 % at `closeRange`.
- `d ≤ optimal`: 100 %.
- `optimal < d < range`: linear falloff down to `minMul` at `range` (default 20 %).
- `d ≥ range`: the shot ends.

Special shapes: **no falloff** is `minMul = 1` (Seer-S/M). **Hard cutoff** is `optimal = range` with `minMul = 0` (Burst). The hangar chart draws exactly this function.

### Other rules

- Projectile damage uses the distance travelled, not the distance to the shooter.
- Splash does 60 % of the weapon's damage at the centre, fading to 0 at the splash radius.
- `structureMul` scales damage against destructible buildings.
- **Spread** is a cone half-angle in degrees, deterministic per shot (client prediction matches the host).
- **Durability** is the weapon's own HP pool, see [combat.md](combat.md#weapon-durability). It differs a little for every weapon: heavier and bulkier means tougher.

## Roster

### Light

| Weapon | Role |
|---|---|
| **Needler** (`smg`) | Unchanged. Close-range hitscan spray, 40-round clip. |
| **Laser** (`laser`) | Single-shot precision beam with long range. Low damage per second, but you hit at 100+ m. |
| **Seer-S** (`seer-s`) | Long-range hitscan, **no falloff**. Very fast fire with recharge (works like the old Laser) but low DPS: a harassing weapon. |
| **Sling Mk3** (`sling`) | Revolver: 5-round clip, high burst DPS, medium range. The bullet is slow (52 m/s) so it is hard to land at its range. |

### Medium

| Weapon | Role |
|---|---|
| **Vulkan-L Mod.C** (`vulkan-l`) | Needler-style machine gun: more rounds (90), longer reload (3.6 s). |
| **Laser-MX** (`laser-mx`) | Medium laser: same single-shot design as the Laser, more damage and range. |
| **Salvo** (`salvo`) | Close-range missile volley with a recharging clip. Big damage if the whole clip lands; emptying it costs a long overheat. |
| **Seer-M** (`seer-m`) | Like Seer-S (long range, no falloff, fast recharge fire, low DPS) but **weak at close range**: damage ramps from 25 % at 0 m to full at 45 m. |
| **Cooker-PL** (`cooker`) | Plasma with a recharging clip. Damage starts falling early (20 m) but the slope is shallow, so it is still 50 % at 100 m. |
| **Pnch** (`pnch`) | Single-shot cannon with a long reload (2.8 s) for medium range. |

### Heavy

| Weapon | Role |
|---|---|
| **Vulkan-H** (`vulkan-h`) | Machine gun with **no clip**: a single shot with a 0.08 s reload (10 shots/s, never reloads). |
| **Laser-HX** (`laser-hx`) | Heavy laser: highest single-shot hitscan damage. |
| **Burst** (`burst`) | Heavy Salvo: bigger clip and damage, but damage **cuts off to 0** past 34 m. |
| **Pnch-S** (`pnch-s`) | Two Pnch barrels in one: a clip of 2, each shot weaker than a single Pnch, and **no overheat** when emptied. |
| **Pnch-R** (`pnch-r`) | Long-range Pnch: fast, flat shells (260 m/s, 300 m max), single shot. Takes over the long-range role of Seer-M at heavy size. |

## Numbers

### Stats

| id | name | class | delivery | damage | rate /s | clip | reload | optimal / max m | falloff | splash m | struct × | spread ° | durability |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `smg` | Needler | light | hitscan | 5 | 12 | 40 | full, 1.6 s | 35 / 80 | 20% at max | — | 1 | 2.2 | 180 |
| `laser` | Laser | light | hitscan | 22 | — | 1 | single, 1.1 s | 110 / 200 | 40% at max | — | 1 | 0.1 | 150 |
| `seer-s` | Seer-S | light | hitscan | 2.5 | 16 | 32 | recharge 10/s after 0.4 s, overheat 3 s | 170 | none | — | 1 | 0.3 | 130 |
| `sling` | Sling Mk3 | light | projectile 52 m/s, g 2 | 26 | 5 | 5 | full, 2 s | 55 / 120 | 20% at max | — | 1.2 | 0.5 | 170 |
| `vulkan-l` | Vulkan-L Mod.C | medium | hitscan | 6 | 15 | 90 | full, 3.6 s | 40 / 95 | 20% at max | — | 1 | 2.6 | 360 |
| `laser-mx` | Laser-MX | medium | hitscan | 55 | — | 1 | single, 2 s | 140 / 230 | 40% at max | — | 1.2 | 0.1 | 330 |
| `salvo` | Salvo | medium | projectile 95 m/s | 12 | 10 | 8 | recharge 1/s after 1.2 s, overheat 5.5 s | 22 / 55 | 20% at max | 1.5 | 2 | 3.5 | 340 |
| `seer-m` | Seer-M | medium | hitscan | 4.5 | 14 | 42 | recharge 9/s after 0.5 s, overheat 3.4 s | 240 | none; 25% at 0 m → 100% at 45 m | — | 1 | 0.3 | 290 |
| `cooker` | Cooker-PL | medium | projectile 90 m/s | 28 | 3.5 | 10 | recharge 2.2/s after 0.8 s, overheat 3.6 s | 20 / 100 | 50% at max | 1.8 | 1.2 | 0.4 | 320 |
| `pnch` | Pnch | medium | projectile 140 m/s, g 4 | 70 | — | 1 | single, 2.8 s | 65 / 130 | 20% at max | — | 1.5 | 0.3 | 380 |
| `vulkan-h` | Vulkan-H | heavy | hitscan | 9 | 10 | none | none (0.08 s) | 40 / 100 | 20% at max | — | 1 | 3.5 | 780 |
| `laser-hx` | Laser-HX | heavy | hitscan | 110 | — | 1 | single, 3 s | 150 / 260 | 40% at max | — | 1.5 | 0.05 | 700 |
| `burst` | Burst | heavy | projectile 90 m/s | 22 | 12 | 12 | recharge 1.2/s after 1.5 s, overheat 7 s | 34 | cutoff at max | 2.2 | 2 | 4 | 760 |
| `pnch-s` | Pnch-S | heavy | projectile 140 m/s, g 4 | 50 | 3 | 2 | recharge 0.7/s after 0.4 s, no overheat | 60 / 125 | 20% at max | — | 1.5 | 0.4 | 800 |
| `pnch-r` | Pnch-R | heavy | projectile 260 m/s, g 2 | 120 | — | 1 | single, 3.4 s | 150 / 300 | 50% at max | — | 1.5 | 0.05 | 720 |

### Derived (from the stats above)

- **Burst DPS**: damage while the clip lasts. Clip weapons: `damage × rate`. Single shots: `damage / reload`.
- **Sustained DPS**: empty the clip, then wait for the refill, repeat. No-overheat recharge: `damage × min(rate, refillRate)`.
- **Per clip**: damage if every round lands.

| id | per shot | per clip | burst DPS | sustained DPS | full refill s |
|---|---|---|---|---|---|
| `smg` | 5 | 200 | 60 | 41 | 1.6 |
| `laser` | 22 | 22 | 20 | 20 | 1.1 |
| `seer-s` | 2.5 | 80 | 40 | 16 | 3 |
| `sling` | 26 | 130 | 130 | 46 | 2 |
| `vulkan-l` | 6 | 540 | 90 | 57 | 3.6 |
| `laser-mx` | 55 | 55 | 28 | 28 | 2 |
| `salvo` | 12 | 96 | 120 | 15 | 5.5 |
| `seer-m` | 4.5 | 189 | 63 | 30 | 3.4 |
| `cooker` | 28 | 280 | 98 | 45 | 3.6 |
| `pnch` | 70 | 70 | 25 | 25 | 2.8 |
| `vulkan-h` | 9 | 9 | 90 | 90 | 0.1 |
| `laser-hx` | 110 | 110 | 37 | 37 | 3 |
| `burst` | 22 | 264 | 264 | 33 | 7 |
| `pnch-s` | 50 | 100 | 150 | 35 | 3.3 |
| `pnch-r` | 120 | 120 | 35 | 35 | 3.4 |

Damage numbers are on the original scale; mech HP is ×10 (see [mechs.md](mechs.md#health)), so fights are about 10× longer than before.

## Decisions

Interpretations of the original request, recorded so they can be corrected here:

- **The list is the full roster.** The old Autocannon, Rocket Pod, Plasma Caster, Railgun, Missile Salvo and Flak Cannon are gone. Rough heirs: Plasma → Cooker-PL, Autocannon → Pnch, Railgun → Pnch-R / Laser-HX, Missile Salvo → Burst, Flak → Salvo. Saved loadouts that reference removed ids fall back to the first weapon of that class.
- **"Single shot"** means a clip of 1 with a reload after every shot.
- **Cooker-PL "quick dropoff but usable at medium range"**: falloff starts early (optimal 20 m) with a shallow slope (50 % at max), not a steep one.
- **Seer-M "same as S, low damage at close range"**: a near-range ramp, 25 % at 0 m to 100 % at 45 m.
- **Burst "instant dropoff to 0"**: full damage up to 34 m, nothing beyond.
- **Pnch-S "each weaker than singular"**: 50 per shot against 70 for Pnch.
- **Vulkan-H "no clip"**: modelled as a clip of 1 with a 0.08 s reload (10 shots/s, the tick rate allows no more).
- **Seer vs Laser**: the new Laser is the single-shot beam; Seer-S is the old Laser's rapid recharge fire.
