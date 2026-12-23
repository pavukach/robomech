# Raid

Code: `src/sim/Raid.ts` (host), `src/sim/npcBoxes.ts`, `src/content/npcs.ts`, `src/render/Npcs.ts`, `src/models/npcs.ts`, mode hooks in `src/sim/HostSim.ts`. Numbers: `data/npcs.json`, `data/raid.json`.

Raid is the only mode for now. Free-for-all and team deathmatch are still in the sim, just not offered.

## Rules

- **Everyone for themselves, against the machines.** NPCs spawn and hunt the pilots. The pilot with the most **score** when the time runs out (5 minutes) wins. There is no score limit.
- **Score comes from:** killing an NPC (its own value), killing another pilot (worth as much as the boss, `playerKill`), and picking up a **remnant** (`playerRemnant`, so a pilot kill and its remnant are worth 300 + 150).
- A destroyed pilot leaves a **remnant** worth score. Anyone drives over it to take it. It expires after a while, so fights near it are a decision. NPCs leave no scrap.
- An **engineer** leaves a **repair pack** (a green crate with white crosses, [models.md](models.md#pickups)) where it dies: whoever drives over it gets a share of every part back, torso, legs and weapons, the way a self-repair does ([combat.md](combat.md#repair)): a destroyed weapon (or legs) comes back online with that share.
- Pilots can be killed by NPCs as well as each other; a pilot killed by an NPC pays nobody except through the remnant on the ground.

## NPCs

Small waves arrive at random points: most **parachute in** from the sky, **flyers** (drones) simply arrive from above. Armed ones fall, land, then drive at the nearest pilot (preferring one in sight), stop at their own standoff distance and shoot; suicide ones drive straight into a pilot. The number alive is low and capped (the cap grows a little with the number of pilots), counted in **cost**: a small NPC takes less of it. **Nothing piles up:** besides the cost cap there is a **head cap** (`headCap` plus `headPerPlayer` per pilot, set high so it only stops swarms of cheap ones) and a **`max` per type** (it grows by half for each further pilot), so no one kind can fill the field. A wave spawns a **budget of cost** (`waveCost`), not a fixed number of NPCs, so the population stays about the same however fragile the roster is.

**Movement.** Every NPC is a box moved by a character controller (host only), standing and falling on the real ground. **Everything that moves is solid to everything else**: mechs, NPC hulls and each other block one another, and whoever runs into another **shoves** it along the blocked part of its move, by mass share (mechs by capsule volume, NPCs by hull volume): a Goliath barges a crawler aside, a Wisp leans on a siege tank in vain. A hull lower than a mech's step (about 4 m: crawlers, scouts, tanks) is simply **walked over** by the mech's controller instead. Turret and barrel boxes catch shots but never block anyone. Getting nowhere for a moment, an NPC turns away and drives free.
- **Ground** vehicles slide along walls, drive up slopes up to `climb` degrees and over ledges up to `step` (`data/raid.json`), fall off edges, and rest on their whole box, so they roll over a hole narrower than themselves. The host **rests the hull on the ground like a rigid body**: it feels the terrain on a grid under the hull (3 across, 5 along) and stands on the three highest supports around its centre, so it lies flat on a slope, bridges holes and dips, balances on a crest and tips over it once its centre passes (when balanced, it keeps the tilt it has). The tilt is eased, and the hull sits as low as it goes with no part of its bottom underground, instead of hanging on its upright controller box. The tilt is part of the NPC's pose (snapshot, hit boxes, muzzle).
  Their limits are about a mech's (`climb`, `step`), a type may override them (crawlers step higher), and an NPC **looks ahead** at the terrain: a slope or ledge it cannot cross makes it turn away before it gets there, instead of pushing into it.
- **Hover** vehicles have no gravity: a spring holds the hull `hover` metres over the highest ground under and just ahead of it, so they glide over holes, ditches and small obstacles, and climb a hill before they reach it. They bob and lean into their movement (host-side, part of the pose like a ground hull's tilt).
- **Flyers** are hover vehicles that move in any direction: they close to their standoff distance, **circle** the target (flipping the way every few seconds, and when blocked) and keep the hull turned to it, with eased velocity so they drift. Inside firing range they slow to `attackSpeed` of their speed (drones all but hang still to shoot).
- **Walkers** (crawlers) have four separate legs that swing and lift in diagonal pairs, driven by the ground speed (render only).

**Hit boxes.** What is drawn is what is hit: the **hull** box (tilted with the hull), and for an armed NPC the **turret** box (it turns with the turret) and the **barrel** box (along the gun). They all wear the same NPC. The host tests rays and splash against them, the clients keep colliders for aim (`src/sim/npcBoxes.ts`, shared).

**Turrets.** The turret aims on its own: it turns toward the target at its own rate while the hull drives (and keeps its heading while the hull turns under it), the gun elevates within its limits (raised for a ballistic shell's drop), and it fires from the muzzle once the gun is on target, whatever the hull is doing. Turret and gun are a two-axis mount **on the tilted hull**: the gun's aim is a world direction, its turret yaw and gun pitch on the hull follow from it, and the elevation limits are the mount's, so they tilt with the hull (nose-down on a slope, it can depress further downhill). Shells leave the drawn muzzle along the drawn barrel. A target outside the gun's elevation limits is not shot at. With no target the turret eases back forward. The gun's pivot sits **above the turret roof between two cheeks**, with a short breech, so the barrel stays clear of the hull at full elevation (a sniper's reaches 45°, a drone's chin gun points 75° down).

| NPC | Role |
|---|---|
| `scout` | Light, fast, a Sling-like gun. Little score. |
| `tank` | Medium, plasma shells with splash. |
| `bot` (CRAWLER) | Tiny, fast walker with a weak rapid gun; each dies to a few hits. |
| `drone` | Flyer with a blaster (small fast bolts, no splash): hovers high, circles, fires down. |
| `slingerer` | Hover tank with a Sling gun that fires in **bursts** of five, then pauses: glides over terrain, keeps its distance. |
| `sniper` | Slow tank with a very long gun (the Pnch-R's shell) that outranges everything but needs seconds between shots; at most two alive. |
| `breacher` | Suicide tank: fast, no gun, a charge on its back. It drives into a pilot and explodes: splash damage to pilots and structures, none to NPCs, no score for anyone. Shoot it first. |
| `hauler` | Harmless transporter: no gun, wanders between random points. A little score. |
| `engineer` | A hauler that carries repairs: leaves a repair pack. |
| `dummy` | A bulky unarmed target for the [tutorial](tutorial.md); never spawns in waves (`max` 0). |
| `siege` | An elite boss: slow, huge HP, long range cannon, high score. Rare, and never more than one alive. |

An NPC's gun is one of the projectile weapons from `data/weapons.json` (so its shells look and fly like a player's), with its damage scaled by the NPC and, optionally, `gun` overrides in `data/npcs.json` for how the shot looks and flies (the clients read the same overrides). NPC shells fly through other NPCs. The pilots' passive damage bonus applies to NPCs; slow and mark do not.

Practice is a raid too: the AI pilots fight the NPCs and each other.

## Redeploying

Pilots **enter a match undeployed**: they pick a preset on the first-deploy menu ([ui-design.md](ui-design.md#hud)) and press `DEPLOY`, which spawns them like a redeploy. Bots deploy at once.

A destroyed pilot **deploys by hand**. The panel shows the timer; once it is out `DEPLOY` unlocks. The five presets are right there, as in the hangar ([ui-design.md](ui-design.md#preset-choice)): the selected one in the middle, the others beside it, every name in a row, arrows to move. The pilot can pick another preset at any time; the host builds the new mech, with its own hit boxes and weapons, when the pilot deploys. Everyone sees the new model.

## Decisions

- **"Tanks adhere to slopes and tilt, collide normally, don't drop into small holes"** (every NPC): the forward ray and the centre ground ray gave way to a character controller with the hull's box. Mechs passed through NPCs then (superseded below), since a mech's movement is predicted on its client and an NPC's position there is only interpolated; the tilt is client-side only, so the wire format didn't change.

- **"Proper colliders and physics for enemies", "more enemies":** one box per NPC became hull, turret and barrel boxes that move with what is drawn; hover and fly motion (spring over the ground, any-direction steering) joined the ground controller. New types are data entries plus a model: crawlers, drones, slingerers (hover), snipers, breachers (suicide). The suicide blast reuses the splash code with a synthetic shell. Hull boxes got shorter (they no longer include the turret), the models were redrawn to fill them. A breacher goes off when it touches a pilot. Spawn caps now count NPC `cost`, not heads. No wire change: type index, position, yaw, turret yaw and gun pitch were already enough, so the lean and bob of hover vehicles are client-only.
- **"NPCs are normal moving colliders, pushing works, mechs go over tanks":** NPC hulls now block mechs too (they used to pass through), on the host and in the client's prediction (the client's hull collider sits where the NPC is drawn, so a push or a moving NPC can cost a small correction). Pushing is a host-side shove after each controller move (`HostSim.pushFrom`), not a rigid-body simulation: deterministic movement and prediction stay as they were, and a pushed mech learns its new place from the snapshot. Hover NPCs look for the ground below them, not the top of a bridge over them.
- **Slingerer bursts:** an NPC may fire a volley (`burst` shots, `burstGap` apart, then the `interval` pause), like the player's Sling clip; damage per shot was lowered so its DPS stays about the same.
- **Spawn rate after the new enemies:** a wave used to be 1–2 NPCs. With cheap, fragile types (crawlers, drones) in the mix they died faster than they came, so fewer were alive at any time, though each wave had more bodies. Waves now spend a cost budget (2–3.5, every 12 s) until it or the cap is used.
- **"More reward for killing other players":** a pilot kill went from a tank's worth to a siege's (`playerKill`); the remnant left behind is unchanged.
- **"Make heal also heal weapons, probably also restore them":** the repair pack restores the same share of every part, weapons included, and brings destroyed ones (and destroyed legs) back online with that share.
- **"Taking their remnants"** was read as the pickup left by a destroyed pilot (and by destroyed NPCs): a collectible worth score, not a heal or an ammo refill.
- **"Simple tanks and such"**: three tank types with the same AI and different numbers. Adding one is a data entry.
- **Practice** also runs the five-minute raid, so the whole mode can be tried offline.
- **Fewer NPCs, sieges as bosses:** fewer and smaller waves, a lower cap, and a `max` of one alive for the siege (its spawn weight is also the lowest).
- **"Do not drop scraps"** was read as removing scrap entirely; the pilot's remnant stays.
- **Aiming turrets:** the hull still turns to face the target while holding at standoff (it looks deliberate and keeps the front toward the pilot); the turret is stabilized in world yaw. Turret yaw and gun pitch share one rate, `turretTurn`.
- **"Tanks levitate, look bad on steep hills, the gun is not where the shot comes from":** the tilt was client-only and the hull stood on its upright controller box (on a slope its uphill edge, plus the controller's skin), while the host fired from an untilted gun, at the host's present time, from NPCs drawn on the delayed timeline. Now the host owns the tilt and the sit-down (and the hover lean and bob), the snapshot carries the tilt, the gun mount is solved on the tilted hull for the drawing, the hit boxes and the muzzle alike, and clients spawn an NPC shot when their timeline reaches its tick, then let it catch up ([netcode.md](netcode.md#wire-format)). The controller box stays upright: it is only for moving and blocking. Tilt now goes up to about 70° (it was capped at 34°, below the `climb` limit). The four-corner tilt with its "corner over a hole" guess then still wobbled on uneven ground (the guess flipped between corners, and a crest between the corners was ignored); it became the resting plane above.
- **Transporters** are plain data entries (`weapon` left out makes an NPC unarmed). The engineer's `drop: "heal"` is the only thing that makes a pack; its size is `healShare` in `data/raid.json`.
