# Raid

Code: `src/sim/Raid.ts` (host), `src/content/npcs.ts`, `src/render/Npcs.ts`, `src/models/npcs.ts`, mode hooks in `src/sim/HostSim.ts`. Numbers: `data/npcs.json`, `data/raid.json`.

Raid is the only mode for now. Free-for-all and team deathmatch are still in the sim, just not offered.

## Rules

- **Everyone for themselves, against the machines.** NPCs spawn and hunt the pilots. The pilot with the most **score** when the time runs out (5 minutes) wins. There is no score limit.
- **Score comes from:** killing an NPC (its own value), killing another pilot, and picking up a **remnant**.
- A destroyed pilot leaves a **remnant** worth score. Anyone drives over it to take it. It expires after a while, so fights near it are a decision. NPCs leave no scrap.
- An **engineer** leaves a **repair pack** (green) where it dies: whoever drives over it gets a share of their torso and leg HP back.
- Pilots can be killed by NPCs as well as each other; a pilot killed by an NPC pays nobody except through the remnant on the ground.

## NPCs

Small waves **parachute in** from the sky at random points. Armed ones fall, land, then drive at the nearest pilot (preferring one in sight), stop at their own standoff distance and shoot. On the ground an NPC is **a box driven by a character controller** (host only): it slides along walls, drives up slopes up to `climb` degrees and over ledges up to `step` (`data/raid.json`), falls off edges, and rests on its whole box, so it rolls over a hole narrower than itself instead of dropping in. Mechs and other NPCs block it; mechs are not blocked by NPCs. Getting nowhere for a moment, it turns away and drives free. Clients **tilt the hull to the ground** under its four corners (a corner over a hole is ignored), render only. The **turret aims on its own**: it turns toward the target at its own rate while the hull drives (and keeps its heading while the hull turns under it), the gun elevates within its limits (raised for a ballistic shell's drop), and it fires from the muzzle once the gun is on target, whatever the hull is doing. A target outside the gun's elevation limits is not shot at. With no target the turret eases back forward. The number alive is low, capped, and grows a little with the number of pilots.

| NPC | Role |
|---|---|
| `scout` | Light, fast, a Sling-like gun. Little score. |
| `tank` | Medium, plasma shells with splash. |
| `hauler` | Harmless transporter: no gun, wanders between random points. A little score. |
| `engineer` | A hauler that carries repairs: leaves a repair pack. |
| `siege` | An elite boss: slow, huge HP, long range cannon, high score. Rare, and never more than one alive. |

An NPC's gun is one of the projectile weapons from `data/weapons.json` (so its shells look and fly like a player's), with its damage scaled by the NPC. NPC shells fly through other NPCs. The pilots' passive damage bonus applies to NPCs; slow and mark do not.

Practice is a raid too: the AI pilots fight the NPCs and each other.

## Redeploying

Pilots **enter a match undeployed**: they pick a preset on the first-deploy menu ([ui-design.md](ui-design.md#hud)) and press `DEPLOY`, which spawns them like a redeploy. Bots deploy at once.

A destroyed pilot **deploys by hand**. The panel shows the timer; once it is out `DEPLOY` unlocks. The five presets are right there, as in the hangar ([ui-design.md](ui-design.md#preset-choice)): the selected one in the middle, the others beside it, every name in a row, arrows to move. The pilot can pick another preset at any time; the host builds the new mech, with its own hit boxes and weapons, when the pilot deploys. Everyone sees the new model.

## Decisions

- **"Tanks adhere to slopes and tilt, collide normally, don't drop into small holes"** (every NPC): the forward ray and the centre ground ray gave way to a character controller with the hull's box. Mechs pass through NPCs as before, since a mech's movement is predicted on its client and an NPC's position there is only interpolated; the tilt is client-side only, so the wire format didn't change.

- **"Taking their remnants"** was read as the pickup left by a destroyed pilot (and by destroyed NPCs): a collectible worth score, not a heal or an ammo refill.
- **"Simple tanks and such"**: three tank types with the same AI and different numbers. Adding one is a data entry.
- **Practice** also runs the five-minute raid, so the whole mode can be tried offline.
- **Fewer NPCs, sieges as bosses:** fewer and smaller waves, a lower cap, and a `max` of one alive for the siege (its spawn weight is also the lowest).
- **"Do not drop scraps"** was read as removing scrap entirely; the pilot's remnant stays.
- **Aiming turrets:** the hull still turns to face the target while holding at standoff (it looks deliberate and keeps the front toward the pilot); the turret is stabilized in world yaw. Turret yaw and gun pitch share one rate, `turretTurn`.
- **Transporters** are plain data entries (`weapon` left out makes an NPC unarmed). The engineer's `drop: "heal"` is the only thing that makes a pack; its size is `healShare` in `data/raid.json`.
