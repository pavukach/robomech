# UI design

Code: `src/game/Hud.ts`, `src/game/TouchControls.ts`, `src/style.css`, `src/ui/`.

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

Picking a preset, mech or weapon opens a full-screen overlay:
- **Centre:** the candidate model, which auto-spins. Dragging rotates it; auto-spin resumes after a pause. The hangar turntable behaves the same.
- **Sides:** the previous and next options, fully opaque, smaller and set back, with arrow buttons beside them.
- **Below:** the stats panel, showing values, the difference from the equipped item and comparison bars. Weapons also get a damage-over-distance chart: the equipped weapon is a dashed line, and the optimal and max ranges are marked.
  - Weapon stats are the numbers from `data/weapons.json` plus the derived DPS values; chassis stats include both turn rates.
  - The chart draws the weapon's real falloff shape; `OPT` and `MAX` markers merge when they coincide.
- **Bottom:** a row of name chips, plus Cancel and Equip. An item that does not fit (a shield on a hardpoint without room) can be looked at but not picked: its chip is dimmed, `INCOMPATIBLE` shows and Equip is disabled.
- **Stats show only what the item has.** A shield has no damage row, a passive has just its bonus and durability; comparison rows come from the item on show.
- **Presets** use the same carousel: the whole mech with its weapons on show, stats for armour, speed, total DPS and hardpoints, the weapon list as a fact. The hangar's preset row opens it, and so does the redeploy panel.

## HUD

- **Bottom console:** two MFDs. **Status** (left) holds the legs compass, armour diagram and jump lamp.
  - The diagram is a grid of squares laid out like the mech: torso `CT` and legs `LG` in the middle column, and **one square per weapon** at its hardpoint (`LA`/`RA` arms left and right of the torso, `LS`/`RS` shoulders and `CH` chest above it).
  - Every square **fills from the bottom with its HP level** and shows the number. Border, fill and number are green, then yellow, then red as it drops, grey and struck through at 0. A missing weapon is dimmed. **Weapons** (right) shows each weapon's fire group number, name, durability, ammo, state and clip bar. Weapons of a toggled-off group are dimmed.
  - Durability is a monospace number, coloured like the squares; offline shows `OFFLINE` and greys the row.
  - **Fire groups:** every row shows all five group numbers; the ones the weapon belongs to are lit, and the active group's number is amber. A weapon can be in any number of groups.
  - **Range lamp** per weapon, between name and durability: green = full damage, yellow = falling off, red = out of range, dark = nothing under the cross. It never stops a weapon from firing.
- **Damage feedback:** each hit adds to a `+N` readout beside the cross (summed over a short burst), next to the hit marker, so you know your shots are landing and in range.
- **Cross and dot:** two marks, because the torso trails the camera.
  - The **dot** (amber, always at the screen centre) is where the camera looks.
  - The **cross** (thin cross gap) is where the weapons point. It turns red over an enemy and blue over a friend, moves away from the dot while the torso turns, and sits on it when aligned. At the screen edge it is clamped.
  - The range finder sits under the cross as a neutral monospace readout in metres.
- **Legs compass:** the torso is fixed up; the legs rotate; a small amber square on the ring marks the camera heading (the same dot).
- **Ability:** the ability name plus a small cooldown bar in the Status MFD header. The bar is yellow while recharging and green when ready. A toggle that is on (rolled up, second set out) shows the name in amber. Weapons that are not out (retracted or stowed) are dimmed on the list and the diagram and show `STOWED`.
- **Top strip:** a segmented readout of mode, score, **your damage dealt this match** and time. Damage updates the instant a hit lands, same as the hit marker, so you can see it climb live, not just at the scoreboard or match end.
- **Kill feed:** monospace lines at the top right.
- **Scoreboard (Tab):** pilot, mech, score (raid), kills, deaths, damage dealt. NPC tanks carry a name-and-health tag, pilots a name tag.
- **Match over:** winner, then up to three **callouts** (top damage, top kills, best K/D — only shown if someone actually earned them) above the full results table. Terse labelled readouts, not icons or coloured badges, to match the rest of the HUD.
- **Redeploy panel:** when destroyed, a panel replaces the cross: the timer (`REDEPLOY n`, then `READY`), the selected preset with `CHANGE` (opens the preset carousel) and `DEPLOY`, locked until the timer is out. The panel also keeps clicks from grabbing the mouse.
- **Effects strip** above the console: `SLOW`, `MARKED`. A barrier shows as a bubble round the mech and its ammo on the weapon list; stowed and retracted weapons read `STOWED`.
- **Messages:** short boxed uppercase lines. Points earned show as `+50 TANK`, `+15 SCRAP`. Death uses a red-bordered box.

## Touch

Code: `src/game/TouchControls.ts`, `src/core/touch.ts`, the `html[data-touch]` rules in `src/style.css`. Touch mode is on for a coarse primary pointer, or with `?touch` on desktop.

- **Landscape only.** The first tap goes fullscreen and locks landscape where the browser allows it. Elsewhere (iOS) a `ROTATE DEVICE` cover hides the game in portrait.
- **Controls** (same switch styling as the rest of the HUD, amber when held):
  - Left side: a floating move stick, anchored where the thumb lands.
  - Right side: drag anywhere to look.
  - Bottom right: `FIRE` (active group), `ALL` (every group), the ability, `R` reload. Swap fire in the menu swaps the labels.
  - Left edge: fire group buttons `1`–`5`. Top left: `MENU` and `SCORES` (toggle).
- **No pointer lock.** "Playing" is a flag; the menu (Deploy / Resume) is the gesture that sets it. The menu hides the key list.
- **Compact HUD:** the console is shrunk and centred between the controls; the top strip, feed and scoreboard are scaled down.

## Copy rules

1. **Name things; don't describe them.** A mech shows its name ("WISP"), a weapon its name ("RAILGUN"), a map its name, the game its title ("ROBOMECH").
   - No taglines, role subtitles ("Light Scout"), flavour text, or small explanatory lines under a name.
2. **Data over prose.** Show facts as labelled values, stats, bars or lamps (`MAP  Highlands`, `PILOTS 3/8`), not sentences.
3. **Short uppercase nouns** for labels and states: `RELOAD`, `OVERHEAT`, `RANGE`, `READY`, `LIVE`.
4. **No hints or tutorial sentences in the main UI.** Controls are listed only in the in-game menu, as key/action pairs.
5. **Terse system messages:** `ROOM FULL`, `CODE COPIED`, `CONNECTING ABC12`, `RIGHT SHOULDER WEAPON OFFLINE`.

## Decisions

- **"A scoring display, combined with medals or something simpler"** was read as: keep the cockpit's own language (terse labelled readouts) rather than importing another game's medal cards, which would clash with "avoid decorative animation" and "prefer lamps to badges". The result is a live damage readout (progress, visible the whole match) plus a handful of end-of-match callouts in the same style as everything else.

- **Mobile:** touch controls use the same input path as the keyboard (movement axis, look delta, button bits, `Digit`/`Tab` keys), so the sim and wire format are untouched. Orientation is locked from JS where possible and otherwise covered by a rotate prompt, since iOS cannot lock it. Menus on short screens are only shrunk to fit, not redesigned.
