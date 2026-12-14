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
- Weapons are built along +Z with the origin at the hardpoint and the muzzle at the class barrel length (`data/game.json`). Cross-sections scale by class.
- Shoulder hardpoints above the torso get a pylon.
- The right side is the mirror of the left.

## Chassis

- **Wisp:** scout. Wedge cockpit with a sloped visor, dorsal fin, antenna, jump-jet nozzles, slim arm pods, reverse-joint bird legs.
- **Bastion:** line mech. Broad chest, head sunk into it, vented backpack, pauldrons, heavy forearms, human legs.
- **Ferret:** dasher. Low swept wedge with a sloped visor, twin booster nozzles at the back, human legs, Wisp's arm pods.
- **Ibex:** jumper. Narrow chest, tall pistons on a back rack, long reverse-joint legs with a spring down each shin.
- **Janus:** swapper. Bastion's legs, a visor on the front *and* the back, a roof rack for the stowed set.
- **Bee-K:** a faceted ball (the torso's half height is its radius) on short legs, an equator stripe and a visor. Sockets for the weapons that pull in.
- **Goliath:** fortress. Wide hull with a sloped front plate, visor under a brow, chest turret socket, exhaust stacks, huge arm housings, thick legs.

## Animation

Legs place their feet procedurally: wherever the animated foot would land, a two-bone IK reaches it to the actual ground there (a ray down from the foot), so mechs stand and walk on slopes and ledges without floating or sinking. With no ground to ask (menus, the hangar) they walk on a level floor.

Animation is shared: walk cycle on top of the rest pose (the knee folds on the swing half of the stride, in either direction), bob, tucked legs when airborne, kneel and slump when dead. Arms and torso weapons pitch with the aim.

### Ability animation

Models read `Pose.mode`. **Bee-K** rolled up: legs shrink into the ball, the ball drops to rest on the ground, and weapons slide into the centre of it, shrinking away; it spins with distance travelled and eases back upright when unrolled. **Janus** hides the stowed set; destroyed weapons still disappear. `models.html?show=beek&mode=1` shows the rolled pose.

## NPC models

`src/models/npcs.ts`: a tracked hull, turret and long gun sized from the NPC's hit box (so model and hitbox agree), and a parachute canopy with lines that shows while it drops. Viewer: `models.html?show=npcs`.

## Weapon models

| Model | Used by |
|---|---|
| `smg` | Needler |
| `laser` | Laser, Laser-MX, Laser-HX |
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

Weapons that share a model differ only in class scale and barrel length.

## Decisions

- **"Models as code, regenerable and easy to tweak"** was read as models built at load time from code, not as a generator that exports assets.
- **"Low poly"** = flat shading, low-side prisms, chamfered and tapered blocks.
- **Arm pivot moved to the hardpoint** so the drawn and real muzzle agree when aiming up or down.
- The silhouettes (scout / line / fortress, reverse-joint Wisp) were chosen in this remake.
