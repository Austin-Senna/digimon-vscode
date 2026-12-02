# Onboarding, One Care Stat, Status Bar Icon, Field Guide Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the panel explain itself (hover text and a first-run tour), remove energy and the two extra foods, add a digivice glyph to the status bar, and add a field guide of every form raised.

**Architecture:** Game rules stay pure functions in `src/model/`. The guide's data is one new `seen` list on `GameState`, maintained inside the model so no caller can forget it. The webview stays a dumb renderer: the extension decides whether the tour runs and sends guide data only on request.

**Tech Stack:** TypeScript, VS Code extension API, plain JS/CSS webview, mocha (`npm run test:unit`), Python fontTools via `uv` for a one-off icon font build.

**Spec:** `docs/superpowers/specs/2026-12-01-onboarding-simplify-care-guide-design.md`

## Global Constraints

- No change to XP income, level curve, bits, eggs, potions, or frenzy.
- Petting stays cosmetic: no XP, bits, or fullness.
- No `alert`/`confirm` in the webview; no `contributes.walkthroughs`.
- No runtime dependency added. Icon tooling is a one-off script.
- `GAME_VERSION` becomes 8; `STATE_VERSION` stays 1.
- Python follows the AGENTS.md function shape; no em dashes in any copy.
- Do not weaken tests. Tests that only assert energy or multi-food behavior are deleted with the feature.
- Run `npm run test:unit` and `npm run compile` before each commit.

## Review Focus

1. A 0.1.7 window open beside 0.1.8: the older window must refuse the version 8 save, not load it without `energy`. Pinned in Task 1.
2. A version 7 save whose buddy has `energy: 0` and `fullness: 0` loads with level intact and earns XP at x0.5, not x0.25. Pinned in Task 1.
3. Species shared by two lines (Woodmon, BlackTailmon, YukimiBotamon, LadyDevimon, Lilithmon) count once in `seen` and in the total. Pinned in Task 3.
4. A version 8 save with a malformed `seen` (not an array, unknown names, duplicates) loads with `seen` rebuilt rather than failing. Pinned in Task 3.
5. `Digimon: Show Tour` while the active buddy is an egg, or before the panel has ever been opened. Not unit-testable; checked by hand in Task 6.

---

### Task 1: Remove energy

**Files:**
- Modify: `src/model/pet.ts`, `src/model/game.ts` (version only), `src/statusBar.ts`, `src/extension.ts` (`notify`), `src/DigimonPlaygroundProvider.ts`, `media/index.html`, `media/script.js`, `media/styles.css`
- Test: `src/test/unit/pet.test.ts`, `src/test/unit/game.test.ts`

**Interfaces:**
- Produces: `PetState` without `energy`; `Mood = 'sleeping' | 'starving' | 'hungry' | 'happy'`; `PetEvent` without `exhausted`; `GAME_VERSION = 8`.

- [ ] **Step 1: Write failing tests** in `pet.test.ts` and `game.test.ts`:

```ts
test('long activity never tires the pet', () => {
    // 2,000 saves 30s apart, fed throughout: every one earns the full 15 XP
    let pet = hatched(T0); // existing helper for a non-egg pet, or build one inline
    const start = pet.xp;
    for (let i = 1; i <= 2000; i++) {
        pet = { ...recordActivity(pet, 'save', T0 + i * 30_000).state, fullness: RULES.maxFullness };
    }
    assert.strictEqual(pet.xp - start, 2000 * 15);
    assert.ok(!('energy' in pet));
});

test('old saves carrying energy load and drop it', () => {
    const parsed = parseState({ ...createEgg(T0, () => 0), energy: 0 });
    assert.ok(parsed && !('energy' in parsed));
});

test('a starving buddy from a version 7 save earns half XP, not a quarter', () => {
    const v7 = { ...createGame(T0, () => 0), version: 7 } as Record<string, unknown>;
    v7.buddies = [{ ...(v7.buddies as object[])[0], stage: 'child', form: 'child', xp: xpForLevel(12), fullness: 0, energy: 0 }];
    delete v7.seen;
    const game = parseGame(v7)!;
    assert.strictEqual(game.version, 8);
    assert.strictEqual(levelOf(activeBuddy(game).xp), 12);
    const after = recordGameActivity(game, 'commit', T0 + 60_000).state;
    assert.strictEqual(activeBuddy(after).xp - activeBuddy(game).xp, 15);
});

test('a save from a newer version is refused', () => {
    assert.strictEqual(parseGame({ ...createGame(T0, () => 0), version: 9 }), undefined);
});
```

- [ ] **Step 2: Run** `npm run test:unit`. Expected: the new tests fail (energy still present, version 7).
- [ ] **Step 3: Model.** In `pet.ts` delete `RULES.maxEnergy`, `energyCostPerXp`, `energyRegenPerMinuteAsleep`, `exhaustedXpMultiplier`, `PetState.energy`, the `exhausted` mood and event, and `energy` from `NUMBER_FIELDS` and `createEgg`. `tick`: an asleep pet changes nothing but age. `recordActivity`: XP is `baseXp * (starving ? 0.5 : 1) * xpMultiplier`. Fix the doc comments that mention energy. In `game.ts` set `GAME_VERSION = 8` and extend the version comment: version 8 removed energy and the extra foods and added `seen`.
- [ ] **Step 4: Callers.** `statusBar.ts` tooltip becomes `` `${name}: ${fullness}% full. Click to open.` ``. Remove the `exhausted` case from `notify` in `extension.ts`, `MOOD_LABELS.exhausted` and the `energy` field from the provider's state message.
- [ ] **Step 5: Webview.** Remove the Energy `<div>` from `.meters` in `index.html`; in `script.js` remove `SEGMENTS.energy`, `fillMeter($('energy'), ...)`, `SWEAT_ART`, the exhausted branch of the mood interval, and `MOOD_ANIMATIONS.exhausted`; in `styles.css` remove `.energy-meter` rules. Keep the `--energy` color variable only if other rules still use it, and if so rename it `--warn` everywhere.
- [ ] **Step 6: Delete** the tests in `pet.test.ts` and `game.test.ts` that assert energy drain, regeneration, exhaustion, or the x0.25 stack. Remove `energy` from fixtures in the rest.
- [ ] **Step 7: Run** `npm run test:unit && npm run compile`. Expected: all pass, no type errors, `grep -rni "energy\|exhaust" src media` returns nothing.
- [ ] **Step 8: Commit** `Remove energy: fullness is the only care stat`.

### Task 2: One food

**Files:**
- Modify: `src/model/pet.ts`, `src/model/game.ts`, `src/PetController.ts`, `src/DigimonPlaygroundProvider.ts`, `src/extension.ts` (`shop`), `media/script.js`
- Test: `src/test/unit/pet.test.ts`, `src/test/unit/game.test.ts`

**Interfaces:**
- Produces: `RULES.meatFullness = 25`; `ROSTER.meatPrice = 100`; `feed(state: PetState): Update`; `feedGame(game: GameState): GameUpdate`; event `{ kind: 'cannotAfford' }` (no `food`); `PetController.feed(): void`; webview message `{ type: 'feed' }`; state message field `meat: { price: number; fullness: number }` replacing `food`.
- `FoodKind` and `FOODS` are deleted. `game.ts` keeps a private `V2_FOOD_PRICES: Record<'meat' | 'vitamin' | 'sirloin', number>` for `refundV2`.

- [ ] **Step 1: Rewrite the feeding tests** to the new signatures. Keep every existing assertion that still applies: eggs refuse, a full pet refuses and is not charged, too few bits gives `cannotAfford` and no change, one meat adds 25 fullness and costs 100 bits, the version 2 refund still pays 50/50/150 per meat/vitamin/sirloin.
- [ ] **Step 2: Run** `npm run test:unit`. Expected: compile errors on the new signatures.
- [ ] **Step 3: Implement** the interfaces above. The provider's `feed` message handler no longer checks a kind; `foodEffect` is deleted. `shop` lists `Meat` (`100 bits, +1 heart`), `XP Potion`, and `Drink XP Potion`.
- [ ] **Step 4: Webview.** `FOOD_ART` shrinks to `MEAT_ART`. `renderItems` builds exactly two tiles (Meat, XP Potion) once. Meat tooltip: `Meat: refills one heart. 100 bits. Click or drag onto your Digimon to buy and feed.` with the existing egg and not-enough-bits variants.
- [ ] **Step 5: Run** `npm run test:unit && npm run compile`; `grep -rni "vitamin\|sirloin" src media` shows only the legacy refund table and its test.
- [ ] **Step 6: Commit** `Meat is the only food`.

### Task 3: Field guide data

**Files:**
- Modify: `src/model/species.ts`, `src/model/pet.ts`, `src/model/game.ts`, `src/extension.ts` (Start Over copy)
- Test: `src/test/unit/species.test.ts`, `src/test/unit/game.test.ts`

**Interfaces:**
- Produces:
  - `species.ts`: `allSpecies(): readonly string[]`, distinct species across `LINES` in line order (egg, Baby I, Baby II, Child, good x3, bad x3).
  - `pet.ts`: `reachedSpecies(state: PetState): string[]`, the species at every stage from `digitama` through `state.stage` on its line and branch.
  - `game.ts`: `GameState.seen: readonly string[]`, distinct, first-seen order.
- `seen` is maintained in one private helper, `withSeen(game: GameState): GameState`, which appends any species from `reachedSpecies` of every buddy that is not already listed and returns the same object when nothing is new. It is called from `withFirstBuddy`, `replaceActive`, and `chooseEgg`, which covers hatch, evolution, branch choice, and new eggs.
- `parseGame`: for version 8, keep the entries of `candidate.seen` that are strings in `allSpecies()`, deduplicated; anything else (missing, not an array) starts empty. Then apply `withSeen`, which is also the backfill for older versions.

- [ ] **Step 1: Write failing tests:**

```ts
// species.test.ts
test('the guide lists each species once', () => {
    const all = allSpecies();
    assert.strictEqual(new Set(all).size, all.length);
    assert.strictEqual(all.length, 125);
    assert.strictEqual(all.filter(name => name === 'Woodmon').length, 1);
});

// game.test.ts
test('a new game has seen its egg', () => {
    assert.deepStrictEqual(createGame(T0, () => 0).seen, ['Agu_Digitama']);
});
test('hatching, evolving and choosing a path add to the guide', () => {
    // drive an Agumon egg with recordGameActivity / chooseGameBranch('good') up to Adult
    assert.deepStrictEqual(game.seen, ['Agu_Digitama', 'Zurumon', 'Koromon', 'Agumon', 'Greymon']);
});
test('choosing an egg adds it; changing form adds nothing', () => { /* chooseEgg then setGameForm */ });
test('releasing a buddy keeps what it showed', () => { /* seen unchanged after releaseBuddy */ });
test('saves before the guide are backfilled from the party', () => {
    // version 7 save, no seen, one Perfect on the bad path
    assert.deepStrictEqual(parseGame(v7)!.seen, ['Agu_Digitama', 'Zurumon', 'Koromon', 'Agumon', 'Tyrannomon', 'SkullGreymon']);
});
test('a malformed guide is rebuilt, not fatal', () => {
    for (const seen of [undefined, 'x', [1, 'Nope', 'Greymon', 'Greymon']]) {
        const game = parseGame({ ...createGame(T0, () => 0), seen })!;
        assert.ok(game.seen.includes('Agu_Digitama'));
        assert.strictEqual(new Set(game.seen).size, game.seen.length);
        assert.ok(!game.seen.includes('Nope'));
    }
});
```

- [ ] **Step 2: Run** `npm run test:unit`. Expected: fail, `allSpecies` and `seen` undefined.
- [ ] **Step 3: Implement** the interfaces.
- [ ] **Step 4: Start Over copy** in `extension.ts`: detail becomes `Every buddy, your bits and potions, and your field guide are lost for good.`
- [ ] **Step 5: Run** `npm run test:unit && npm run compile`. Expected: pass.
- [ ] **Step 6: Commit** `Track every species the player has raised`.

### Task 4: Field guide view

**Files:**
- Modify: `src/DigimonPlaygroundProvider.ts`, `media/index.html`, `media/script.js`, `media/styles.css`

**Interfaces:**
- Consumes: `GameState.seen`, `allSpecies()`, `LINES`, `spritePath`, `displayName`, `STAGE_LABELS`.
- Produces: webview message in `{ type: 'openGuide' }` and `{ type: 'closeGuide' }`; message out
  `{ type: 'guide', seen: number, total: number, lines: Array<{ base: Entry[]; good: Entry[]; bad: Entry[] }> }` with
  `Entry = { name: string; stage: string; spriteUri: string; seen: boolean; isEgg: boolean }`. Unseen entries carry `name: '???'`.
- The provider remembers whether the guide is open and re-sends `guide` from `_postState` when it is and `seen.length` changed since the last send.

- [ ] **Step 1: Provider.** Add `_guide(webview, game)` building the message, the two message handlers, and the re-send.
- [ ] **Step 2: Markup.** Wrap everything in `.readout` in `<div id="main-view">`; add a sibling `<section id="guide-view" hidden>` with a header (`Back` button, `<h2>Field Guide</h2>`, count caption) and `<div id="guide-lines">`. Restructure the footer: `<footer class="history"><button type="button" class="link" id="guide-open">Guide</button><span id="age"></span></footer>`, and change the egg rule in `styles.css` from `.device.egg .history` to `.device.egg #age` so the button stays visible for eggs.
- [ ] **Step 3: Script.** `openGuide` hides `#main-view`, shows `#guide-view`, posts the message; `Back` and `Escape` reverse it. Render each line as a block: one row of four (`base`), then two rows of three. Entries are `.thumb` divs so `showThumbFrame` animates them; unseen ones get class `unseen`. `title` is `"<name> (<stage>)"` or `"Not discovered yet (<stage>)"`.
- [ ] **Step 4: Styles.** `.thumb.unseen { filter: brightness(0); opacity: 0.45; }`, a compact grid, and `:focus-visible` on the new buttons.
- [ ] **Step 5: Verify by hand** (F5): the guide opens with an egg active and with a hatched buddy; the count matches `seen`; with the guide open, drink potions until the buddy evolves and the new form fills in without reopening; `Escape` returns.
- [ ] **Step 6: Run** `npm run compile`. **Commit** `Field guide view in the pet panel`.

### Task 5: Hover text and discoverable petting

**Files:**
- Modify: `media/index.html`, `media/script.js`, `media/styles.css`

- [ ] **Step 1: Add `title`** (and `aria-label` on interactive elements) per the spec's table, section 3. Static text goes in `index.html`; text that depends on state (stage button, party slots, egg bar during a frenzy) is set in the matching `render*` function. Copy:
  - Pet: `Click to pet` (cleared while an egg or asleep).
  - Hearts: `Fullness. It drains while you work. At zero your Digimon earns half XP and cannot evolve. Feed it meat.`
  - XP meter: `XP comes from coding: edits, saves, commits, terminal commands, and Claude sessions.`
  - Stage button with one form: `<Stage> stage. More forms unlock as it evolves.`
  - Bits: `Bits are earned from coding. Spend them on meat and XP potions.`
  - Party slot: existing text plus `. Drag to reorder.`; empty slot: `Empty slot. Earn an egg to fill it.` (empty slots lose `aria-hidden`).
  - Egg bar: `Coding fills this bar. A full bar gives a new egg and 30 minutes of triple XP.`; during a frenzy: `Coding frenzy: triple XP. Egg progress is paused until it ends.`
  - Age: `Time VS Code has been open with this Digimon.`
- [ ] **Step 2: Petting cursor.** `render` toggles class `pettable` on `#pet` when `!isEgg && mood !== 'sleeping'`; `.pet.pettable { cursor: pointer; }`.
- [ ] **Step 3: Verify by hand** every row of the table shows on hover. **Commit** `Hover text on every control; petting shows a pointer`.

### Task 6: First-run tour

**Files:**
- Modify: `src/DigimonPlaygroundProvider.ts`, `src/extension.ts`, `package.json`, `media/index.html`, `media/script.js`, `media/styles.css`
- Test: `src/test/extension.test.ts`

**Interfaces:**
- `DigimonPlaygroundProvider` constructor gains a third parameter `_memento: vscode.Memento` (pass `context.globalState`). Key: `export const TOUR_SEEN_KEY = 'digimon.tourSeen'`.
- State message gains `tour: boolean`: true when the key is unset and the active buddy is not an egg.
- Webview posts `{ type: 'tourDone' }` on finish or skip; the provider sets the key to `true`.
- `provider.showTour(): void` posts `{ type: 'tour' }`, or if the view is not resolved yet sets a flag that is flushed on the webview's `ready`.
- Command `digimon.showTour`, title `Show Tour`, category `Digimon`: if the active buddy is an egg, `showInformationMessage('Hatch your egg first. The tour points at controls an egg does not have yet.')`; otherwise run `OPEN_VIEW_COMMAND`, then `provider.showTour()`.

- [ ] **Step 1: Failing integration test** in `extension.test.ts`: `digimon.showTour` is in `vscode.commands.getCommands(true)`. Run `npm test`, expect fail.
- [ ] **Step 2: Extension side** per the interfaces. Run `npm test`, expect pass.
- [ ] **Step 3: Webview.** Markup: `<div class="tour" id="tour" hidden role="dialog" aria-modal="true" aria-labelledby="tour-text">` holding a card with `<p id="tour-text">`, a step counter, `Skip` and `Next` buttons (`Next` reads `Done` on the last step). Steps, in order, as `{ target, text }`:
  1. `#screen`: `This is your Digimon. It earns XP whenever you code, and it likes being clicked.`
  2. `.meters`: `It gets hungry while you work. With no hearts left it earns half XP, so keep it fed.`
  3. `.pantry`: `Coding earns bits. Meat refills a heart. XP potions give a quick boost.`
  4. `.party`: `Coding also fills the egg bar. Each egg is a new buddy, plus 30 minutes of triple XP.`
  5. `#guide-open`: `The Guide tracks every form you have raised. That's it. Go write some code.`
  
  The tour starts when a state with `tour: true` (or a `tour` message) arrives and `sceneRunning` is false; if a scene is running, it starts when the scene ends. Starting closes the guide view. Each step adds class `tour-target` to its target (raised above the dim layer with an outline), scrolls it into view, and places the card below it, or above when there is no room. `Enter`/`Space` advance, `Escape` skips; focus moves to `Next` on each step and returns to the pet panel at the end. A second `tour: true` state while the tour is open is ignored.
- [ ] **Step 4: Styles.** Dim layer, card, `.tour-target`; inside `@media (prefers-reduced-motion: reduce)` no transitions and `scrollIntoView` uses `behavior: 'auto'`.
- [ ] **Step 5: Verify by hand** (F5 with a fresh profile): egg shows no tour; after the hatch scene the tour starts; `Skip` and finishing both stop it reappearing on reload; `Digimon: Show Tour` replays it, works when the sidebar is closed, and shows the message with an egg active; the card stays inside a sidebar 220px wide.
- [ ] **Step 6: Run** `npm run compile`. **Commit** `First-run tour in the pet panel`.

### Task 7: Status bar icon

**Files:**
- Create: `scripts/build_icon_font.py`, `resources/digimon-icons.woff`
- Modify: `package.json`, `src/statusText.ts`, `docs/development.md`, `.vscodeignore` (exclude `scripts/`)
- Test: `src/test/unit/statusText.test.ts`

**Interfaces:**
- Produces: icon id `digimon-digivice`, glyph at U+E001 in `resources/digimon-icons.woff`.
- Deviation from the spec, same outcome: the silhouette's source is a 16x16 pixel grid inside the script (the project's art is already pixel rows) rather than a hand-traced SVG. The script and the WOFF are committed.

- [ ] **Step 1: Update tests** in `statusText.test.ts`: the three expectations become `'$(digimon-digivice) Agumon Lv 12'`, `'$(digimon-digivice) Agumon Lv 12 $(flame) 2m'`, `'$(digimon-digivice) Agumon Lv 12'`. Run, expect fail.
- [ ] **Step 2: `statusText`** prefixes `$(digimon-digivice) `. Run, expect pass.
- [ ] **Step 3: Script.** `scripts/build_icon_font.py`, run as `uv run --with fonttools scripts/build_icon_font.py`. A `ROWS` constant of 16 strings of 16 characters (`#` filled) drawing a digivice: rounded body, a hollow square screen, three button holes below it. `build(rows: list[str], out: Path) -> None` uses `fontTools.fontBuilder.FontBuilder(unitsPerEm=1024, isTTF=True)`, draws one rectangle per horizontal run of filled pixels with `TTGlyphPen`, maps U+E001 to the glyph, sets `flavor = 'woff'`, and saves. Add the command to `docs/development.md`.
- [ ] **Step 4: Register** in `package.json` under `contributes`:

```json
"icons": {
  "digimon-digivice": {
    "description": "Digivice",
    "default": { "fontPath": "resources/digimon-icons.woff", "fontCharacter": "\\E001" }
  }
}
```

- [ ] **Step 5: Verify.** Run the script; confirm the WOFF exists and is under 2 KB. F5: the status bar shows the glyph before the name, in the status bar's text color, crisp at default zoom. Adjust `ROWS` until it reads as a digivice at 16px.
- [ ] **Step 6: Run** `npm run test:unit && npm run compile`. **Commit** `Digivice icon in the status bar`.

### Task 8: Docs and release prep

**Files:**
- Modify: `README.md`, `CHANGELOG.md`, `package.json`, `package-lock.json`, any `docs/*.md` mentioning energy, vitamins, or sirloin

- [ ] **Step 1: README.** Rewrite the care paragraph: meat (+1 heart, 100 bits) is the only food; starving halves XP and blocks evolving and form changes; no energy. Add one line each for the tour (`Digimon: Show Tour`), hover help, petting, and the Guide. Fix the screenshot alt text. Leave the image.
- [ ] **Step 2: CHANGELOG.** Add `## [0.1.8] - <today>` covering: energy removed, meat only, hover help, first-run tour, status bar icon, field guide (with the note that forms on released buddies before this version are not recorded).
- [ ] **Step 3: Version.** `npm version 0.1.8 --no-git-tag-version`.
- [ ] **Step 4: Run** `npm run test:unit && npm run compile && npm test`. Expected: all pass. `grep -rni "energy\|vitamin\|sirloin\|exhaust" README.md docs src media` shows only CHANGELOG history, old specs/plans, and the version 2 refund.
- [ ] **Step 5: Commit** `Release 0.1.8: one care stat, hover help, tour, status bar icon, field guide`. No publish, no push.
