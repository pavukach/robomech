# UI design

Code: `src/game/Hud.ts`, `src/game/TouchControls.ts`, `src/style.css`, `src/ui/`, `src/core/profiler.ts`.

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

## Title

`PLAY ONLINE` is the one big button: it puts the pilot in a public match with no room to choose ([netcode.md](netcode.md#rooms-and-signalling)). Under it, smaller: `HOST` and `JOIN` (private matches with friends, a code or a custom room), then `HANGAR`, `PRACTICE` and the settings. Leaving a match returns here.

## Controls

- **Toggle:** a switch (a square knob in a slot, amber and slid across when on), never a native checkbox.
- **Slider:** a recessed slot with a handle that has the amber strip of a button.
- **Number:** a stepper, the field between a `−` and a `+` button (they repeat while held, `src/ui/stepper.ts`); no native spinner.
- **Choice:** a select with a flat chevron.

## Selection carousel

Picking a mech or weapon opens a full-screen overlay:
- **Centre:** the candidate model, which auto-spins. Dragging rotates it; auto-spin resumes after a pause. The hangar turntable behaves the same.
- **Sides:** the previous and next options, fully opaque, smaller and set back, with arrow buttons beside them.
- **Below:** the stats panel, showing values, the difference from the equipped item and comparison bars. Weapons also get a damage-over-distance chart: the equipped weapon is a dashed line, and the optimal and max ranges are marked.
  - Weapon stats are the numbers from `data/weapons.json` plus the derived DPS values and the clip's total damage and time to empty; chassis stats include both turn rates.
  - Numbers that compare between weapons are stat rows, not facts: projectile speed (`Speed m/s`, projectiles and missiles only) and a launcher's `Dead zone m`.
  - **Effects are spelled out** as fact lines under the stats (slow strength and time, mark bonus, splash, armour split between weapons/legs and torso, what a shield or barrier covers and soaks, the lock a launcher needs), since a bare number does not say what it does. Facts say what happens, not the plumbing (EZ-D "repairs you", not which part).
  - The chart draws the weapon's real falloff shape; `OPT` and `MAX` markers merge when they coincide. A launcher's deadzone is a `MIN` marker with 0 damage before it.
- **Bottom:** a row of name chips, plus Cancel and Equip. An item that does not fit (a shield on a hardpoint without room) can be looked at but not picked: its chip is dimmed, `INCOMPATIBLE` shows and Equip is disabled.
- **Lock-on HUD:** a box over the locked target fills as the lock builds and turns red when locked; a launcher's range lamp and state (`LOCK 40%`, `LOCKED`) follow the lock, not the range-finder ([weapons.md](weapons.md#lock-on)).
- **Stats show only what the item has.** A shield has no damage row, a passive has just its bonus and durability; comparison rows come from the item on show.

## Loadout summary

Under the hardpoints in the hangar, what the whole build brings, so weapons are judged together and not one at a time:
- **Rows:** sustained DPS, burst DPS, total clip damage, DPS against a marked target (only with a designator), the distance band where the total is within a fifth of its peak, effective torso and leg HP (armour and barrier counted), shield plate durability, speed and turn rate. Passives are applied (damage, reload, armour, mobility).
- **Graph:** total sustained DPS over distance, stacked by weapon in each weapon's colour, with the best-range band shaded and a colour legend. Weapons work at different ranges, so the shape (a close spike, a flat long tail) matters more than the number.
- **Janus** has two weapon sets and only one is out at a time, so it gets one summary per set; passives and shields count only in the set that carries them.
- Code: `src/ui/loadoutSummary.ts`.

## Compare

`/compare/weapons` and `/compare/mechs` (`src/ui/ComparePage.ts`): a plain page, no game, with the stats of the carousel (`src/ui/statDefs.ts`) in a table. A form on the left lists the items; a filter (name, class, type) narrows the list, `ADD` takes one, `ADD ALL MATCHING` takes everything that passes the filter, `CLEAR` empties the table, and the `✕` before a name in the table removes that item. Pressing a column header sorts by it (biggest first, again reverses, a third press clears; names go A to Z first). The first item added is the **reference**: every other cell is tinted green when it is better than the reference and red when worse (by the stat's `better` direction, stronger with the gap) and says the difference in percent. Pressing a name makes it the reference. The picked items live in the URL (`?ids=`), so a comparison can be shared. The deploy step writes a copy of the page at each of the two paths, so they open directly on a static host.

## Faults

When something breaks the pilot gets a panel over everything, never a blank or frozen screen: a title (`SYSTEM FAULT`, `STARTUP FAILED`, `LOAD FAILED`, `WEBGL UNAVAILABLE`, `GRAPHICS LOST`), the error text, `RELOAD` and `COPY DETAILS`. An error while running also offers `CONTINUE`, since the game may still work. `GRAPHICS LOST` goes away by itself if the browser gives the graphics context back. Refusals by the browser (pointer lock, fullscreen, clipboard) are only logged. Expected failures (no room, host unreachable) stay toasts. Code: `src/core/errors.ts`; `report` there is the one place a crash reporter would hook into (there is none yet).

## Preset choice

There is no preset screen. The five presets are simply there, in the hangar, on the first-deploy menu and on the redeploy panel: the selected preset's mech in the middle of the podium (auto-spins, drag to rotate), the previous and next beside it, smaller and set back; three show at a time, like the carousel. In the hangar the picture is centred in the space left of the hardpoint panel. Under them a row with every preset's name as a chip (`1 · WISP` … `5 · GOLIATH`, the selected one marked), between `◀` and `▶`. A chip, the arrow buttons and the left / right keys move the selection, which is saved at once. **Changing the selection moves the mechs like a carousel:** every preset's mech is built and sits on a rail; the old one slides aside and shrinks to a neighbour, the new one comes to the middle, one leaving past a neighbour keeps going and shrinks away, one arriving grows in from the far side. The framing is the same for every preset (sized for the tallest chassis), so the view and the podium never change; a smaller mech just stands smaller. Models are only rebuilt when a preset itself changes. The hangar edits the selected preset; the hardpoint panel follows it. While a mech or weapon carousel is open, the presets are hidden.

## HUD

- **Bottom console:** two MFDs. **Status** (left) holds the legs compass, armour diagram and jump lamp.
  - The diagram is a grid of squares laid out like the mech: torso `CT` and legs `LG` in the middle column, and **one square per weapon** at its hardpoint (`LA`/`RA` arms left and right of the torso, `LS`/`RS` shoulders and `CH` chest above it).
  - Every square **fills from the bottom with its HP level** and shows the number. Border, fill and number are green, then yellow, then red as it drops, grey and struck through at 0. A missing weapon is dimmed. **Weapons** (right) shows each weapon's fire group number, name, durability, ammo, state and clip bar. Weapons of a toggled-off group are dimmed.
  - Durability is a monospace number, coloured like the squares; offline shows `OFFLINE` and greys the row.
  - **Fire groups:** every row shows all five group numbers; the ones the weapon belongs to are lit, and the active group's number is amber. A weapon can be in any number of groups.
  - **Range lamp** per weapon, between name and durability: green = full damage, yellow = falling off, red = out of range, dark = nothing under the cross. It never stops a weapon from firing.
- **Damage feedback:** the hit marker flashes on the cross, and a monospace **damage number** appears where the hit landed, on the target. It rises a little and fades within about a second. Rapid hits on the same target add up into one growing number, so a stream doesn't spam. A killing hit reads red.
- **Target tags** over other mechs and NPCs: the name (side colour: amber enemy, blue friend), effect labels (`SLOW`, `MARK`), a thin flat HP bar with a monospace `cur/max` readout, coloured like the armour squares, and a small chevron pointing down at the target. Mechs show torso HP (the part that kills). A pilot self-repairing has a green cross before the name. Tags shrink with distance and hide when dead, behind the camera or very far away.
- **Cross and dot:** two marks, because the torso trails the camera.
  - The **dot** (amber, always at the screen centre) is where the camera looks.
  - The **cross** (thin cross gap) is where the weapons point. It turns red over an enemy and blue over a friend, moves away from the dot while the torso turns, and sits on it when aligned. At the screen edge it is clamped.
  - The range finder sits under the cross as a neutral monospace readout in metres.
- **Legs compass:** the torso is fixed up; the legs rotate; a small amber square on the ring marks the camera heading (the same dot).
- **Ability:** the ability name plus a small cooldown bar in the Status MFD header. The bar is yellow while recharging and green when ready. A toggle that is on (rolled up, second set out) shows the name in amber. Weapons that are not out (stowed, or retracted into a rolled ball) are dimmed on the list and the diagram and show `STOWED`.
- **Top strip:** a segmented readout of mode, score, **your damage dealt this match** and time. Damage updates the instant a hit lands, same as the hit marker, so you can see it climb live, not just at the scoreboard or match end.
- **Kill feed:** monospace lines at the top right.
- **Scoreboard (Tab):** pilot, mech, score (raid), kills, deaths, damage dealt.
- **Match over:** the credits earned and the new total, the winner, then up to three **callouts** (top damage, top kills, best K/D — only shown if someone actually earned them) above the full results table. Terse labelled readouts, not icons or coloured badges, to match the rest of the HUD.
- **First deploy:** a pilot enters a match undeployed, with the camera circling high over the arena. The menu is titled `DEPLOY` and holds the preset choice (above) and `DEPLOY`, which sends the pilot in as the selected preset (and grabs the mouse). Clicks on it don't grab the mouse. Once deployed, Esc gives the usual menu.
- **Redeploy panel:** when destroyed, a panel replaces the cross: the timer (`REDEPLOY n`, then `READY`), the preset choice (above) and `DEPLOY`, locked until the timer is out. The panel also keeps clicks from grabbing the mouse.
- **Effects strip** above the console: `SLOW`, `MARKED`, and a self-repair's progress (`CHARGE 40%`, then `REPAIR 60%`, percent of the way to full repair) with a filling bar under the word. A barrier shows as a bubble round the mech and its ammo on the weapon list; stowed weapons read `STOWED`.
- **Messages:** short boxed uppercase lines. Points earned show as `+50 TANK`, `+60 REMNANT`, `REPAIRED`. Death uses a red-bordered box.

## Touch

Code: `src/game/TouchControls.ts`, `src/core/touch.ts`, the `html[data-touch]` rules in `src/style.css`. Touch mode is on for a coarse primary pointer, or with `?touch` on desktop.

- **Landscape only.** The first tap goes fullscreen and locks landscape where the browser allows it. Elsewhere (iOS) a `ROTATE DEVICE` cover hides the game in portrait.
- **Controls** (same switch styling as the rest of the HUD, amber when held). Buttons carry **icons, not words**; only the fire group buttons keep their digits.
  - Left side: a **fixed** move stick. It never moves; a thumb anywhere on the left part steers it relative to its centre.
  - Right side: drag anywhere to look.
  - Bottom right: **one fire button** (the big one), and beside it a smaller **switch** for what it fires: off, every weapon (crosshair in brackets on the fire button); lit, the active group (crosshair). Flipping it while firing changes over at once. Then the ability (its own icon: jump, dash, roll, swap; recharging fills it from the bottom, amber while a toggle is on), **repair** (a cross; hold it like `H`; the charge and the repair fill it from the bottom, amber once repairing) and reload.
  - **The fire button is the aim stick.** It stays held while the finger is down, wherever it slides. The offset from the **button's centre** turns the view: its direction is the turn direction, its length the turn speed (a small dead zone round the centre, full speed well outside the button, the speed growing gently). A ring round the button and a dot show the offset. So one thumb fires and aims at once.
  - Left edge: fire group buttons `1`–`5`. Top left: menu and scores (toggle).
  - Nothing overlaps: groups above the stick, the console between the stick and the fire cluster. Long presses never open the context menu.
- **No pointer lock.** "Playing" is a flag; the menu (Deploy / Resume) is the gesture that sets it. The menu hides the key list.
- **Compact HUD:** the console is shrunk and centred between the controls, without the MFD headers (the ability is on its button) and without the state text (the bar colour already says reload / overheat, the dimmed row stowed / offline). The top strip, feed and scoreboard are scaled down.

## Quality

Code: `src/core/quality.ts`; numbers in `quality` in `data/game.json`.

- Two tiers, **high** and **low**: pixel ratio cap, antialiasing, sun shadow map size and shadow box, debris cap. Settings → `QUALITY` picks `AUTO` / `LOW` / `HIGH`; `AUTO` is low on touch devices and on machines with 4 or fewer cores. A change reloads the page (antialiasing is fixed when the renderer is made).
- **Menus** (title, lobby, hangar) are capped at 30 frames a second; the match runs at the display rate.
- **Adaptive resolution** on every tier: while frames stay slow the render scale steps down, while they stay fast it steps back up, never above the tier's pixel ratio.

## Profiler

A developer overlay, not part of the cockpit: `F3` toggles it, so does the in-game menu's `PROFILER` switch (phones have no F3), `?prof` in the URL starts with it on, `prof.report()` in the console prints the same numbers as a table.

- Top: FPS, frame time (average and worst), GPU time (where the browser has the WebGL timer query, else `n/a`), draw calls, triangles, live geometries, textures, shader programs, JS heap.
- Below: every timed section as a tree (`FRAME` and its steps, `HOST` and its tick steps when this tab hosts), with ms per frame, the worst single call and calls per frame, over half-second windows.
- **Benchmark** (in-game menu): the camera flies the same 30 s loop over the arena every run, the sun's shadow box following it, then a panel shows FPS, frame time (average, 95th percentile, worst), GPU time (with the profiler on), tier, render scale, draws and triangles. Compare tiers and devices on the same map.
- New work worth watching gets a section: `prof.time("name", fn)` or `prof.begin("name")` … `prof.end()`. Sections nest by call order. Measuring stops when the overlay is off.

## Copy rules

1. **Name things; don't describe them.** A mech shows its name ("WISP"), a weapon its name ("RAILGUN"), a map its name, the game its title ("ROBOMECH").
   - No taglines, role subtitles ("Light Scout"), flavour text, or small explanatory lines under a name.
2. **Data over prose.** Show facts as labelled values, stats, bars or lamps (`MAP  Highlands`, `PILOTS 3/8`), not sentences.
3. **Short uppercase nouns** for labels and states: `RELOAD`, `OVERHEAT`, `RANGE`, `READY`, `LIVE`.
4. **No hints or tutorial sentences in the main UI.** Controls are listed only in the in-game menu, as key/action pairs. The one exception is the [tutorial](tutorial.md), whose lines are short uppercase instructions.
5. **Terse system messages:** `ROOM FULL`, `CODE COPIED`, `CONNECTING ABC12`, `RIGHT SHOULDER WEAPON OFFLINE`.

## Decisions

- **"A scoring display, combined with medals or something simpler"** was read as: keep the cockpit's own language (terse labelled readouts) rather than importing another game's medal cards, which would clash with "avoid decorative animation" and "prefer lamps to badges". The result is a live damage readout (progress, visible the whole match) plus a handful of end-of-match callouts in the same style as everything else.

- **"Show all loadouts, like all weapon names are shown"** was read as the carousel's row of name chips: the preset rail lists all five names. Only three mechs show, as in the carousel.
- **"Loadout change should be an actual move, like weapon change"** was read as the preset mechs sliding along the rail when the selection changes, like Janus's weapons moving instead of popping, rather than the three models being rebuilt.
- **"Choose the loadout before the first deploy":** a match no longer drops the pilot straight in; the first menu is a deploy menu with the presets, and the host spawns the pilot only on `DEPLOY` (the same `respawn` message as a redeploy).
- **Damage numbers replace the `+N` beside the cross.** The number at the hit says both that you hit and what, and the top strip's `DMG` still sums the match. A hit whose point is off screen shows only the hit marker.
- **Tags show one bar, torso HP**, not legs too: the torso is what kills, and a second bar would make the tag slower to read. Max is the chassis' torso HP; NPCs use their own HP. With maps growing, tags are drawn well beyond weapon range and shrink with distance instead of being cut off near it.

- **Mobile:** touch controls use the same input path as the keyboard (movement axis, look delta, button bits, `Digit`/`Tab` keys), so the sim and wire format are untouched. Orientation is locked from JS where possible and otherwise covered by a rotate prompt, since iOS cannot lock it. Menus on short screens are only shrunk to fit, not redesigned.
- **"Fire and aim at the same time … offset is turn speed":** turn speed grows with the square of the offset for fine aim near the middle. Dragging on the look area stays a direct drag.
- **"Small button toggles fire all / fire selected, firing is the same big button; don't spawn the joystick, the button is the joystick; turn rate change less steep":** the second fire button became a switch, so there is one place to fire from. The aim offset is now measured from the button's centre (it used to be from where the finger landed), with a dead zone so a press near the middle doesn't turn. The full-speed ring is wider and the top speed lower, so the speed rises more gently. The switch starts on fire all; the swap-fire setting still decides which mouse button that is.
- **"Measure each in-game thing so we know what to optimise":** one profiler with named sections across the client frame, destruction and the host tick, instead of the browser's own profiler, so a session can be read live in game. Render is a single section on the CPU (three.js gives no split between the shadow and main pass) plus its GPU time.
- **"/compare/{weapons}/mechs route":** read as two pages, `/compare/weapons` and `/compare/mechs`, with a tab to switch. "Green/red depending on difference" was read as a comparison against one reference row (the first added, changeable), not against the best of the column.
