# Onboarding, one care stat, status bar icon, and a field guide

Status: approach approved in conversation, pending doc review. Builds on release 0.1.7 (`GAME_VERSION = 7`).

## Why

A first-time user opens the panel and sees hearts, two meters, four item tiles, a party row, and an egg bar with no
explanation of any of it. Energy makes that worse: it is a second care stat with its own food and its own penalty, and
it adds nothing the player enjoys. The fix is fewer things to understand, and an explanation of the ones that remain.
Separately, the party has no long-term goal once it is full, and the status bar entry is plain text.

## Goals

1. Every control and meter in the panel explains itself on hover.
2. A short first-run tour inside the panel, shown once, replayable.
3. Energy is gone. Fullness is the only care stat.
4. Meat is the only food.
5. A digivice icon before the buddy's name in the status bar.
6. Petting is discoverable. (It already exists: clicking the pet plays `happy` and floats hearts, `media/script.js`.)
7. A field guide of every form, showing the ones the player has raised and silhouettes for the rest.

## Non-goals and anti-goals

- No sparring or battles in this round.
- No change to XP income, the level curve, bits, eggs, potions, or the frenzy.
- No new care mechanic replaces energy. Anti-goal: simplification that quietly adds a chore back.
- Petting stays cosmetic. No XP, bits, or fullness from it, so it cannot be farmed.
- No use of VS Code's native walkthrough (`contributes.walkthroughs`). It lives on the Get Started page, away from the pet.
- The field guide is read-only. Clicking an entry does nothing.
- No browser `alert`/`confirm` in the webview (carried over from the previous spec).

## Approaches

**Onboarding.** Three options were considered:

- *Hover text only.* Cheapest, always available, but a new user has to go hunting for it.
- *Native VS Code walkthrough.* Standard, but it shows on a different page from the thing it explains.
- *Hover text plus an in-panel tour* (chosen). The tour points at the real controls once; hover text is the reference
  afterwards.

**Status bar icon.** The status bar renders only icon-font glyphs, in one color, so `resources/digivice.webp` cannot be
used directly. Options: reuse a built-in codicon (`$(device-mobile)`, wrong shape) or contribute a custom icon font
with a digivice silhouette (chosen).

**Field guide location.** A separate editor-area panel has more room; a view inside the pet panel keeps everything in
one place and reuses the thumbnail CSS. Chosen: inside the pet panel. (My call, not discussed.)

## Design

### 1. Remove energy (`src/model/pet.ts`, `src/model/game.ts`)

- Delete from `RULES`: `maxEnergy`, `energyCostPerXp`, `energyRegenPerMinuteAsleep`, `exhaustedXpMultiplier`.
- Delete `PetState.energy`, the `exhausted` mood, and the `exhausted` event. `mood` is then
  sleeping, starving, hungry, or happy.
- `recordActivity` no longer drains anything. The only XP penalty left is starving (x0.5).
- `tick` no longer regenerates anything while asleep. Sleep stays: it is the idle animation and it pauses hunger.
- `parseState` stops requiring `energy`; old saves carry it and it is dropped like other removed fields.
  `STATE_VERSION` stays 1.
- Webview: remove the Energy row, the sweat reaction, `--energy` uses tied to the meter, and `MOOD_LABELS.exhausted`.
  The Fullness row stays as hearts.
- Status bar tooltip: `"<Name>: 75% full. Click to open."`

### 2. One food

- `FoodKind`, `FOODS`, and `ROSTER.foodPrices` collapse to a single food: `RULES.meatFullness = 25`,
  `ROSTER.meatPrice = 100`. `feed(state)` and `feedGame(game)` take no kind. The `cannotAfford` event loses its `food`.
- Meat is still bought as it is eaten (click, or drag onto the pet). One meat is one heart of four.
- The Items grid shows two tiles: Meat and XP Potion.
- The version 2 refund (`refundV2`) still needs the three old food names and prices. Keep them as a private legacy
  table in `game.ts`. No later version stores food, so no new refund is needed.
- `GAME_VERSION` becomes 8 (see section 6 for the other reason).

### 3. Hover text

Native `title` attributes, matching the item tiles that already have them. Each also sets a matching `aria-label`
where the element is interactive. Wording is the builder's, within these meanings:

| Element | Says |
|---|---|
| Pet sprite | Click to pet it. |
| Hearts | Fullness. Drains while you work. At zero your Digimon earns half XP and cannot evolve. Feed it meat. |
| XP meter | XP comes from coding: edits, saves, commits, terminal commands, and Claude sessions. |
| Stage button | Existing "Change form", or what the stage is when there is only one form. |
| Bits | Earned from coding. Spend on meat and XP potions. |
| Meat, potion, `+` | Existing text, with energy wording removed. |
| Party slots | Existing switch text, plus "drag to reorder". Empty slots: "Empty slot. Earn an egg to fill it." |
| Egg bar | Coding fills it. A full bar gives a new egg and starts a 30 minute frenzy (XP x3). |
| Guide button | Open the field guide. |
| Age | Time VS Code has been open with this Digimon. |

The pet gets `cursor: pointer` when it can be petted (not an egg, not asleep).

### 4. First-run tour

- An overlay inside the webview: a dimmed panel, one highlighted region, a small card with one or two sentences,
  `Next` and `Skip`. Five steps:
  1. The pet: it earns XP whenever you code, and you can click it.
  2. Hearts: it gets hungry while you work; starving halves XP.
  3. Items: bits come from coding; meat feeds it, potions give XP.
  4. Party and egg bar: coding earns eggs; each egg is a new buddy and a frenzy.
  5. Guide button: track every form you have raised.
- It starts the first time the panel renders a hatched (non-egg) buddy with no evolution scene running, because an egg
  hides the meters and already shows "Write some code to hatch it."
- Seen-state lives in `globalState` (`digimon.tourSeen`), the same place as the Claude hook's don't-ask flag. The
  extension tells the webview whether to start it; the webview reports back when it is finished or skipped.
- Existing users see it once after upgrading. That is intended: the rules changed.
- New command `Digimon: Show Tour` replays it (opens the view first if needed). While the active buddy is an egg the
  tour's targets are hidden, so the command shows an info message ("Hatch your egg first") instead.
- Keyboard: `Enter`/`Space` advance, `Escape` skips. Respects `prefers-reduced-motion`.

### 5. Status bar icon

- Add a monochrome digivice silhouette as an SVG, traced by hand from `resources/digivice.webp` (rounded body, square
  screen, three buttons), readable at 16px.
- Build it into a one-glyph WOFF and register it under `contributes.icons` as `digimon-digivice`.
- `statusText` returns `$(digimon-digivice) Paildramon Lv 35`, with the frenzy suffix unchanged.
- The font is generated by a script and both the SVG and the WOFF are committed. Tooling is the builder's choice; it
  must be a dev dependency or a one-off script, not a runtime dependency.

### 6. Field guide

**Data.** `GameState` gains `seen: readonly string[]`, the species (sprite names) the player has ever had, in first-seen
order. A species is added when a buddy first shows it as its highest stage: at `createGame`, `chooseEgg`, hatch,
each `evolved` event, and `chooseBranch`. Changing form adds nothing, since those forms were already reached.
Some species appear in two lines (Woodmon, BlackTailmon, YukimiBotamon, LadyDevimon, Lilithmon); seeing one once
fills both places.

**Start Over.** `startOver` replaces the whole game, so it wipes the guide too. The Start Over confirmation says so.
(My call: Start Over means everything.)

**Migration.** Saves before version 8 have no `seen`. Backfill it from the current party: every stage each buddy has
reached on its line and branch. Forms raised on buddies that were since released cannot be recovered. A malformed
`seen` in a version 8 save is rebuilt the same way rather than failing the save.

**View.** A `Guide` button in the panel footer swaps the readout (everything under the screen) for the guide; `Back`
returns. The footer is hidden today while the active buddy is an egg; restructure it so only Age hides and the Guide
button is always reachable. The guide shows a count ("37 of 125 discovered": distinct species including eggs, computed
from `LINES`, never hard-coded) and one block per line in
`LINES` order: the egg, Baby I, Baby II, Child in a row, then the two Adult to Ultimate paths as two rows of three.
Seen entries show the idle sprite and name on hover. Unseen entries show the sprite as a black silhouette and `???`.

**Transport.** Guide data (about 130 sprite URIs) is sent only when the webview asks for it, not in every state
message. It is re-sent if `seen` changes while the guide is open.

### 7. Docs

Update `README.md` (care section, screenshot alt text), `CHANGELOG.md`, and any `docs/` page that mentions energy,
vitamins, or sirloin. The README screenshot itself will be stale; replacing it is left to Austin.

The last task is release prep as in the previous plan: bump `package.json` to 0.1.8 and add a dated 0.1.8 changelog
entry. No publish. (My call.)

## Testing

- `pet.test.ts`, `game.test.ts`: remove energy and multi-food cases; add: XP is unaffected by long activity (no
  exhaustion), a version 7 save with `energy` and without `seen` loads with every buddy's level intact and `seen`
  backfilled, `seen` grows on hatch, evolve, branch choice, and egg choice, and never on form change.
- `statusText.test.ts`: icon prefix.
- Existing tests that only assert energy behavior are deleted with the feature; nothing else is weakened.

## Left to the builder

- Exact tooltip and tour wording, tour card styling, and how the highlighted region is drawn.
- Icon font tooling and the silhouette's exact pixels.
- Whether guide rendering lives in `script.js` or a second file.
