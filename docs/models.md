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

Mechs are 10–20 m tall ([game-design.md](game-design.md#scale)). Model code is written at 1/`mechScale` of that (`data/game.json`): `designChassis()` gives it the chassis with every length divided by the scale, and `MechModel` scales the whole rig back up. So model numbers stay small and easy to tweak, while the sim, camera and effects use real metres. Weapon models are built the same way; the standalone `WeaponModel` (hangar) stays at design size and turns about the centre of its own footprint (seen from above), not about the hardpoint.

## Style

- **Low poly, flat shaded.** No smooth normals, no textures (but for decals, drawn by code: [cosmetics.md](cosmetics.md)). Few-sided prisms.
- **Chamfer, don't round.** Bevels and tapers make wedges and slopes.
- **Readable silhouette per class.**
- A model picks a **material slot**; the renderer sets the colour: `body` (chassis colour, or a bought paint), `dark` (frame, joints), `metal` (barrels), `accent` (player or team colour), `glass` (visors), `glow` (the weapon's colour, emissive). A dead mech darkens and stops glowing.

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

Every chassis has its own model; variants keep a family resemblance (Kestrel ~ Wisp, Paladin ~ Bastion, Goliath-L and Bulwark ~ Goliath) but differ in head, plates and shoulders.

- **Wisp:** scout. Wedge cockpit with a sloped visor, dorsal fin, antenna, jump-jet nozzles, slim arm pods, reverse-joint bird legs.
- **Kestrel:** raptor. Longer raked bird legs with three talons and a knee spur, a pointed beak with a bubble canopy, V-tail fins and a sensor boom (no jets), swept wing plates over the shoulders, blade arm pods with a fin.
- **Ferret:** dasher. Low hammerhead body (widest at the front) with three eye lenses, side intakes, two big boosters angled down at the back; crouched human legs with swept knee guards, skate feet; slatted arm pods with chin blades.
- **Bastion:** line mech. Boxy: square chest with a vented front slab, a low wide helmet with a sensor box each side, squared pauldrons, a backpack with vent grilles, hip skirts, human legs.
- **Paladin:** knight. V-shaped chest with a keeled breastplate, a tall helm with a T visor and a crest, layered pauldrons flared up, a tabard in front and a cape behind, pointed knee cops and sabatons, gauntlets with cuffs and elbow cops.
- **Ibex:** jumper. Hunched chest, a ram head pushed forward with swept-back horns, shoulder drums, a jump pack with tall pistons and angled nozzles, long reverse-joint legs with a spring down each shin, cloven hooves.
- **Janus:** swapper, symmetric front to back. An octagonal drum torso with a visor on the front *and* the back, a roof beam carrying the top set out to the shoulder hardpoints, a back rack with a clamp per stowed top weapon, ridged shoulders, arms with a slide rail underneath, pillar legs with plates front and back, two-ended feet.
- **Bee-K:** a faceted ball (the torso's half height is its radius) split at the equator: the upper half, with the visor and the weapon sockets, turns with the torso; the lower half, with the equator stripe, keeps the legs' heading (`base` in the spec). It stands on four **spider legs**: each leaves a socket sunk into the ball a little below its centre, splayed diagonally (front pair forward and out, back pair back and out); the thigh rises to a knee a little above the socket and a long tapering shin reaches down and out to a claw tip. The side weapons sit high on the upper half, clear of the front knees; all weapons retract into the ball when it rolls.
- **Goliath:** heavy, Turbo. Wide hull with a sloped front plate, visor under a brow, chest turret socket, two big booster nozzles on the back and a thruster on each calf, huge arm housings, thick legs.
- **Goliath-L:** stripped Goliath for light guns. Exposed dark frame with side ribs under a shoulder yoke, a raised head on a neck with a crest comb, a chest pod for the chest gun, one big central booster and two small ones, slim tube arms with ammo drums, legs with bare pistons.
- **Bulwark:** armoured Goliath. Two stacked slabs (the upper overhangs), a low bunker head with a slit, armour mantles over the shoulders, a mantlet round the chest gun, hip skirts, an armoured radiator on the back, layered plates down the legs.
- **Fortress:** siege. Low wide hull with a vision slit and a vertical front plate, a turret ring and housing under the top gun, ammo bins and a feed chute behind, stabiliser jacks folded at the hips, short stubby legs on clawed anchor feet, arm housings with recoil cylinders and counterweights.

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

**Every ability shows**, also the ones that only change numbers. Cosmetic and local: each client animates from the ability mode and one "ability at work" flag (`abilityBurst` in `src/sim/movement.ts`, a snapshot bit for others), nothing else is sent.

- **Jets** (`jets` in the spec, nozzle mouths drawn in the `jet` material): black when cold, heating through dark red to amber, with a flickering flame cone out of each. **Turbo** heats them over the whole windup (sputtering near the end), burns steadily while on (longer flames the faster it goes, drawn smaller than the other abilities' by `turboFlame` in `data/game.json`) and cools over the switch-off. **Jump** (Wisp, Ibex) and **Dash** (Ferret) fire a short full blast at takeoff / for the dash, and the nozzles cool after.
- **Siege:** Fortress's stabiliser jacks (`deploy` in the spec) slide their rams out until the pads reach the ground, and back in when it leaves siege.
- Status: an **IC-S slow** tints the body frosty blue while it lasts. Self-repair drones: [combat.md](combat.md#repair).

Viewer: `mode=1`, `burst=1`, `repair=1|2`, `slow=1`, `paint=<id>`, `decal=<id>` (e.g. `show=goliath&mode=1`, `show=fortress&mode=1`, `show=bastion&repair=2`).

## NPC models

`src/models/npcs.ts`: one hull per `model` in `data/npcs.json`, no two NPC types alike (the hauler and engineer are one family): `scout` (six-wheeled armoured car, small turret with a rear box), `tank` (tracked hull), `siege` (two track units a side under armour skirts, stepped hull, dozer blade, exhaust stacks, a turret with a bustle and cheek armour, muzzle brake), `sniper` (long low wedge on skirted tracks, turret set back, stabilizer legs, long gun with a fume extractor), `hover` (skirt with a thruster at each corner), `drone` (quadcopter with rotor discs and a chin turret), `bot` (small four-legged walker), `bomber` (wedge with a charge and spikes), `hauler` (cab and cargo box; the engineer adds crosses, a beacon and a crane), plus a parachute canopy that shows while it drops. Everything is sized from the NPC's hit box (so model and hit box agree): the **hull fills its box**, its top at twice the half height, and the turret and gun sit above it. Viewer: `models.html?show=npcs` (turrets shown turned and raised); `ids=scout,tank` (also for `show=weapons`) shows only those.

An armed hull is three parts, nested hull → turret → gun: the **turret** yaws about its ring on the hull roof, the **gun** pitches about its trunnion. The trunnion sits **above the turret roof between two cheeks**, with a short breech behind it and a mantlet block in front, so the barrel stays clear at full elevation (no breech through the roof, no barrel through the hull). The pivots, the turret box, the barrel box and the gun length come from one place, `npcRig` in `src/content/npcs.ts`, which the sim also uses for the muzzle and the hit boxes, so shells leave the drawn barrel and shots hit the drawn turret. The renderer smooths turret yaw and gun pitch like the hull, and kicks the barrel back along its axis on each shot. The hull's tilt (to the ground, or a hover vehicle's lean and bob) comes from the host; the renderer solves the turret yaw and gun pitch on the tilted hull from the gun's world direction (`npcGimbal`, `src/sim/npcBoxes.ts`).

## Pickups

`src/models/pickups.ts`: **framed crates**, a dark bar along every edge so they read as objects, turning slowly and bobbing over the ground. The **repair pack** is a green crate with a lit white cross on each side and on top; a pilot's **remnant** is a bigger steel crate with a lit band round its middle and a lit plate on top. Viewer: `models.html?show=pickups`.

## Weapon models

Every weapon has its own model. Members of a family share a look and differ in a feature or two; weapons from different families don't look alike.

| Model | Weapon | Look |
|---|---|---|
| `smg` | Needler | boxy receiver, shrouded barrel, angled magazine |
| `laser`, `laserMx`, `laserHx`, `laserHy` | Laser, Laser-MX, Laser-HX, Laser-HY | the laser family: tapered emitter with glow strips, finned barrel. MX: a heat sink on its back. HX: two capacitor drums and a focusing ring. HY: three small lenses round the barrel |
| `leech` | EZ-D | coolant canister with two forward prongs and a glowing node between them |
| `seer`, `seerM` | Seer-S, Seer-M | needle barrel, top sight. M: longer receiver, ribbed shroud, slotted muzzle |
| `revolver` | Sling | drum under the barrel |
| `pod`, `salvo` | Salvo, Burst | dumbfire rockets: closed boxes, 2 × 2 and 3 × 2 glowing tubes |
| `ml1`, `ml2`, `ml3`, `ml1b`, `ml4`, `ml1j` | ML Mk. I, II, III, I mod. B, IV, I mod. J | the lock-on family: exposed missiles with seeker noses and tail fins on a rail spine, and a seeker housing. I: two on a rail. II: two long ones stacked, side seeker. III: a cage of 4 × 2. I mod. B: three side by side under a low hood. IV: a closed cell showing 4 × 3 noses, seeker dome on top. I mod. J: one huge missile in a ringed cradle |
| `plasma` | Cooker-PL | bulbous chamber, glowing coils, forked emitter |
| `cannon`, `twin`, `longCannon` | Pnch, Pnch-S, Pnch-R | the Pnch family: dark receiver with a top plate, sleeved barrel. S: two barrels. R (sniping): longer receiver with a counterweight and recoil cylinders, slimmer and longer barrel with a fume extractor, three-baffle muzzle brake; no scope |
| `gatling`, `gatlingH` | Vulkan-L, Vulkan-H | rotary barrels. H: eight barrels in a cooling jacket, ammo drum underneath |
| `cryo`, `cryoL` | IC-S Mk. IV, IC-S Mk. IV mod. L | sprayer with cooling rings. L: twin side tanks, flared bell nozzle |
| `lock` | LKR II | thin barrel under a big lens housing |
| `shield` | SH-LD | a plate beside the arm, modelled for the left arm and mirrored on the right |
| `dome` | SH-HD | an emitter housing with a dish; the bubble itself is drawn by the mech |
| `plate` | PLT-L | armour slab |
| `servo` | SRV-L | geared motor drum with two pistons |
| `fcs` | FCS-M | sensor box, tilted radar dish, lens cluster |
| `loader` | LDR-M | feed box with shells on top and a curved chute |
| `regen` | RGN-M | two glowing canisters in a frame |

Class scale and barrel length still come from the class. Weapons are drawn big enough to be hit and to cover what is behind them ([combat.md](combat.md#damage)); the hangar shows them at their old framing.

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
- **"All bots and weapons have different models, not similar unless from the same family":** every weapon got its own model; a family (lasers, Seers, Pnch, Vulkans, IC-S, ML lock-on launchers) shares a base and differs in a feature, and the lock-on launchers (exposed missiles, seeker) were made unlike the dumbfire boxes they used to reuse. The passive modules split into one shape each. Scout, tank and siege were one hull; the scout became a wheeled car and the siege a heavy double-tracked hull; the sniper lost the tank hull it was built on. The engineer (hauler family) got a crane. Hit boxes and rigs were not changed except the new `scout` and `siege` rigs, sized like the tank's.
- **"Pnch-R should be a cannon, a bit different, to show it snipes, but no scope":** it keeps the Pnch receiver and sleeved barrel; a longer receiver, slimmer barrel, fume extractor and long muzzle brake say "long range". The rail-gun model is gone.
- **"Modes that only change stats need a visual; turbo jets go from black to their colour":** jets got their own material (`jet`): cold is black, hot is the amber the nozzles used to show, and the windup is the heating. The same jets fire on Jump and Dash, and Siege deploys Fortress's jacks. "Find other actions without visual feedback" also covered the IC-S slow (a frost tint); Guard, Roll and Swap already animate, and the mark keeps its tag label only.
- **"Remake skins for bots, they are all too similar, except Bee-K":** "bots" read as the player chassis. Every chassis got its own spec (the variants no longer reuse their parent's); the old ones were pulled apart by head, torso shape, shoulders, back and feet (Ferret's hammerhead and own arms, Bastion boxy, Ibex's ram head and hooves, Janus's drum and pillar legs, Goliath's boosters). Abilities show where they can: boosters on the Turbo chassis, stabiliser jacks on Fortress (they deploy in Siege since the effects pass below). Leg rest angles changed per chassis (model only); dims, hit boxes and mounts did not change. Bee-K is untouched.
