# Combat

Code: `src/sim/` (shared by the host and the predicting client), `src/scenes/GameScene.ts` (HUD aim). **This is the spec; code must match** (see `AGENTS.md`).

## Damage model

- The **host** is authoritative. Every hit is resolved on the host against the target's four hitboxes: torso, left arm, right arm, legs.
- Damage is tracked per component. A hit on a destroyed arm or leg goes to the torso instead.
- Friendly fire is off in Team Deathmatch. Self-damage is off.
- **Lag compensation:** hitscan, projectiles and splash all test targets at the pose the shooter saw (their render tick), capped at 0.6 s. See [netcode.md](netcode.md#lag-compensation).

## Weapon durability

Every weapon has its own HP (`hp` in [weapons.md](weapons.md)), separate from the component HP.

- A hit on a component also deals **40 %** of its damage (`WEAPON_WEAR` in `HostSim.ts`) to **one weapon**: the one mounted on that component and nearest to the impact point.
  - An arm usually has a single weapon. A torso can have up to three (Goliath shoulders and chest), so shoulder weapons are the exposed ones.
  - The component still takes the full damage as well. Wear is extra.
- At 0 HP the weapon goes **offline** (HUD: `OFFLINE`, greyed) until the mech respawns. The rest of the mech keeps fighting.
- Weapon HP is part of the pilot's own snapshot state, so prediction knows a weapon is offline. The HUD shows `WEAPON OFFLINE` when it happens.
- Respawn restores full weapon HP, ammo and component HP.

Typical numbers: a Wisp shoulder Cooker-PL (320 HP) is offline after 800 damage on the Wisp's torso (1300 HP).

## Aiming

The torso trails the camera, so there are **two** points to read:

- **Dot** (amber, fixed at the screen centre): where the **camera** looks. Mouse input moves the camera instantly.
- **Cross** (grey, red over an enemy, blue over a friend): where the **weapons** point. It sits on the dot when the torso has caught up and moves away from it while the torso turns. It is clamped to the screen edge (and flips when the target direction is behind the camera).
- The **range finder** under the cross reads the distance from the torso to what the cross is over.
- The legs compass shows the same dot: the camera heading relative to the torso.

### How shots are aimed

Each weapon fires along the torso's forward direction. Normally it is pulled toward the camera's aim point so shots land on the crosshair despite the arm offsets (the old behaviour). That pull **fades out as the torso lags**:

| camera − torso yaw | convergence |
|---|---|
| ≤ 3° | full (shots go to the aim point) |
| 3° – 10° | linearly less |
| ≥ 10° | none: shots go straight along the torso |

Convergence is also skipped when the aim point is under 4 m away or behind the weapon. The same function (`weaponAim` in `src/sim/shots.ts`) drives the host, the prediction and the cross.

Turn rates: [mechs.md](mechs.md#turning).

## Match flow

- Respawn after 5 s at the spawn point furthest from living enemies.
- Free-for-all and Team Deathmatch, with a score limit and a time limit. A match ends when either limit is reached.
- **Practice** is an offline match against simple bots. Bots turn the camera toward their target and fire once their torso has caught up.
