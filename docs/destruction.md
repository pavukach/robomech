# Destruction

Numbers: `data/destruction.json`. Code: `scripts/bake/` (build time), `src/content/maps.ts` (layouts), `src/content/relief.ts` (hills and ravines), `src/content/world.ts` (baked data), `src/sim/physics.ts`, `src/sim/HostSim.ts`, `src/render/MapRender.ts`, `src/render/Debris.ts`.

Everything breaks except the arena walls, their perimeter footing and bedrock. The walls are rendered as a force field (`src/render/MapRender.ts`), not concrete, to read as the boundary they are rather than another breakable box.

## Pieces and fragments

- Each shard has its own collider and material HP. The same geometry drives rendering and collision.
- The host decides what breaks. Structure ids and ground vertex depths are replicated ([netcode.md](netcode.md#wire-format)).
- When a piece breaks, each client hides it and shatters it into **fragments** on its own; fragments are not synced. They are physics bodies that rest on the world and get pushed by mechs and explosions, but never block mechs or stop shots. They fade out after a short time.
- Each broken structure shard becomes its own fragment. Ground debris uses the shape between the old and new surfaces, retaining the original face colours.

## Structures and collapse

- Outposts are hollow industrial ruins with open bays, piers, window openings and broken roof lines. The bake cuts architectural parts, bridges, faceted rock and trees into convex 3D Voronoi pieces at the material’s target spacing.
- Touching pieces are neighbours. Each foundation shard is anchored to the terrain under its centre. Excavating the footing removes the anchor; other foundations can still support the structure.
- When pieces break, every piece of the same structure that no longer connects to an anchored piece through standing neighbours breaks too, in the same message.

## Terrain

The ground is **one deformable mesh**. Irregular polygons identify where hits land and how damage spreads.

- Each map has **hills** and **ravines** ([relief.ts](../src/content/relief.ts)): hills are noise, flattened around structures and spawns; a ravine is a cut along a polyline, so the ground can sit below zero. Props that rest on the slope (trees, boulders) are lifted to the ground under their footprint instead of flattening it.
- The height is sampled on a coarse raster (`terrain.cell`) and read back smoothly. The bake partitions the arena into **shards**: the convex Voronoi cells of a jittered set of sites (`terrain.tile` apart), computed as real polygons, so every edge runs at its own angle and no shard is a square or a grid cell. Only the perimeter footing is fixed. Beyond the arena a coarser decorative surface runs out to the fog line.
- Each crater moves shared vertices, so adjoining faces slope into the cut. Rendering and collisions use the same triangles. Exposed soil and rock replace the original surface colour.
- **Shards are small, each with its own small HP pool.** A hit on one also wears its neighbours by a share of the shot's damage, and the share grows with the damage of the shot (`bleed` in `data/destruction.json`): a Needler barely touches the next shard, a cannon shell wears them heavily. The shard that was hit always takes the full damage; the share is extra, never taken from it. One hop only.
- When local HP runs out, the impact carves a depression. Its depth depends on damage and distance from impact, with overlapping cuts combined by maximum depth per impact. Freshly exposed ground can be hit again. The only hard floor is flat bedrock below the deepest ravine.

## Maps

Mostly open ground: hills, forests and rock, with a few buildings and **bridges** over the ravine. Layouts are code in `maps.ts`: building blocks (`building`, `bridge`, `pine`, `oak`, `snag`, `boulder`, `mesa`) placed with the relief at hand, so nothing grows in a ravine or on a cliff. Forests come from a density noise, thinned so trees stay apart.

| Map | Character |
|---|---|
| `highlands` | Green hills, pine and broadleaf forests, boulders, one ravine with two bridges, three outposts. Teams start north and south. |
| `badlands` | Red desert, layered mesas, dead trees, a canyon with two bridges, three outposts. Teams start west and east. |

Scale: [game-design.md](game-design.md#scale).

## Damage

- Hitscan and projectile hits damage the piece they hit; splash damages every piece in its radius, fading with distance.
- Each weapon's structure multiplier ([weapons.md](weapons.md)) applies to every piece, ground included.
- Damage spreads one hop across shared ground edges and between touching parts of a structure.

## The bake

- Runs automatically: `npm run dev` bakes on start and re-bakes when an input changes; `npm run build` bakes first. `npm run bake` runs it alone.
- Inputs: map layouts (`src/content/maps.ts`), `src/content/relief.ts`, `data/destruction.json`, `scripts/bake/`. Output: `src/generated/` (not checked in).
- Produces the pieces, their mesh geometry and neighbour graph.
- Deterministic: the same inputs give the same files. Its hash is checked when a player joins, so peers always agree on piece ids.

## Decisions

- Structure shards are baked before play so a visible fracture, a hit and a collapse all refer to the same part.
- **No strata or full-height holes:** deformation follows the impact, without horizontal slices or vertical columns. The surface has one height per point, so excavations cannot produce tunnels or overhangs.

- **Ground height at runtime is read back with a ray cast** against the real colliders (spawn points), so there is no separate heightfield to keep in sync.
- **Damage bleeds by topology, not by physical radius:** a chunk's neighbour list carries a fraction of every hit to the chunks beside it, so a fracture's size follows the hit's size however large a chunk is.
- **Trees are structures of the `wood` material:** a felled trunk drops its crown, and a forest is cheap (few large pieces, not a piece per branch).
- **Rays right after a world is created** only see colliders once it has stepped, so `createWorld` steps once.
