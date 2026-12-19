# Weapons

Numbers: `data/weapons.json`. Code: `src/content/weapons.ts`, `src/sim/weaponState.ts`, `src/sim/shots.ts`, `src/render/Effects.ts`. Shapes: [models.md](models.md).

A weapon only fits a hardpoint of its own class (light / medium / heavy). Chassis and hardpoints: [mechs.md](mechs.md).

## Roster

| Class | Weapons |
|---|---|
| Light | **Needler** close-range stream · **Laser** single-shot beam, cannon range · **Seer-S** long-range, no falloff, low DPS · **Sling** slow-bullet revolver · **ML Mk. I** short-medium range · **ML Mk. II** longer range, deadzone |
| Medium | **Vulkan-L** machine gun, big clip · **Laser-MX** · **Salvo** close missile volley · **ML Mk. III** big range, deadzone · **ML Mk. I mod. B** short-medium range, flat flight · **Seer-M** like Seer-S, weak up close · **Cooker** plasma, shallow falloff · **Pnch** single-shot cannon |
| Heavy | **Vulkan-H** heavy machine gun, big clip, best up close · **Laser-HX** hardest hitscan · **Laser-HY** rapid-fire beam, never reloads, shorter range than the other lasers · **ML Mk. IV** · **ML Mk. I mod. J** (missile launchers: [lock-on](#lock-on)) · **Burst** clip-fed rocket launcher, gradual falloff · **Pnch-S** two-barrel Pnch · **Pnch-R** long-range flat shell |

**Lasers and cannons share a range** (medium, a little under the Seers), but lasers are the sustained-damage pick (higher DPS, hitscan, fast reload) and cannons the alpha pick (one huge hit, then a long reload). Pnch-R is the sniper. Laser-HY plays like the old Vulkan-H: a continuous stream at close range.

### Support weapons

Not everything on a hardpoint shoots. These are meant as **additions**: a good loadout takes one or two, none is worth carrying alone. Stats that a weapon doesn't have aren't shown in the hangar.

| Class | Weapon | What it does |
|---|---|---|
| Light | **IC-S Mk. IV** | Low-damage spray; each hit **slows** the target for a moment (refreshed by every hit). |
| Light | **IC-S Mk. IV mod. L** | The same spray, but a hit **speeds up your lock-on** to that target for a few seconds instead of slowing it. |
| Light | **PLT-L** | Passive: takes a share off the damage you receive. It protects **weapons and legs** in full and the **torso** only partly, so it is worth less than a weapon for survival of the mech itself. |
| Light | **SRV-L** | Passive: faster movement and turning. |
| Light | **EZ-D** | Weak rapid beam; a share of the damage it deals **repairs** the shooter's most damaged part ([combat.md](combat.md#repair)). Works on NPCs too. |
| Medium | **LKR II** | Designator: hits **mark** the target, and your damage to it is multiplied for a few seconds. |
| Medium | **SH-LD** | **Shield**: no fire. A wall beside the arm, as tall and long as the mech's side, with very high durability: it covers that side. Only fits arms with the `shield` feature. |
| Medium | **FCS-M** | Passive: more damage dealt. |
| Medium | **LDR-M** | Passive: faster reloads and recharges. |
| Medium | **RGN-M** | Passive: **regeneration**, a slow repair of the most damaged part, starting a few seconds after the last hit taken. |
| Heavy | **SH-HD** | **Barrier**: no fire. A bubble round the mech; incoming damage drains its ammo first, which is its hit points. It recharges after a pause without hits, and running dry overheats it for a long reload. |

Passives work while the weapon is online (durability above zero) and out (not stowed, not retracted into a ball); several of the same stack, and armour is capped. **The damage and reload passives are tuned to just barely pay off**: they only beat a weapon in a build made for them (FCS-M: a lot of other firepower and a weak medium alternative; LDR-M: mostly single-shot lasers and cannons, whose cycle is their reload), never in an average loadout. Support weapons never take part in fire groups. Slow and mark are applied by the host; the slow is part of the movement state so prediction stays exact. Support weapons are exempt from the DPS balance rules below: they trade damage for an effect.

Bigger class means more damage, more durability and a bigger model.

## Rules

### Reload kinds

| Kind | Behaviour |
|---|---|
| **full** | Clip empties (or R) → timed reload refills it all. |
| **partial** | Rounds trickle back after a pause without firing. Emptying the clip **overheats**: no fire until a full reload time has passed. |
| **partial, no overheat** | Same trickle, but emptying has no extra penalty. |
| **single shot** | A clip of 1: every shot has its own reload. |

### Damage over distance

Multiplier by travelled distance: an optional ramp up from close range, full up to the **optimal** distance, then linear falloff to a floor at **max range**, where the shot ends. Special shapes: floor of 100 % is *no falloff*; optimal = max with floor 0 is a *hard cutoff*. The hangar chart draws exactly this.

**Impacts teach range:** a shot that reaches max range ends with no impact (a tracer fades out towards its end, a projectile vanishes); one that lands shows an impact sized and brightened by this multiplier, so full-damage hits read big and falloff hits small and dim. Splash explosions scale the same way; NPC and kill explosions don't.

### Other

- Projectile damage uses distance travelled, not distance to the shooter. Splash damages nearby targets, fading with distance.
- A per-weapon multiplier scales damage against structures and terrain ([destruction.md](destruction.md)).
- **Spread** is a cone, deterministic per shot, so client prediction matches the host. Every weapon has the same minuscule value: aim decides, not luck (NPC guns have their own in `data/npcs.json`).
- **Durability** is the weapon's own HP; see [combat.md](combat.md#damage).
- Hangar stats: *burst DPS* is damage while the clip lasts; *sustained DPS* includes emptying the clip and waiting for the refill.

## Lock-on

Numbers: `lock` on the weapon in `data/weapons.json`, `lock` in `data/game.json`. Code: `src/sim/lock.ts`, `stepLock` in `HostSim.ts`.

- **Missile launchers (ML)** fire only while the pilot holds a **lock**: an enemy (a pilot, or a raid NPC) near the aim point, within a few degrees (more for big targets), within the longest range of the launchers you carry. **Terrain is ignored completely**: no line-of-sight test, and the direction you lock along is the camera's (rebuilt on the host from the input's yaw and pitch), not the aim point, which lands on whatever wall is in front of the crosshair. Whoever is under the crosshair is locked, behind cover or not, and you can lob missiles over it. Holding the aim on it builds the lock; it takes the same **lock time** for every launcher (`lock.time` in `data/game.json`), not tied to the launcher. Looking away drains the lock; a different target starts only once the old one has drained.
- A launcher also needs the target **inside its range and outside its deadzone** (`min`). The long-range launchers (Mk. II, III, IV) have one; inside it a missile isn't armed and deals **no damage** (the hangar chart shows 0 there). The range lamp on the weapon list is about the lock (dark: no target; green: it can fire; red: out of range or in the deadzone), and the marker over the target fills as the lock builds.
- **Launchers are weak for their class and range:** their sustained and burst DPS sit at the low end of the weapons that reach as far in the same class, because the missiles aim themselves.
- **Missiles** leave tilted up, climb (at most half way to the target), then dive on it, turning at a limited rate; a target that dies leaves them flying straight. They have **no damage falloff**: range only decides whether you may fire. The hit is a splash explosion like other rockets. Some rain down from high up (Mk. I, II, III, IV), **mod. B** flies low and flat, **mod. J** is a single heavy missile with a short range.
- **ML Mk. IV** (heavy) is clip-fed with no overheat: missiles trickle back while you fire.
- **IC-S Mk. IV mod. L** tags what it hits: your lock on it builds faster for a few seconds.
- Bots don't use launchers (they don't lock on).
- The host decides the lock and sends it in the snapshot's own state; the client uses the last one, so a launcher may start firing a snapshot later on screen than on the host.

## Fire groups

Every weapon belongs to any number of the **5 fire groups**, set in the Hangar (toggle each group pill per hardpoint; a weapon can be in several, or none). In a match:

- **1–5 select the active group**, one at a time. Weapons not in it are dimmed in the HUD.
- **LMB fires every weapon regardless of group, RMB fires the active group.** On a touch screen there is one fire button and a switch for which of the two it is ([ui-design.md](ui-design.md#touch)).
- A setting **swaps the buttons** (LMB active group, RMB all; on touch the big button fires the group).

This makes a loadout's groups presets to switch between (e.g. a close-range set and a long-range set on the same mech), not an on/off toggle per weapon. Default assignment: every weapon in group 1; split them in the Hangar.

## Balance

1. **In-class spread:** within a class, the best sustained DPS is at most about twice the worst. Burst DPS may differ much more (the clip-dump weapons).
2. **Same range, similar DPS:** weapons with similar effective range should have similar sustained DPS unless they trade it for something. Rockets get extra on-paper DPS to account for travel time. The machine guns get no premium for a big or missing clip.
3. **Projectiles are fast enough to hit at their range.** Sling is deliberately the slowest of them all.
4. **Weakest bot vs heavy:** even the weakest bot loadout must kill a heavy mech within about a minute (bots fire in bursts, spread their aim and rarely use the second group, so real DPS is well below the sustained number).

5. **Class steps:** the same role one class up (Needler, Vulkan-L, Vulkan-H; Laser, Laser-MX, Laser-HX) is worth about 20 % more sustained DPS.
6. **Closer range, more DPS.** Sustained DPS falls as optimal range grows (roughly 80 near 50 m to 40 near 200 m for a light weapon, scaled by the class step).
7. **A better DPS than a similar weapon is paid for in burst.** Streams (Needler, Vulkans) and sustained beams sit above the clip-dump weapons (Sling, Salvo, Cooker, Burst) at their range, which have the higher burst and alpha. Rockets stay well below a stream's burst; they have some burst because they are close range.
8. **Lock-on missiles are a bit worse** than the non-lock weapons at their range: lower sustained DPS and lower alpha than the cannon or beam of the same class.

Knobs: weapon damage in `data/weapons.json`, mech HP in `data/mechs.json`.

## Decisions

- **Weapon pass (balance review):** spread is now one tiny value everywhere, so the streams lost their built-in accuracy penalty: Salvo, Burst and Cooker were trimmed a little to compensate. Laser, Laser-MX and Laser-HX moved to cannon range with higher DPS (they were dominated by the Seers at long range and by the cannons and streams up close). **Laser-HY** is new (heavy, rapid beam, no clip). **Vulkan-H** got a 100-round clip, higher damage and a shorter range, so it is the heavy close-range stream; Laser-HY took over its continuous, no-reload role. Cooker's recharge is gentler. **SH-LD** has 6000 durability and a wall-sized plate (hit box and model together). **PLT-L** went to 16 %, applied fully to weapons and legs and at `armourTorso` (`data/game.json`) of that to the torso; FCS-M to 15 %. Armour is still capped at 50 %.
- **Long reloads for clip weapons.** Weapons that empty a clip and reload (Needler, Sling, Vulkan-L, Burst; the Seers' overheat) now reload for about 6–7 s, in line with the cannons. Each got a bigger clip and more damage per shot so sustained DPS is unchanged (within about 2 %); what changed is the rhythm: a longer burst, then a long window to punish. Vulkan-H, the lasers and the single-shot cannons were left alone, and Salvo and Cooker already recharge slowly.
- Close-range weapons keep full damage through the start of typical engagements. Needler outranges Sling both before falloff and at maximum reach. Pnch-R sets the sniper limit.

- **Alpha and dps weapons play differently:** the cannons (Pnch, Pnch-R) reload for 6–9 s and Pnch-S, Salvo and Cooker recharge slowly, with damage raised to keep their sustained damage about where it was. The idea is hit and run, or twisting the torso away while they come back, against dps weapons (Needler, Vulkans, Seers, Sling) that never stop. Salvo has no overheat or recharge delay, so holding fire after the initial volley uses each rocket as it refills.
- **Fire all is the main button:** LMB and the big touch button fire every weapon (the common case); the active group sits on the secondary button. Before, it was the other way round. The old swap setting keeps its name and now flips the new default, so anyone who had it on has the old layout back by turning it off.
- **Fire groups are membership, not an on/off toggle:** a weapon can sit in several groups; one group is "active" at a time (the number keys select it, replacing the previous one) and the group button (RMB by default) fires only that group. Reworked from the original "all groups on, 1–5 toggles one off" so a loadout can hold distinct weapon sets to switch between.
- **Ranges, projectile speeds, drop and splash were doubled** (projectile widths 2.5×) when mechs became 10–20 m tall, so a fight still spans a few mech heights to many; damage, rates and DPS are unchanged. Barrel lengths follow the mech scale.

- **Lock-on read as:** one lock per pilot (not per weapon), found by aim and angle, with per-weapon times. "Fire up to rain on the enemy" = steep climb then dive (`climb`, `angle` in the data); "does not rise high" = a low `climb` and shallow `angle`. The launchers have their own lock-on family of models ([models.md](models.md#weapon-models)). "Increases lock-on speed" = a hit tag like the mark, on the shooter's lock, for NPCs too. "No falloff" (asked later) = optimal range equal to max range with a floor of 100 %; a missile's flight path may be longer than its range (`lock.flight`), so a lob can still reach a target at the edge.
- The roster replaced an older one (Autocannon, Rocket Pod, Plasma Caster, Railgun, Missile Salvo, Flak). Saved loadouts with removed ids fall back to the first weapon of that class.
- **Single shot** = clip of 1 with a reload after every shot. Burst fires one rocket at a time while held, then reloads the whole clip when empty or on manual reload. Its damage falls gradually beyond optimal range.
- **Vulkan-H is a single-shot weapon like Pnch, with a very short reload** (0.03 s), and shows it. It is the dps end of the heavy class. It fires twice as fast as it once did with proportionally less damage per shot, so its dps is about the same.
- Seer is the old Laser's rapid-recharge fire; the new Laser is the single-shot beam.
- **"Increase weapon speeds"** was read as projectile speed (spread was not touched). Every projectile weapon got faster, keeping Sling the slowest and Pnch-R the fastest.
- **Vulkans** lost damage until their sustained DPS matched their range peers (Cooker, Burst, Pnch-S); Pnch was raised and Cooker lowered slightly so same-range medium weapons sit close together. Salvo stays a short-range burst weapon.
- Damage was raised across the board by one common factor to meet balance rule 2, instead of tuning each weapon.
- **Impact feedback is cosmetic and client-side:** own shots use the local ray, other pilots' tracers the end point the host sends (an end within a couple of metres of max range counts as ran out, since the muzzle is drawn from the interpolated pose). Terrain and structure hits show an impact too: the point is to see whether the weapon reaches.
- **"Lock-on through walls; launchers weaker because you don't aim; one standard lock time (3 s), not per missile; deadzone for long-range missiles, 0 damage on the chart":** the lock no longer checks line of sight. Launcher damage was cut so their sustained DPS sits at or below the lowest of the same-class weapons that reach as far (Mk. I and II near Seer-S, I mod. B and III near Pnch and Seer-M, IV near Pnch-S and Pnch-R, I mod. J below the close heavies). The deadzone was read as "the warhead isn't armed": `falloff` returns 0 inside `min`, so the chart, the loadout graph and the sim agree, as well as the launcher refusing a lock that close. Mk. II, III and IV have one; the short-range launchers don't.
- **"Terrain should be completely ignored while locking":** besides dropping the line-of-sight test, the lock no longer uses the aim point (a terrain hit); the host rebuilds the camera ray from the input's yaw and pitch (`lockRay`, `src/sim/lock.ts`) and picks whoever is nearest its centre, as seen from the camera. The rebuilt camera ignores the pull-in the real one gets from walls behind it.
- **Balance pass 2:** the numbers now follow the Balance rules 5–8. Streams (Needler, Vulkan-L, Vulkan-H) went up, the clip-dump weapons (Sling, Salvo, Cooker, Burst) down, and Salvo, Burst and the launchers fire slower, so their burst dps is a fraction of what it was. Vulkan-H is the top close-range stream, Laser-HY a notch under it with no reload. Missile launchers lost sustained DPS and alpha against the cannons and beams of their class (ML Mk. IV against Pnch-S and Pnch-R, Mk. I mod. J against Pnch-S). "Shorten the ML descriptions" was read as dropping the Lock-on line from the hangar; the delivery now says `Locks on`, and the dead zone stays a stat.
