# Models

Shapes: `src/models/`. Rig, animation, materials: `src/render/MechModel.ts`. Maps and their destruction: [destruction.md](destruction.md).

## Models as code

There are no asset files. Every mech and weapon is a function that places primitives; geometry is built when the game loads, so editing the code and reloading regenerates the model.

| File | Holds |
|---|---|
| `src/models/kit.ts` | Primitives, merged into one flat-shaded geometry per material |
| `src/models/mechs.ts` | One spec per chassis: leg rig plus a function per bone |
| `src/models/weapons.ts` | One function per weapon model |
| `src/models/viewer.ts`, `models.html` | Dev viewer |

**Viewer:** `npm run dev`, open `/models.html`; edits hot-reload. Options in the query string, listed at the top of `viewer.ts` (`show=mechs|weapons|<chassis>`, `walk`, `pitch`, `dead`, `cam`, `zoom`, `w`).

**Primitives:** `block` (box with taper, shift, chamfer), `band` (accent stripe around a block), `rod` (prism between two points: barrels, joints), `hull` (convex hull of points), `panel` (plate through four points). `mirror: true` adds the x-mirrored copy.

## Scale

Mechs are 10–20 m tall ([game-design.md](game-design.md#scale)). Model code is written at 1/`mechScale` of that (`data/game.json`): `designChassis()` gives it the chassis with every length divided by the scale, and `MechModel` scales the whole rig back up. So model numbers stay small and easy to tweak, while the sim, camera and effects use real metres. Weapon models are built the same way; the standalone `WeaponModel` (hangar) stays at design size.

## Style

- **Low poly, flat shaded.** No smooth normals, no textures. Few-sided prisms.
- **Chamfer, don't round.** Bevels and tapers make wedges and slopes.
- **Readable silhouette per class.**
- A model picks a **material slot**; the renderer sets the colour: `body` (chassis colour), `dark` (frame, joints), `metal` (barrels), `accent` (player or team colour), `glass` (visors), `glow` (the weapon's colour, emissive). A dead mech darkens and stops glowing.

## Fit rules

Models are drawn around the gameplay data; they never set it.

- Parts stay roughly inside their hitboxes; small parts may poke out.
- Thigh and shin lengths are computed from hip height and the rest pose, so soles touch the ground and feet stay level.
- **Each arm pivots at its hardpoint**, so a drawn muzzle is exactly where the sim fires from.
- Weapons are built along +Z with the origin at the hardpoint and the muzzle at the class barrel length (`data/game.json`). Cross-sections scale by class, times `weaponScale`; the shield plate is sized to its arm and skips that factor.
- Each weapon has a hit box per class (`weaponBox`, [combat.md](combat.md#damage)) that follows the model's pose, stowed or out; models stay roughly inside it.
- Shoulder hardpoints above the torso get a pylon.
- The right side is the mirror of the left.

## Chassis

- **Wisp:** scout. Wedge cockpit with a sloped visor, dorsal fin, antenna, jump-jet nozzles, slim arm pods, reverse-joint bird legs.
- **Bastion:** line mech. Broad chest, head sunk into it, vented backpack, pauldrons, heavy forearms, human legs.
- **Ferret:** dasher. Low swept wedge with a sloped visor, twin booster nozzles at the back, human legs, Wisp's arm pods.
- **Ibex:** jumper. Narrow chest, tall pistons on a back rack, long reverse-joint legs with a spring down each shin.
- **Janus:** swapper. Bastion's legs, a visor on the front *and* the back, the top set on the roof, a back rack with a clamp per stowed top weapon.
- **Bee-K:** a faceted ball (the torso's half height is its radius) split at the equator: the upper half, with the visor and the weapon sockets, turns with the torso; the lower half, with the equator stripe, keeps the legs' heading (`base` in the spec). It stands on four **spider legs**: each leaves a socket sunk into the ball a little below its centre, splayed diagonally (front pair forward and out, back pair back and out); the thigh rises to a knee a little above the socket and a long tapering shin reaches down and out to a claw tip. The side weapons sit high on the upper half, clear of the front knees; all weapons retract into the ball when it rolls.
- **Goliath:** fortress. Wide hull with a sloped front plate, visor under a brow, chest turret socket, exhaust stacks, huge arm housings, thick legs.

## Animation

In a match the feet step on the real ground:

- **Planted feet stay put** in the world (no sliding); a two-bone IK reaches each one, leaning the leg sideways when the foot is not under the hip, and the sole lies along the ground.
- **A foot steps** once it drifts too far from its ideal spot: under its hip, led by the mech's velocity, so it lands half a step ahead. A ray down finds the landing; a spot too far up or down (a wall, a drop) falls back to under the hip.
- **Gait:** the legs form two groups (left / right; diagonal pairs on Bee-K) that take turns: one only lifts while every foot is down, unless a foot is far off. Faster walking means quicker, longer steps, but a step never swings faster than a floor: a fast mech (Wisp, Ferret) takes longer strides instead, up to what its legs reach.
- **The step is an arc** that clears the higher end by a lift that grows with the step, rising before it moves across when stepping up a ledge.
- **The body adapts:** hips and torso sink a little so the lowest foot can still be reached. Render only: the sim's position and muzzles don't move.
- **Hip joints** are per chassis (`hipJoints` in the spec, default one pair at `legX` facing forward). A joint may turn its leg's plane outward (`yaw`): the leg then steps and solves its IK in that plane, and without ground its walk cycle swings it about the vertical.
- Leaving the ground, rolling up or respawning lifts the feet; they plant again under the hips on landing.

With no ground to ask (menus, the hangar) the legs play a walk cycle on a level floor (the knee folds on the swing half of the stride, in either direction).

Shared: bob, tucked legs when airborne, kneel and slump when dead. Arms and torso weapons pitch with the aim.

### Ability animation

Models read `Pose.mode`. **Bee-K** rolled up: legs shrink into their sockets and the weapons sink into the ball's centre, shrinking as they go (both hidden once in), the ball drops to rest on the ground and spins the way it actually moves (about the axis across its velocity, by distance over radius), so a curve or a skid shows, and eases back upright when unrolled, the legs and weapons coming back out. **Janus** moves the stowed set instead of hiding it, eased both ways: top weapons (shoulders, top) **fold back onto the back rack**, muzzle up; arm weapons **slide back along the forearm and turn**, muzzle to the rear (outward through the turn). Stowed weapons stop aiming, but arm ones still pitch with their arm. The poses are `stow` on each hardpoint in `data/mechs.json`, and one function (`weaponPlace` in `src/sim/kinematics.ts`) places a weapon for both the model and its hit box. Shield plates stay put; destroyed weapons still disappear. `models.html?show=beek&mode=1` shows the rolled pose, `show=janus&mode=1` the other set stowed.

## NPC models

`src/models/npcs.ts`: one hull per `model` in `data/npcs.json`: `tank` (tracked hull; also the scout and siege), `sniper` (tank with stabilizer legs and a long gun), `hover` (skirt with a thruster at each corner), `drone` (quadcopter with rotor discs and a chin turret), `bot` (small four-legged walker), `bomber` (wedge with a charge and spikes), `hauler` (cab and cargo box, with a cross and beacon on the engineer), plus a parachute canopy that shows while it drops. Everything is sized from the NPC's hit box (so model and hit box agree): the **hull fills its box**, its top at twice the half height, and the turret and gun sit above it. Viewer: `models.html?show=npcs` (turrets shown turned and raised).

An armed hull is three parts, nested hull → turret → gun: the **turret** yaws about its ring on the hull roof, the **gun** pitches about its trunnion. The trunnion sits **above the turret roof between two cheeks**, with a short breech behind it and a mantlet block in front, so the barrel stays clear at full elevation (no breech through the roof, no barrel through the hull). The pivots, the turret box, the barrel box and the gun length come from one place, `npcRig` in `src/content/npcs.ts`, which the sim also uses for the muzzle and the hit boxes, so shells leave the drawn barrel and shots hit the drawn turret. The renderer smooths turret yaw and gun pitch like the hull, and kicks the barrel back along its axis on each shot. The hull's tilt (to the ground, or a hover vehicle's lean and bob) comes from the host; the renderer solves the turret yaw and gun pitch on the tilted hull from the gun's world direction (`npcGimbal`, `src/sim/npcBoxes.ts`).

## Pickups

`src/models/pickups.ts`: **framed crates**, a dark bar along every edge so they read as objects, turning slowly and bobbing over the ground. The **repair pack** is a green crate with a lit white cross on each side and on top; a pilot's **remnant** is a bigger steel crate with a lit band round its middle and a lit plate on top. Viewer: `models.html?show=pickups`.

## Weapon models

| Model | Used by |
|---|---|
| `smg` | Needler |
| `laser` | Laser, Laser-MX, Laser-HX, Laser-HY |
| `seer` | Seer-S, Seer-M |
| `revolver` | Sling |
| `pod` | Salvo (2 × 2 missile box) |
| `salvo` | Burst (3 × 2 missile box) |
| `plasma` | Cooker |
| `cannon` | Pnch |
| `twin` | Pnch-S |
| `rail` | Pnch-R |
| `gatling` | Vulkan-L, Vulkan-H |
| `shield` | SH-LD: a plate beside the arm, modelled for the left arm and mirrored on the right |
| `dome` | SH-HD: an emitter housing with a dish; the bubble itself is drawn by the mech |
| `cryo` | IC-S Mk. IV |
| `lock` | LKR II |
| `plate` | PLT-L |
| `module` | SRV-L, FCS-M, LDR-M (the glow colour tells them apart) |

Weapons that share a model differ only in class scale and barrel length. Weapons are drawn big enough to be hit and to cover what is behind them ([combat.md](combat.md#damage)); the hangar shows them at their old framing.

## Decisions

- **"Models as code, regenerable and easy to tweak"** was read as models built at load time from code, not as a generator that exports assets.
- **"Low poly"** = flat shading, low-side prisms, chamfered and tapered blocks.
- **Arm pivot moved to the hardpoint** so the drawn and real muzzle agree when aiming up or down.
- **"Make weapons bigger"** (about 1.4×): cross-sections via `weaponScale`, and the barrel lengths in `data/game.json` grew by the same factor, so muzzles (where shots start) moved forward with the drawn ones. Janus's shoulders moved outward to clear the bigger top weapon.
- **"Swapped weapons move instead of disappearing":** top weapons stand muzzle-up on a back rack (a quarter fold back that swings round the torso), arm weapons slide back and half-turn so the muzzle points rearwards. A shield plate has nothing to stow and stays beside its arm (it covers whether stowed or not, as before).
- The silhouettes (scout / line / fortress, reverse-joint Wisp) were chosen in this remake.
- **"Spider-like Bee-K legs, attached to the torso":** the legs moved from under the ball to sockets on it, with splayed leg planes (a rig feature any chassis can use). Since the legs are now fixed to the ball, the hips no longer pitch along the feet; the long legs reach instead. The legs reach well beyond the legs' hit box (`legBox`); that box was left as it is.
- **"Bigger steps so fast mechs don't move their legs like crazy":** the swing time has a higher floor (the steps lengthen with speed instead), capped so a foot never lands beyond the leg's reach; the menu walk cycle follows the same rule. **Bee-K's knees** sit lower (a less steep thigh at rest).
- **"Step properly on elevated places"** was read as planted feet with gait-coordinated stepping (not a faster walk cycle). Its constants are pure animation and live in `MechModel.ts`, not `data/`. A remote mech counts as airborne only when it is also well above the ground, so climbing a slope doesn't tuck its legs.
