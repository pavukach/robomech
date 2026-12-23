# Destruction

Numbers: `data/destruction.json`. Code: `scripts/bake/` (build time), `src/content/maps.ts` (layouts), `src/content/relief.ts` (hills and ravines), `src/content/world.ts` (baked data), `src/sim/physics.ts`, `src/sim/HostSim.ts`, `src/render/MapRender.ts`, `src/render/Debris.ts`.

Everything breaks except the arena walls, the ground cells at the perimeter and bedrock. The walls are rendered as a force field (`src/render/MapRender.ts`), not concrete, to read as the boundary they are rather than another breakable box.

## Pieces and fragments

- Each shard has its own collider and material HP. The same geometry drives rendering and collision.
- The host decides what breaks. Structure ids and ground vertex depths are replicated ([netcode.md](netcode.md#wire-format)).
- When a piece breaks, each client hides it and shatters it into **fragments** on its own; fragments are not synced. A break is a **mini-explosion**: a short pop and a puff of dust in the colour of what broke (earth for ground), sized by how much broke, and the fragments are thrown out from exactly where they stood, away from the hit and upwards (`debris.speed`, plus `debris.kick` for every fragment), harder the closer they were. They are **not physics bodies** and collide with nothing (mechs, shots, each other, the ground): each flies under gravity, spinning, **falls through the ground** and is gone once fully under it (a ray down from above, re-read every few frames; `debris.life` at most). Explosions throw them again (`debris.push`). They cast no shadows, all draw as one mesh, and `debris.max` caps them (the oldest go first, also when the shared buffer is full), so hundreds cost next to nothing.
- Each broken structure shard or ground cell becomes its own fragment: the whole closed piece, with its colours.

## Structures and collapse

- Outposts are hollow industrial ruins with open bays, piers, window openings and broken roof lines. The bake cuts architectural parts, bridges, faceted rock and trees into convex 3D Voronoi pieces at the material’s target spacing.
- Touching pieces are neighbours. Each foundation shard is anchored to the surface ground cell under its centre. Breaking that cell removes the anchor; other foundations can still support the structure.
- When pieces break, every piece of the same structure that no longer connects to an anchored piece through standing neighbours breaks too, in the same message.

## Terrain

The ground is a **shell of 3D Voronoi cells** over bedrock. Each cell is a piece: it stands or it is gone.

- Each map has **hills** and **ravines** ([relief.ts](../src/content/relief.ts)): hills are noise, flattened around structures and spawns; a ravine is a cut along a polyline, so the ground can sit below zero. A **plain** fades the hills to a fraction of their height inside a circle (open fields); a **ridge** is the opposite of a ravine, a raised, uneven crest along a polyline. Props that rest on the slope (trees, boulders) are lifted to the ground under their footprint instead of flattening it.
- The surface height is sampled on a coarse raster (`terrain.cell`) and read back smoothly. Under it lies a shell `terrain.shell` deep, cut into convex Voronoi cells of a jittered 3D set of sites (`terrain.tile` apart across; `terrain.layers` per `terrain.shell` of depth). The cut is made in terrain-following space (across, and depth below the surface), so the shell follows the hills, every face runs at its own angle and no cell is a box or a grid tile. Under the shell is indestructible bedrock: a **flat floor** at one height per map, `terrain.shell` below the base level (y = 0), lowered if the deepest ravine would leave less than `terrain.minShell` of ground. The ground is thicker under hills and thinner in ravines; each column gets as many cell layers as its depth needs, so cells stay about the same height everywhere. Only the cells at the perimeter are fixed. Beyond the arena a coarser decorative surface runs out to the fog line.
- A face between two standing cells is never built. When a cell breaks, its standing neighbours show the faces it covered, so a lower cell can go while the one above stays: pits, caves and overhangs are real. Rendering and collisions use the same triangles. Exposed faces show soil, bedrock shows rock.
- **Cells are small, each with its own HP pool.** A hit on one also wears its neighbours by a share of the shot's damage, and the share grows with the damage of the shot (`bleed` in `data/destruction.json`): a Needler barely touches the next cell, a cannon shell wears them heavily. The cell that was hit always takes the full damage; the share is extra, never taken from it. One hop only.
- The cell graph (the cell that holds up a foundation, neighbours, faces) is the same pipeline structures use, so buildings can later sit in, on or under the ground cells.

## Maps

Each map has **zones for every range**: a close-quarters area (forest, mesa maze, ruined complex), rolling mid-range ground, and long open fields with only sparse cover (wall stubs, lone containers, boulders) where long-range weapons rule. Layouts are code in `maps.ts`: building blocks (`building`, `outpost`, `bridge`, `mast`, `container`, `stub`, `pine`, `oak`, `snag`, `boulder`, `mesa`) placed with the relief at hand, so nothing grows in a ravine or on a cliff. Forests come from a density noise, biased per zone and thinned so trees stay apart. Each team has at least six spawns.

| Map | Character |
|---|---|
| `highlands` | Green hills split west–east by a ravine with three bridges. West: pinewood with an outpost each side. Centre: rolling hills, oak groves, two tall depots. East: two open meadows. Teams start north and south. |
| `badlands` | Red desert split north–south by a canyon with three bridges. North: a maze of mesas. Middle: desert with a depot each side and a few lone mesas. South: two flat salt pans with dead trees. Teams start west and east. |
| `tundra` | Frozen, mostly open plain with low swells. Two broken rocky ridges on each flank, a ruined radar station in the middle, a weather post in the other two corners. Teams start in opposite corners (south-west, north-east). |

Scale: [game-design.md](game-design.md#scale).

## Damage

- Hitscan and projectile hits damage the piece they hit; splash damages every piece in its radius, fading with distance.
- Each weapon's structure multiplier ([weapons.md](weapons.md)) applies to every piece, ground included.
- **Ground wear is compressed** (`terrainDamage` in `data/destruction.json`): a hit wears a ground cell by `ref × (amount / ref)^exp`, so a weak weapon digs almost as deep as a strong one. Structures take the plain damage.
- Damage spreads one hop across shared ground cell faces and between touching parts of a structure.

## The bake

- Runs automatically: `npm run dev` bakes on start and re-bakes when an input changes; `npm run build` bakes first. `npm run bake` runs it alone.
- Inputs: map layouts (`src/content/maps.ts`), `src/content/relief.ts`, `data/destruction.json`, `scripts/bake/`. Output: `src/generated/` (not checked in).
- Produces the pieces, their mesh geometry and neighbour graph.
- Deterministic: the same inputs give the same files. Its hash is checked when a player joins, so peers always agree on piece ids.
- Each map is one binary file (`src/content/mapfile.ts`): a JSON header plus packed integer streams, gzipped. To keep it small, a face between two ground cells is stored once, and ground vertices are computed from the cells' Voronoi sites, with only the rounding difference stored. The bake reads every file back and fails if it does not give exactly the same numbers. A match downloads only its own map; game messages that arrive while it loads are kept and replayed.
- Loading: a worker fetches, unzips and decodes the map; the physics world and the meshes are then built on the main thread behind a `LOADING` readout. The physics engine itself is fetched on demand, not with the title screen.
- The physics step skips the engine's JS bookkeeping for soft bodies (which walks every collider each step; nothing here makes soft bodies), so its cost no longer grows with the number of pieces.

## Decisions

- **"Reduce impact of damage on terraforming"** was read as a power curve on ground damage only (not on buildings), with the bleed to neighbours left as it was.
- **"Flat floor at fixed depth"** replaced bedrock that followed the surface. The cells are still cut in terrain-following space (so the surface stays exactly as it was); their depth is stretched per column to reach the floor, and deeper columns get more sites so the stretch does not make tall cells.
- **Faces are fanned around their centre, not from a corner.** A face is cut in terrain-following space and bent over the relief; the centre, placed on the relief, is the sample that keeps the face on the hill. A corner fan (tried for ~33% fewer triangles) cut slivers across the bend: stretched shards and uneven bedrock.
- Structure shards are baked before play so a visible fracture, a hit and a collapse all refer to the same part.

- **Ground height at runtime is read back with a ray cast** against the real colliders (spawn points), so there is no separate heightfield to keep in sync.
- **Damage bleeds by topology, not by physical radius:** a cell's neighbour list carries a fraction of every hit to the cells beside it, so a fracture's size follows the hit's size however large a cell is.
- **Trees are structures of the `wood` material:** a felled trunk drops its crown, and a forest is cheap (few large pieces, not a piece per branch).
- **Rays right after a world is created** only see colliders once it has stepped, so `createWorld` steps once.
- **Bigger maps (about 800 m across)** kept the baked size in check with coarser ground shards and raster, larger container pieces, and forests limited to their zones. Fog now starts past the mid ranges and ends near the edge of the decorative ground; the sun's shadow box around the player grew with it.
- **"Use 3D Voronoi for terrain, keep it not square"** was read as a volumetric shell (not full-depth columns, and not 3D chunks on top of the old heightfield craters): cells break whole instead of carving craters, so tunnels and overhangs are possible within the shell. Its layers keep cells a little less deep than they are wide. **"More ground before bedrock"** (twice, the second time 1.5× deeper, same surface) added layers rather than much taller cells: buried cells cost nothing per frame (no mesh, no collider until exposed), only bake time, map size and load time, which grow with the cell count. Maps load lazily, one per match, so the larger files only cost the map being played. A cell holds about three times the earth an old crater removed, so ground HP went up to match. Cells left floating when everything under them breaks stay up for now: the ground has no collapse.
- **Ground pieces are not written in the baked file:** the game rebuilds their boxes and neighbours from the cells at load, which keeps the maps smaller.
- **"Debris teleports; make it a mini-explosion, then fall under the dirt and despawn":** the jump came from the landing check (a fragment starting inside the ground "landed" on the surface above it at once). Fragments no longer land or bounce: they fall through everything and despawn under the ground instead of fading out.
