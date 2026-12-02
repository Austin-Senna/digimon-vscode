# Change Log

## [0.1.9] - 2026-12-02

- Energy is back, along with vitamins and sirloin. An exhausted Digimon earns half XP again, and energy returns while it sleeps.
- Digimon saved by 0.1.8, which had no energy, start fully rested.
- The tour and the hover help now cover energy and all three foods.

## [0.1.8] - 2026-12-02

- Simpler care: energy is gone. Fullness is the only thing to look after, and a starving Digimon still earns half XP.
- Meat is the only food: 100 bits for one heart. Vitamins and sirloin are removed.
- Hover help: every meter and control in the view says what it does.
- First-run tour: once your egg hatches, five short steps point out the screen, hearts, items, party, and guide. **Digimon: Show Tour** replays it.
- Field guide: **Guide**, under the party, shows every form you have raised and outlines of the ones you have not. It starts from your current party; forms on buddies released before this version are not recorded.
- The status bar entry has a Digivice icon.
- Your Digimon shows a pointer when you can pet it.
- **Start Over** now also clears the field guide.

## [0.1.7] - 2026-10-30

- Much faster growth, especially from your own coding: 1 XP per second of editing, 15 per save, 30 per commit, 9 per terminal command, and 15 per Claude prompt. Claude work earns 5 XP per 30 seconds per session.
- Active minutes: reading, navigating, scrolling, and debugging in the focused window earn 10 XP a minute.
- Bits and eggs come at about the same pace as before, so food and potions keep their value.
- Gentler care: a starving Digimon earns half XP instead of none. Starving and exhausted together earn a quarter.
- XP potions: +1,000 XP each. Buy them for 1,000 bits, or crack a spare egg into two.
- Coding frenzy: each new egg starts 30 minutes of triple XP. Egg progress pauses while it lasts.
- Forms: switch your Digimon to any form it has reached, keeping its level and XP. The path you chose stays locked.
- The Food tray is now Items. Drag food or potions onto your Digimon to use them, and drag buddies to rearrange the party.
- A status bar entry shows your buddy and opens the view. New setting `digimon.openOnStartup` (off by default) opens it in every new window.
- The Feed button is now Shop, and also sells potions.
- Existing saves upgrade automatically.

## [0.1.6] - 2026-09-30

- Faster, finer-grained XP: 1 per 3 seconds of editing, 5 per save (once every 30 seconds), 10 per commit (once a minute), 3 per terminal command (once every 10 seconds), 5 per Claude prompt, and 2 per 30 seconds of Claude work per session.
- To match, levels cost more (25 × (L − 1)² XP), eggs come every 5,000 XP, food costs twice as much (meat and vitamins 100, sirloin 300), and hunger runs 25% faster. Overall your Digimon grows about twice as fast, and keeping it fed matters more.
- Existing saves are converted on load: every buddy keeps its level, egg progress carries over, and bits keep their buying power.

## [0.1.5] - 2026-09-30

- Every Claude Code session now feeds your Digimon, including ones started in another terminal or folder, not just sessions working in the open workspace. Set `digimon.claude.scope` to `workspace` for the old behavior.
- Fix: with the same folder open in two VS Code windows, Claude XP was credited once per window. Each Claude event is now credited once, however many windows are open.
- Commands you run in VS Code's terminal earn 2 XP, at most once every 30 seconds. Needs shell integration, which VS Code turns on by default for bash, zsh, fish, and PowerShell.
- Claude's working minutes are credited as each session's events arrive, so XP for a long tool call (like a test run) lands when it finishes.

## [0.1.4] - 2026-09-30

- Reactions float up from your Digimon as small pixel icons instead of speech bubbles: hearts after eating or when you click it, a meat when it's hungry, a sweat drop when it's worn out.
- Hunger pauses while your Digimon is asleep (5 minutes without activity), so leaving VS Code open overnight no longer starves it.

## [0.1.3] - 2026-09-29

- Rebalanced XP so it rewards steady work instead of mashing keys: 3 XP per 30 seconds of editing, 5 per save that writes changes (at most once a minute), 10 per git commit (at most once every 5 minutes). Claude's rates are unchanged.
- Levels: XP raises your Digimon's level, and it evolves at set levels (Child Lv 10, Adult Lv 25, Ultimate Lv 50). Levels keep going after Ultimate.
- An evolution scene: the screen glows blue, a sphere of light closes around your Digimon, cracks, and reveals its new form.
- Your Digimon talks back: a happy face or hearts after eating, a hungry bubble when it needs food, a sad one when it's worn out, a shout when Claude finishes or you click it, and a level-up burst.
- New eggs arrive about once a day (every 1,500 XP), and you pick one of two from lines you don't own yet.
- A Connect Claude Code button in the view's title bar until Claude is connected.

## [0.1.2] - 2026-09-29

- Fix: a VS Code window still running an older version could mistake a newer save for a corrupt one and start a fresh egg. Newer saves are now left untouched, and the outdated window asks you to reload.

## [0.1.1] - 2026-09-29

- New hatching-egg icon.
- Fix README images and formatting on the Marketplace listing.

## [0.1.0] - 2026-09-29

First release.

- A Digimon in VS Code's secondary side bar that grows while Claude Code works: 2 XP per working minute per session, 3 per prompt. It reacts to Claude finishing, failing, and erroring, and shows when a session needs you; click to jump to that session's terminal. **Digimon: Connect Claude Code** installs the hooks.
- Your own coding counts too: edits, saves, and git commits earn XP.
- 13 evolution lines through seven stages. Up to Child it evolves on its own; then you choose one of two paths to Ultimate.
- Fullness, energy, and sleep. Buy meat, vitamins, and sirloin with bits, earned 1 per XP.
- A party of up to 6 buddies, with a new egg every 3,000 XP.
