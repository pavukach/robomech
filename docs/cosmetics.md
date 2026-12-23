# Cosmetics and credits

Code: `src/content/cosmetics.ts` (catalogue, places, checks), `src/core/wardrobe.ts` (credits, what is owned and worn), `src/render/paint.ts` (patterns), `src/render/decals.ts` (decals), the paint view in `src/scenes/HangarScene.ts`, the payout in `src/scenes/GameScene.ts`. Numbers and the catalogue: `data/cosmetics.json`.

Cosmetics change how a mech looks and nothing else: no stats, no hit boxes.

## Credits

- Credits (`CR`) are paid **when a match ends**: a share of the pilot's score, plus a bonus for the top pilot (MVP) only. No score, no pay. Leaving before the end pays nothing.
- **Practice** pays a share of that; the **tutorial** pays nothing. A new pilot starts with a few credits.
- They buy cosmetics only.

## Places

An item is bought for **one place on one chassis** and can then be put on and taken off there for free.

| Place | Takes |
|---|---|
| Mech | a paint: hull, arms and legs |
| Each hardpoint | a paint for whatever weapon is mounted there, at a share of the price (`gunShare`) |
| Chest, back, left arm, right arm | a decal (no back on a chassis that stows weapons there: Janus) |

- What a mech wears belongs to the chassis, so every preset with that chassis shows it.
- A weapon on an unpainted hardpoint takes the mech's paint.
- A **paint** is a pattern (`solid`, `camo`, `digital`, `tiger`, `stripes`, `bands`, `checker`) with its colours. It covers the `body` material only: frame, bare metal, glass, glow and the **pilot's accent colour** stay ([models.md](models.md#style)).
- A destroyed mech darkens and a slowed one frosts over whatever its paint.

## Hangar

The hangar panel switches between `LOADOUT` and `PAINT`. `PAINT` lists the places with what each wears; pressing one opens the carousel ([ui-design.md](ui-design.md#selection-carousel)) with every item shown on the model. The button says `EQUIP` for an owned item and `BUY n CR` for a new one, which buys it and puts it on. An item the pilot can't afford can be looked at only. The first item (`STOCK`, `NONE`) takes it off. The credits are in the top bar; the match-over panel shows what was earned.

## On the wire and in storage

- What a mech wears travels with the loadout as `skin`, place → item id ([netcode.md](netcode.md#wire-format)). The host drops unknown places and items.
- Credits and purchases are kept **in the browser** (`localStorage`), like the presets. There is no account and no server, so they don't follow the pilot to another device and **can be edited**. That is acceptable while they buy looks only; it would not be for anything sold or for anything that affects a match.

## Decisions

- **"Buying specific paint/pattern for specific mech/weapon slot"** was read as: a purchase is for one place of one chassis (a hardpoint, not a weapon model), not an unlock for the whole hangar.
- **"Decals at fixed places":** four, the same on every chassis, found on the model by a ray so a changed model keeps its decals.
- **"Earn it"** was read as earned by playing only, paid from the score.
- **"Only the top player gets a bonus":** MVP is the first row of the results table (most score).
- **Accent colour is not for sale:** it tells pilots apart.
