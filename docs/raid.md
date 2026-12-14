# Raid

Code: `src/sim/Raid.ts` (host), `src/content/npcs.ts`, `src/render/Npcs.ts`, `src/models/npcs.ts`, mode hooks in `src/sim/HostSim.ts`. Numbers: `data/npcs.json`, `data/raid.json`.

Raid is the only mode for now. Free-for-all and team deathmatch are still in the sim, just not offered.

## Rules

- **Everyone for themselves, against the machines.** NPCs spawn and hunt the pilots. The pilot with the most **score** when the time runs out (5 minutes) wins. There is no score limit.
- **Score comes from:** killing an NPC (its own value), killing another pilot, and **picking up scrap**.
- **Scrap** drops where an NPC dies (several pieces, each worth a little), and a destroyed pilot leaves a **remnant** worth more. Anyone drives over it to take it. It expires after a while, so fights near scrap are a decision.
- Pilots can be killed by NPCs as well as each other; a pilot killed by an NPC pays nobody except the scrap on the ground.

## NPCs

Waves **parachute in** from the sky at random points: they fall, land, then drive at the nearest pilot (preferring one in sight), stop at their own standoff distance and shoot. Obstacles are steered around, not climbed. The number alive is capped and grows with the number of pilots.

| NPC | Role |
|---|---|
| `scout` | Light, fast, a Sling-like gun. Many, little score. |
| `tank` | Medium, plasma shells with splash. |
| `siege` | Slow, huge HP, long range cannon. Rare, high score. |

An NPC's gun is one of the projectile weapons from `data/weapons.json` (so its shells look and fly like a player's), with its damage scaled by the NPC. NPC shells fly through other NPCs. The pilots' passive damage bonus applies to NPCs; slow and mark do not.

Practice is a raid too: the AI pilots fight the NPCs and each other.

## Redeploying

A destroyed pilot **deploys by hand**. The panel shows the timer; once it is out `DEPLOY` unlocks. Before that (or after) the pilot can open the preset carousel (the same one the hangar uses: the mech on show, stats, the five presets) and pick another preset; the host builds the new mech, with its own hit boxes and weapons, when the pilot deploys. Everyone sees the new model.

## Decisions

- **"Taking their remnants"** was read as the pickup left by a destroyed pilot (and by destroyed NPCs): a collectible worth score, not a heal or an ammo refill.
- **"Simple tanks and such"**: three tank types with the same AI and different numbers. Adding one is a data entry.
- **Practice** also runs the five-minute raid, so the whole mode can be tried offline.
