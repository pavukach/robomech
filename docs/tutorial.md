# Tutorial

Code: `src/game/Tutorial.ts` (the steps), `src/scenes/TitleScene.ts` (the offer), `src/scenes/GameScene.ts` (hooks, first and last menu), `Raid.spawnTarget` and `HostSim.hurt` (host side). Numbers: `tutorial` in `data/game.json`.

## The offer

The first time the game starts, the title screen puts a panel over everything: one line saying what it is for (pass the quick tutorial to be sure of the controls and the basics), a `START TUTORIAL` button (the large one) and, under it, a small `SKIP TUTORIAL`. There is no close box, and Esc and clicks outside do nothing: the only way out is one of the two buttons. Either answer is remembered (`settings.tutorial`), so it is not offered again.

The title menu's small `TUTORIAL` button starts it again at any time.

## The match

The tutorial is an offline raid on its own map with its own mech (the first-deploy menu of [ui-design.md](ui-design.md#hud) is replaced by a single `START`): no AI pilots, **no waves**, a match that does not run out. The host is in the same tab, so the tutorial reads its state directly; the wire format is untouched. The mech is `loadout` in the data: long-range weapons in fire group 1, close-range ones in group 2. The pilot's own presets are never touched, and it pays no credits.

## Steps

One action at a time. Each shows `n/10`, a short uppercase line and the keys it uses (hidden on touch); when it is done the strip goes green for a moment, then the next one comes. Markers are flat amber diamonds over the thing to look at or reach, with the distance in metres; off screen, an arrow at the screen edge points the way.

1. **Look.** Markers hang around the pilot (ahead-right, left and up, behind). One goes as soon as the camera's dot (not the weapon cross) is over it.
2. **One group.** Destroy a stationary target with the **active-group button** (group 1 is selected). If it falls to fire-all, it is rolled back: the strip says what the button is about and another target stands up.
3. **Walk.** A marker on the ground far away (open, level, in sight, inside the arena); get close to it.
4. **Switch.** Select fire group 2.
5. **Group 2.** A near target, the same rule: the active-group button with group 2 selected.
6. **All groups.** A bulky target (`dummy` in `data/npcs.json`): it only counts when fire-all was used, otherwise it is rolled back the same way.
7. **Ability.** Use the mech's ability (the tutorial mech has Jump).
8. **Repair.** The host takes a share of torso and legs HP; press repair and let it finish (everything full again).
9. **Reload.** Reload **by hand** with `R`, which needs a weapon that has fired (the line asks for a shot first).
10. **Bot.** Walk to a marker again, where a still AI pilot stands with half its HP and every second weapon offline, and destroy it.

**Notes** between them (after 2, 7 and 9: score, HP and weapon wear, remnants) say something about the game and ask for nothing; they show for a few seconds and go on by themselves.

Then `COMPLETE` with `FINISH`, which returns to the title. Esc gives the usual menu in between, with `Leave match`.

## Decisions

- **"Looking at things in the crosshair"** was read as the camera's dot, not the weapon cross: the cross trails the torso, and looking is about the camera.
- **"Switching loadout to 2"** was read as selecting fire group 2 ([weapons.md](weapons.md#fire-groups)); there is only one loadout in the match.
- **Targets are harmless NPCs** that stand still (`spawnTarget`): a hauler, and for the bulky one a `dummy` (a data entry that never spawns in waves). Nothing shoots back until the last step. The repair step damages the pilot directly, since nothing else would. The bot is added by the host on demand (`RoomHost.tutorialBot`, `HostSim.placeBot`) and held still by `Bot.still`; it still turns and shoots, weakly.
- **"Roll back"** (a target that fell to the wrong button): a new target of the same kind stands up and the strip names the right button for a few seconds, so the pilot learns the active-group button fires one group and fire-all fires everything.
- **Notes** (steps that ask for nothing) are the only place the tutorial uses full sentences.
- **Copy rules:** the tutorial's lines are instructions, the one exception to "no tutorial sentences" in [ui-design.md](ui-design.md#copy-rules); they stay short uppercase lines.
- **"Use bot with ability"** was read as: the tutorial's own mech has an ability (Ibex, Jump), so the pilot is made to press `Space`.
- **Declining is final for the prompt:** both answers mark it answered, even if the pilot leaves the tutorial half way. The title menu's `TUTORIAL` button is the way back.
