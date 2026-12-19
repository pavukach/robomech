# Combat

Code: `src/sim/` (shared by host and predicting client), `src/scenes/GameScene.ts` (aim HUD).

## Damage

- The **host** is authoritative. Every hit is resolved against the target's hit zones: torso, left arm, right arm, legs, and **one box per weapon** around its model (sized by class, `weaponBox` in `data/game.json`: from behind the hardpoint to the muzzle; weapons that don't fire reach as far in front as behind). A weapon's box pitches with the aim like its model.
- **The whole hit goes to the part that was hit, and nothing else.**
  - Torso → torso HP. Legs → legs HP (once the legs are destroyed, leg hits go to the torso).
  - Arm → the **durability of the weapon on that arm**; arms have no HP of their own. If that weapon is already offline, the hit goes to the torso.
  - A weapon's box → that weapon's durability, wherever it is mounted. Shoulder and chest weapons sit over or in front of the torso, so they **shield it** from that side.
- An **offline weapon's box is gone**, like its model: shots pass on to whatever is behind it (the arm box still counts as above).
- A **stowed** weapon (swap) keeps its box where it is stowed ([models.md](models.md#ability-animation)), so the stowed set shields the back and wears down.
- A weapon at zero durability goes offline until respawn (HUD: `OFFLINE`).
- **Order of modifiers** on a hit: the attacker's passive damage bonus, the LKR mark on the target (only the marker's damage), the target's passive armour (in full on weapons and legs, a share of it on the torso); then a **barrier** (SH-HD) soaks what it can, and only the rest goes to the part ([weapons.md](weapons.md#support-weapons)).
- A **shield** (SH-LD) adds a hit box beside its arm: hits from that side land on it first and wear its durability, protecting the torso behind it. It stops covering once destroyed. With Guard on ([mechs.md](mechs.md#abilities)) the plate covers the front instead of the side.
- Friendly fire is off in team deathmatch; self-damage is off.
- **Lag compensation:** hitscan, projectiles and splash test targets where the shooter saw them, capped. See [netcode.md](netcode.md#lag-compensation).
- **Damage dealt** (kills, deaths, scoreboard, the HUD's live readout, end-of-match callouts: [ui-design.md](ui-design.md#hud)) credits the attacker with what was actually removed, not the raw hit — a shot that overkills an already-low part doesn't inflate the total.

## Repair

- **Self-repair:** press `H` (the repair button on touch) to start it, press again to cancel. **It only starts when something is damaged**: with everything (torso, legs, every weapon) at full there is no charge and no slowdown. After a **charge** of a few seconds it starts and runs on its own, with no key held, bringing **everything back to full** (torso, legs, every weapon); destroyed weapons and legs come back online as it goes. Each part gains the same share of its max per second, so `repair.time` is the time **from zero health to full**: a lightly damaged mech is done much sooner, and the repair ends by itself the moment nothing is damaged. **Any hit taken** (a barrier soaking it counts) cancels it, charging or under way, and the key must be pressed again. Firing any weapon cancels it too, and so does pressing the key again, in either phase. From the first moment held until it ends, **speed and reload speed are halved**. Others see a green cross on the pilot's tag. **Repair drones** show it on the mech: the charge summons three small drones that fly down and circle it, and while the repair runs they play green beams over its hull and legs; when it ends or is cancelled they fly off. Purely cosmetic: only the phase travels (a snapshot bit), every client picks its own orbits and beam spots (`src/render/Drones.ts`). The status strip shows `CHARGE n%` and then `REPAIR n%` with a bar under the word: the bar fills with the charge, then from the health the repair began at to full health, and the percentage is how far to **full repair** it is, not how much of a fixed time has passed. Numbers: `repair` in `data/game.json`.
- **Repair pack** (raid): a share of every part at once, the same way ([raid.md](raid.md)).
- **Regeneration** (RGN-M) and **leech** (EZ-D, [weapons.md](weapons.md#support-weapons)) heal the **most damaged working part**: the lowest share of its max among torso, legs and online weapons; what it can't take goes on to the next. They never bring a destroyed part back. Regeneration waits `regenDelay` seconds after the last hit.
- Whether anything is damaged (`needsRepair`) is an input of the movement step, so the host and the predicting client agree. The repair state is part of the movement state, so the predicting client slows down and reloads slower exactly as the host does; the host clears it on a hit and the client learns that from its snapshot.

## Aiming

The torso trails the camera, so the HUD shows two marks:

- **Dot** (fixed, screen centre): where the camera looks.
- **Cross** (red over an enemy, blue over a friend): where the weapons point. It leaves the dot while the torso turns and is clamped to the screen edge.
- The **range finder** under the cross reads the distance to what it is over.

Each weapon fires along the torso's forward direction, pulled toward the camera's aim point so shots land on the crosshair despite arm offsets. That pull **fades out as the torso lags**: full when nearly aligned, none when far off. It is also skipped when the aim point is very close or behind the weapon. One function (`weaponAim`) drives the host, the prediction and the cross, so the cross never lies.

## Match flow

- Deploying is **manual**: a pilot enters a match undeployed and picks a preset first; after a death, a short delay, then the pilot presses Deploy, at the spawn furthest from living enemies (bots redeploy by themselves). See [raid.md](raid.md#redeploying).
- A match ends at the time limit (and at the score limit, in the modes that have one).
- **Practice** bots turn their camera toward a target and fire once their torso has caught up.

## Decisions

- **"Make weapons bigger, so they can be reliably hit and/or used as shields":** models grew about 1.4× and every weapon got its own hit box, the arm ones included (that is how the arm's zone grew to match: the forearm box is unchanged). An offline weapon's box disappears rather than passing hits through, since nothing is drawn there any more.
- **"Button to heal yourself (hold H), 3 s to activate, then it repairs in another 5 s; damage resets activation", "full, 50 % penalty on moving and reload, an icon so others know":** once the charge is done the repair runs without holding the key (so a phone's thumbs stay free); a hit cancels it at any stage. The penalty covers the charge as well as the repair. Destroyed parts come back, as with the repair pack.
- **"Healing summons drones that circle and shoot green rays; cosmetic, positions not shared":** drones arrive with the charge (so the summon reads before the heal) and beam only once the repair is under way; a second snapshot bit tells the two phases apart. Three drones; orbits, circling direction and beam spots are random per client.
- **Shields keep only their plate box** (`cover`), no weapon box.
- **Bee-K rolled up** has only its body box: legs and weapons are retracted into the ball.
- The cross and the shooter's own tracers still read the mechs' movement colliders, not the hit boxes, so they don't see a barrel that sticks out past them; only the host resolves hits.
- **"Don't charge repair if everything is full; the percentage is to full repair, not static numbers; the time is for repair from 0 % health; a bar under CHARGING / REPAIRING":** `repair.time` is the time to heal from zero to full (every part gains the same share of its max per second), so the repair ends by itself when nothing is damaged instead of running a fixed time. With nothing damaged, holding the key does nothing. The percentage is read as progress from the health the repair started at to full (computed on the client for the display only); the bar under the word fills with the charge, then with that progress.
- **"Shooting yourself also cancels healing; heal click starts/cancels it instead of holding":** read as: a shot fired by your own weapons (not damage dealt to yourself, which doesn't exist) cancels a repair, charging or under way, like a hit does. The key is a toggle: one press starts (only when something is damaged), the next cancels. The press travels as a one-tick flag in the input, like jump, so the prediction and the host agree.
