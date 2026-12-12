# UI design

**This is the spec; code must match** (see `AGENTS.md`).

## Direction: the cockpit

The interface is the inside of a mech: instrument panels, multi-function displays (MFDs), indicator lamps and hardware switches. Everything should look like it was built to be read quickly by a pilot under fire, not to look flashy.

**Avoid:** neon, glows, text shadows used for effect, glassmorphism/blur, gradients, pulsing or decorative animation, rounded "app" cards.

## Palette

| Role | Value | Use |
|---|---|---|
| Hull 0 | `#121412` | deepest background, display screens, inputs |
| Hull 1 | `#1b1e1c` | panels, MFD housings |
| Hull 2 / 3 | `#252926` / `#30352f` | raised elements, buttons |
| Edge / edge-hi | `#3d433d` / `#525a51` | 1px borders, separators |
| Text | `#d6d3c7` | primary text (warm off-white, never pure white) |
| Text 2 | `#8e8b80` | labels, inactive |
| Amber | `#e3a33b` | primary instrument colour: active selection, timers, own name, target lock |
| Green | `#8fb35a` | nominal / ready / improvement |
| Yellow | `#d9b23c` | caution: reloading, falloff, damaged |
| Red | `#c4503b` | critical: overheat, destroyed, regression |
| Steel | `#7f9bb3` | neutral info |
| Teams | blue `#5d86b8`, red `#b8584d` | |
| Weapon classes | light `#8fb35a`, medium `#d9b23c`, heavy `#c4703b` | class badges, weapon row edge |

Colour carries meaning. Don't use a status colour for decoration.

## Type

- **Labels:** condensed sans (`Bahnschrift`, `Barlow Condensed`, `Roboto Condensed`), UPPERCASE, 10–12px, tracking `0.12–0.16em`, secondary colour.
- **Readouts:** monospace (`JetBrains Mono`, `IBM Plex Mono`, `Consolas`), tabular numerals. Any number that changes is a readout.
- **Names:** labels font, uppercase, primary colour.

## Shapes and components

- **Shapes:** rectangles, radius ≤ 2px, 1px borders, a faint inset top highlight and a hard 2px drop edge for physical depth.
- **Panel:** a hull-1 housing. The first `.label` acts as its header, underlined by an edge line.
- **Button:** a hardware switch, raised with a dark bottom edge that presses down 1px when clicked. Its role is a 3px coloured strip on the left (amber primary, red danger, green on), not a coloured fill.
- **Lamp:** an 8px square indicator plus a label. It shows state (ready, live, online). Prefer lamps to coloured text or badges for binary states.
- **Display (screen):** a hull-0 recessed area for data such as stats, carousel bodies, chat and the legs compass.
- **Bars:**
  - Flat, 3–8px, on a hull-0 track.
  - Comparison bars show the shared part in neutral grey. An improvement is a green segment; a regression is a red hatched segment.
- **Selection:** an amber border plus an amber inset underline. Never a filled highlight.

## Selection carousel

Picking a mech or weapon opens a full-screen overlay:
- **Centre:** the candidate model, which auto-spins. Dragging rotates it, and auto-spin resumes about 7 s after the drag.
- **Sides:** the previous and next options, faded and set back, with arrow buttons beside them.
- **Below:** the stats panel, showing values, the difference from the equipped item and comparison bars. Weapons also get a damage-over-distance chart: the equipped weapon is a dashed line, and the optimal and max ranges are marked.
  - Weapon stats: Damage, Burst DPS, DPS (sustained), Clip, Reload, Optimal, Max, Splash, Durability. Facts: Reload kind, Falloff, Delivery.
  - Chassis stats include both turn rates (legs and torso).
  - The chart draws the weapon's real falloff: a near-range ramp, a flat line (no falloff) or a hard cutoff. `OPT` and `MAX` markers merge into one `MAX` when they coincide.
- **Bottom:** a row of name chips, plus Cancel and Equip.

The same Spinner (drag, then resume) is used by the hangar turntable.

## HUD

- **Bottom console:** two MFDs. **Status** (left) holds the legs compass, armour diagram and jump lamp. **Weapons** (right) shows each weapon's group, name, durability, ammo, state and clip bar.
  - Durability is a monospace number: neutral, yellow below 70 %, red below 35 % and when offline (`OFFLINE`, row greyed).
  - Clip-less weapons show `--` for ammo and never show a reload state.
- **Cross and dot:** two marks, because the torso trails the camera.
  - The **dot** (amber, 4 px, always at the screen centre) is where the camera looks.
  - The **cross** (thin cross gap) is where the weapons point. It turns red over an enemy and blue over a friend, moves away from the dot while the torso turns, and sits on it when aligned. At the screen edge it is clamped.
  - The range finder sits under the cross as a neutral monospace readout in metres.
- **Legs compass:** the torso is fixed up; the legs rotate; a small amber square on the ring marks the camera heading (the same dot).
- **Ability:** the ability name plus a small cooldown bar in the Status MFD header. The bar is yellow while recharging and green when ready.
- **Top strip:** a segmented readout of mode, score and time.
- **Kill feed:** monospace lines at the top right.
- **Messages:** short boxed uppercase lines. Death uses a red-bordered box.

## Copy rules

1. **Name things; don't describe them.** A mech shows its name ("WISP"), a weapon its name ("RAILGUN"), a map its name, the game its title ("ROBOMECH").
   - No taglines, role subtitles ("Light Scout"), flavour text, or small explanatory lines under a name.
2. **Data over prose.** Show facts as labelled values, stats, bars or lamps (`MAP  Foundry`, `PILOTS 3/8`), not sentences.
3. **Short uppercase nouns** for labels and states: `RELOAD`, `OVERHEAT`, `RANGE`, `READY`, `LIVE`.
4. **No hints or tutorial sentences in the main UI.** Controls are listed only in the in-game menu, as key/action pairs.
5. **Terse system messages:** `ROOM FULL`, `CODE COPIED`, `CONNECTING ABC12`, `RIGHT SHOULDER WEAPON OFFLINE`.
