# UI design

Code: `src/game/Hud.ts`, `src/style.css`, `src/ui/`.

## Direction: the cockpit

The interface is the inside of a mech: instrument panels, multi-function displays (MFDs), indicator lamps and hardware switches. Everything should look like it was built to be read quickly by a pilot under fire, not to look flashy.

**Avoid:** neon, glows, text shadows used for effect, glassmorphism/blur, gradients, pulsing or decorative animation, rounded "app" cards.

## Palette

Values are CSS variables in `src/style.css`.

| Role | Use |
|---|---|
| Hull (darkest to raised) | backgrounds, panels, buttons |
| Edge | thin borders, separators |
| Text / Text 2 | primary (warm off-white, never pure white) / labels, inactive |
| **Amber** | primary instrument colour: active selection, timers, own name, target lock |
| **Green** | nominal, ready, improvement |
| **Yellow** | caution: reloading, falloff, damaged |
| **Red** | critical: overheat, destroyed, regression |
| Steel | neutral info |
| Team blue / red | teams |
| Class colours | light green, medium yellow, heavy orange: class badges, weapon row edge |

Colour carries meaning. Don't use a status colour for decoration.

## Type

- **Labels:** condensed sans, UPPERCASE, small, wide tracking, secondary colour.
- **Readouts:** monospace with tabular numerals. Any number that changes is a readout.
- **Names:** labels font, uppercase, primary colour.

## Shapes and components

- **Shapes:** rectangles, tiny radius, thin borders, a faint top highlight and a hard drop edge for physical depth.
- **Panel:** a housing. The first `.label` acts as its header, underlined by an edge line.
- **Button:** a hardware switch, raised, pressing down when clicked. Its role is a coloured strip on the left (amber primary, red danger, green on), not a coloured fill.
- **Lamp:** a small square indicator plus a label. It shows state (ready, live, online). Prefer lamps to coloured text or badges for binary states.
- **Display (screen):** a recessed dark area for data such as stats, carousel bodies, chat and the legs compass.
- **Bars:**
  - Flat and thin, on a dark track.
  - Comparison bars show the shared part in neutral grey. An improvement is a green segment; a regression is a red hatched segment.
- **Selection:** an amber border plus an amber inset underline. Never a filled highlight.

## Selection carousel

Picking a mech or weapon opens a full-screen overlay:
- **Centre:** the candidate model, which auto-spins. Dragging rotates it; auto-spin resumes after a pause. The hangar turntable behaves the same.
- **Sides:** the previous and next options, faded and set back, with arrow buttons beside them.
- **Below:** the stats panel, showing values, the difference from the equipped item and comparison bars. Weapons also get a damage-over-distance chart: the equipped weapon is a dashed line, and the optimal and max ranges are marked.
  - Weapon stats are the numbers from `data/weapons.json` plus the derived DPS values; chassis stats include both turn rates.
  - The chart draws the weapon's real falloff shape; `OPT` and `MAX` markers merge when they coincide.
- **Bottom:** a row of name chips, plus Cancel and Equip.

## HUD

- **Bottom console:** two MFDs. **Status** (left) holds the legs compass, armour diagram and jump lamp.
  - The diagram is a grid of squares laid out like the mech: torso `CT` and legs `LG` in the middle column, and **one square per weapon** at its hardpoint (`LA`/`RA` arms left and right of the torso, `LS`/`RS` shoulders and `CH` chest above it).
  - Every square **fills from the bottom with its HP level** and shows the number. Border, fill and number are green, then yellow, then red as it drops, grey and struck through at 0. A missing weapon is dimmed. **Weapons** (right) shows each weapon's fire group number, name, durability, ammo, state and clip bar. Weapons of a toggled-off group are dimmed.
  - Durability is a monospace number, coloured like the squares; offline shows `OFFLINE` and greys the row.
  - Clip-less weapons show `--` for ammo and never show a reload state.
- **Cross and dot:** two marks, because the torso trails the camera.
  - The **dot** (amber, always at the screen centre) is where the camera looks.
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
