import * as assert from 'assert';
import {
    GAME_VERSION, GameState, ROSTER, activeBuddy, buyPotion, chooseEgg, crackEgg, drinkPotion, chooseGameBranch, createGame, eggOffer, eggProgress, feedGame, isFrenzy, isPartyFull, migrateFromPet, parseGame, setGameForm,
    recordGameActivity, releaseBuddy, reorderBuddies, switchBuddy, tickGame,
} from '../../model/game';
import { FOODS, RULES, createEgg, levelOf, xpForLevel } from '../../model/pet';
import { LINES } from '../../model/species';

const MINUTE = 60_000;
const T0 = 1_700_000_000_000;

function game(overrides: Partial<GameState> = {}): GameState {
    return { ...createGame(T0, () => 0), ...overrides };
}

/**
 * Send prompts repeatedly (prompts have no cooldown) until lifetime effort reaches `effort`, waiting out any frenzy
 * since egg progress pauses during one.
 */
function earn(state: GameState,
    effort: number,
): ReturnType<typeof recordGameActivity> {
    let current = state;
    const events = [];
    let t = T0;
    while (current.effort < effort) {
        t = Math.max(t + 1, current.frenzyUntil);
        const update = recordGameActivity(current, 'prompt', t);
        current = update.state;
        events.push(...update.events);
    }
    return { state: current, events };
}

/** A game with a hatched first buddy and a chosen second egg. */
function withSecondBuddy(): GameState {
    const offered = earn(game(), ROSTER.effortPerEgg).state;
    return chooseEgg(offered, offered.eggOffers[0][0], T0).state;
}

/** A game whose active buddy has hatched and has full meters, so XP is not reduced. */
function hatchedGame(overrides: Partial<GameState> = {}): GameState {
    const base = game(overrides);
    return { ...base, buddies: [{ ...activeBuddy(base), stage: 'babyII', form: 'babyII', xp: 0, lastActivityAt: T0 }] };
}

suite('game', () => {
    test('starts with one egg and starting bits', () => {
        const state = game();
        assert.strictEqual(state.buddies.length, 1);
        assert.strictEqual(activeBuddy(state).stage, 'digitama');
        assert.strictEqual(state.bits, ROSTER.startingBits);
    });

    test('migrates a v1 pet as the first buddy', () => {
        const pet = { ...createEgg(T0, () => 0), xp: 15 * 9 ** 2 };
        const migrated = migrateFromPet(pet, T0 + MINUTE);
        assert.strictEqual(levelOf(activeBuddy(migrated).xp), 10, 'rescaled to the version 6 level curve');
        assert.strictEqual(activeBuddy(migrated).lastTickAt, T0 + MINUTE);
    });

    test('effort earns bits one for one', () => {
        const { state } = earn(game(), 100);
        assert.strictEqual(state.bits, ROSTER.startingBits + state.effort * ROSTER.bitsPerEffort);
    });

    test('a starving pet still earns bits, so it can never get stuck', () => {
        const broke = game({ bits: 0 });
        const starving = { ...broke, buddies: [{ ...activeBuddy(broke), stage: 'child' as const, fullness: 0 }] };
        const { state } = earn(starving, ROSTER.foodPrices.meat);
        const prompts = ROSTER.foodPrices.meat / RULES.effortPerActivity.prompt;
        assert.strictEqual(activeBuddy(state).xp, prompts * RULES.xpPerActivity.prompt * RULES.starvingXpMultiplier, 'half XP while starving');
        const fed = feedGame(state, 'meat').state;
        assert.strictEqual(activeBuddy(fed).fullness, FOODS.meat.fullness);
    });

    test('buying food spends its price and never touches XP', () => {
        const base = game();
        const hungry = { ...base, buddies: [{ ...activeBuddy(base), stage: 'child' as const, fullness: 10, energy: 10, xp: 500 }] };
        const fed = feedGame(hungry, 'sirloin').state;
        assert.strictEqual(fed.bits, ROSTER.startingBits - ROSTER.foodPrices.sirloin);
        assert.strictEqual(activeBuddy(fed).xp, 500);
    });

    test('food you cannot afford is not bought', () => {
        const poor = game({ bits: ROSTER.foodPrices.meat - 1 });
        const hungry = { ...poor, buddies: [{ ...activeBuddy(poor), stage: 'child' as const, fullness: 10 }] };
        assert.deepStrictEqual(feedGame(hungry, 'meat'), { state: hungry, events: [{ kind: 'cannotAfford', food: 'meat' }] });
    });

    test('a refused food is not charged', () => {
        const full = game({ buddies: [{ ...activeBuddy(game()), stage: 'child' }] });
        assert.strictEqual(feedGame(full, 'meat').state.bits, ROSTER.startingBits);
    });

    test('version 2 saves refund their food as bits', () => {
        const v3 = game();
        const { bits: _bits, eggsGranted: _eggs, eggOffers: _offers, ...rest } = v3;
        const v2 = { ...rest, version: 2, pendingEggs: 0, food: { meat: 2, vitamin: 1, sirloin: 1 }, granted: { meat: 4, vitamin: 1, sirloin: 0, egg: 1 } };
        const migrated = parseGame(JSON.parse(JSON.stringify(v2)))!;
        assert.strictEqual(migrated.version, GAME_VERSION);
        assert.strictEqual(migrated.bits, (2 * 50 + 1 * 50 + 1 * 150) * 2, 'valued at the old prices, then rescaled');
        assert.strictEqual(migrated.eggsGranted, 1);
        assert.ok(!('food' in migrated) && !('granted' in migrated));
    });

    test('each egg milestone offers two lines the player does not own', () => {
        const { state, events } = earn(game(), ROSTER.effortPerEgg);
        assert.strictEqual(state.buddies.length, 1, 'nothing joins until the player picks');
        assert.strictEqual(events.filter(event => event.kind === 'eggOffered').length, 1);
        const [offer] = state.eggOffers;
        assert.strictEqual(offer.length, 2);
        assert.notStrictEqual(offer[0], offer[1]);
        assert.ok(!offer.includes(state.buddies[0].lineId));
    });

    test('choosing an egg adds that line and consumes the offer', () => {
        const offered = earn(game(), ROSTER.effortPerEgg).state;
        const pick = offered.eggOffers[0][1];
        const update = chooseEgg(offered, pick, T0);
        assert.strictEqual(update.state.buddies.length, 2);
        assert.strictEqual(update.state.buddies[1].lineId, pick);
        assert.strictEqual(update.state.buddies[1].stage, 'digitama');
        assert.strictEqual(update.state.activeId, offered.activeId);
        assert.deepStrictEqual(update.state.eggOffers, []);
        assert.deepStrictEqual(update.events, [{ kind: 'eggChosen', lineId: pick }]);
    });

    test('a line outside the offer cannot be chosen', () => {
        const offered = earn(game(), ROSTER.effortPerEgg).state;
        const outside = LINES.map(line => line.id).find(id => !offered.eggOffers[0].includes(id))!;
        assert.strictEqual(chooseEgg(offered, outside, T0).state, offered);
    });

    test('a full party keeps offers waiting until a buddy is released', () => {
        let state = game();
        for (let i = 1; i < ROSTER.maxBuddies; i++) {
            state = earn(state, ROSTER.effortPerEgg * i).state;
            state = chooseEgg(state, state.eggOffers[0][0], T0).state;
        }
        assert.strictEqual(isPartyFull(state), true);
        state = earn(state, ROSTER.effortPerEgg * ROSTER.maxBuddies).state;
        const pick = state.eggOffers[0][0];
        assert.strictEqual(chooseEgg(state, pick, T0).state, state);

        const released = releaseBuddy(state, state.buddies[1].id).state;
        const chosen = chooseEgg(released, pick, T0).state;
        assert.strictEqual(chosen.buddies.length, ROSTER.maxBuddies);
        assert.deepStrictEqual(chosen.eggOffers, []);
    });

    test('offers fall back to any line once every line is owned', () => {
        const offer = eggOffer(LINES.map(line => line.id), () => 0.5);
        assert.strictEqual(new Set(offer).size, 2);
    });

    test('version 3 saves turn waiting eggs into offers', () => {
        const { eggOffers: _offers, ...rest } = game();
        const v3 = { ...rest, version: 3, pendingEggs: 2 };
        const migrated = parseGame(JSON.parse(JSON.stringify(v3)))!;
        assert.strictEqual(migrated.version, GAME_VERSION);
        assert.strictEqual(migrated.eggOffers.length, 2);
        assert.ok(!('pendingEggs' in migrated));
    });

    test('the active buddy cannot be released', () => {
        const state = game();
        assert.strictEqual(releaseBuddy(state, state.activeId).state, state);
    });

    test('idle buddies are frozen; switching resumes from now', () => {
        const state = withSecondBuddy();
        const first = state.buddies[0];
        const second = state.buddies[1];
        const switched = switchBuddy(state, second.id, T0 + MINUTE).state;
        assert.strictEqual(switched.activeId, second.id);

        const later = tickGame(switched, T0 + 2 * MINUTE).state;
        const frozen = later.buddies.find(buddy => buddy.id === first.id)!;
        assert.strictEqual(frozen.fullness, switched.buddies.find(buddy => buddy.id === first.id)!.fullness);
        assert.strictEqual(activeBuddy(switched).lastTickAt, T0 + MINUTE);
    });

    test('XP only goes to the active buddy', () => {
        const state = withSecondBuddy();
        const switched = switchBuddy(state, state.buddies[1].id, T0).state;
        const before = switched.buddies[0].xp;
        const after = recordGameActivity(switched, 'commit', T0 + 1).state;
        assert.strictEqual(after.buddies[0].xp, before);
        assert.ok(activeBuddy(after).xp > 0);
    });

    test('saves before version 6 keep their levels, egg progress, and buying power', () => {
        const { claudeSessions: _, ...rest } = game();
        const buddy = { ...activeBuddy(game()), xp: 15 * 9 ** 2 + 7 };
        const v5 = { ...rest, version: 5, buddies: [buddy], bits: 100, effort: 1_500 * 2 + 750, eggsGranted: 2 };
        const migrated = parseGame(JSON.parse(JSON.stringify(v5)))!;
        assert.strictEqual(levelOf(activeBuddy(migrated).xp), 10);
        assert.strictEqual(migrated.bits, 200);
        assert.strictEqual(Math.floor(migrated.effort / ROSTER.effortPerEgg), 2, 'no eggs gained or lost');
        assert.strictEqual(eggProgress(migrated).current, ROSTER.effortPerEgg / 2, 'halfway to the next egg, as before');
        assert.deepStrictEqual(parseGame(JSON.parse(JSON.stringify(migrated))), migrated, 'version 6 saves are not rescaled again');
    });

    test('version 4 saves start with no Claude sessions', () => {
        const { claudeSessions: _, ...rest } = game();
        const migrated = parseGame(JSON.parse(JSON.stringify({ ...rest, version: 4 })))!;
        assert.strictEqual(migrated.version, GAME_VERSION);
        assert.deepStrictEqual(migrated.claudeSessions, {});
    });

    test('malformed Claude session bookkeeping is dropped, not the save', () => {
        const sessions = { good: { lastT: T0, working: true, bankedMs: 0 }, bad: { lastT: 'soon' } };
        const parsed = parseGame({ ...game(), claudeSessions: sessions })!;
        assert.deepStrictEqual(parsed.claudeSessions, { good: sessions.good });
        assert.deepStrictEqual(parseGame({ ...game(), claudeSessions: 'nope' })!.claudeSessions, {});
    });

    test('parseGame round-trips and rejects junk', () => {
        const state = earn(game(), ROSTER.effortPerEgg).state;
        assert.deepStrictEqual(parseGame(JSON.parse(JSON.stringify(state))), state);
        assert.strictEqual(parseGame({ ...state, eggOffers: [['missingno', 'agumon']] }), undefined);
        assert.strictEqual(parseGame({ ...state, activeId: 'nobody' }), undefined);
        assert.strictEqual(parseGame({ ...state, version: 1 }), undefined);
        assert.strictEqual(parseGame({ ...state, bits: 'lots' }), undefined);
        assert.strictEqual(parseGame(createEgg(T0)), undefined);
    });

    test('time decay never exceeds the tick clamp', () => {
        const reopened = T0 + 24 * 60 * MINUTE;
        const child = game({ buddies: [{ ...activeBuddy(game()), stage: 'child', lastActivityAt: reopened }] });
        const later = tickGame(child, reopened).state;
        assert.strictEqual(activeBuddy(later).fullness, RULES.maxFullness - RULES.fullnessDecayPerMinute * RULES.maxTickGapMs / MINUTE);
    });

    test('an egg drop starts a 30 minute triple-XP frenzy', () => {
        const { state, events } = earn(game(), ROSTER.effortPerEgg);
        assert.ok(events.some(event => event.kind === 'frenzyStarted'));
        assert.ok(isFrenzy(state, state.frenzyUntil - 1));
        assert.ok(!isFrenzy(state, state.frenzyUntil));
        assert.ok(state.frenzyUntil - T0 <= ROSTER.frenzyMs + MINUTE, 'lasts 30 minutes from the drop');
    });

    test('frenzy triples pet XP, pauses egg progress, and keeps bits', () => {
        const base = hatchedGame({ frenzyUntil: T0 + ROSTER.frenzyMs });
        const { state } = recordGameActivity(base, 'prompt', T0);
        assert.strictEqual(activeBuddy(state).xp - activeBuddy(base).xp, RULES.xpPerActivity.prompt * 3);
        assert.strictEqual(state.effort, base.effort);
        assert.strictEqual(state.bits, base.bits + RULES.effortPerActivity.prompt);
    });

    test('after a frenzy XP and egg progress return to normal', () => {
        const base = hatchedGame({ frenzyUntil: T0 });
        const { state } = recordGameActivity(base, 'prompt', T0);
        assert.strictEqual(activeBuddy(state).xp, RULES.xpPerActivity.prompt);
        assert.strictEqual(state.effort, RULES.effortPerActivity.prompt);
    });

    test('eggs granted together stack their frenzies', () => {
        const { state } = recordGameActivity(game({ effort: 2 * ROSTER.effortPerEgg - 5, eggsGranted: 0 }), 'prompt', T0);
        assert.strictEqual(state.eggOffers.length, 2);
        assert.strictEqual(state.frenzyUntil, T0 + 2 * ROSTER.frenzyMs);
    });

    test('an edit earns one whole bit', () => {
        const { state } = recordGameActivity(game({ bits: 0 }), 'edit', T0 + 1_000);
        assert.strictEqual(state.bits, 1);
        assert.strictEqual(state.effort, 1);
    });

    test('version 6 saves load with no potions and no frenzy, unrescaled', () => {
        const { potions: _potions, frenzyUntil: _frenzy, ...rest } = withSecondBuddy();
        const migrated = parseGame(JSON.parse(JSON.stringify({ ...rest, version: 6 })))!;
        assert.strictEqual(migrated.version, GAME_VERSION);
        assert.strictEqual(migrated.potions, 0);
        assert.strictEqual(migrated.frenzyUntil, 0);
        assert.deepStrictEqual(migrated.buddies.map(buddy => buddy.xp), rest.buddies.map(buddy => buddy.xp));
        assert.strictEqual(migrated.effort, rest.effort);
        assert.strictEqual(migrated.bits, rest.bits);
    });

    test('version 6 buddies load showing their stage', () => {
        const base = game();
        const adult = { ...activeBuddy(base), stage: 'adult', branch: 'good', form: undefined };
        const { potions: _potions, frenzyUntil: _frenzy, ...rest } = { ...base, buddies: [adult] };
        const migrated = parseGame(JSON.parse(JSON.stringify({ ...rest, version: 6 })))!;
        assert.strictEqual(activeBuddy(migrated).form, 'adult');
    });

    test('version 7 rejects a bad potion count and reads a bad frenzy as none', () => {
        const state = game();
        assert.strictEqual(parseGame({ ...state, potions: -1 }), undefined);
        assert.strictEqual(parseGame({ ...state, potions: 1.5 }), undefined);
        assert.strictEqual(parseGame({ ...state, potions: 'many' }), undefined);
        assert.strictEqual(parseGame({ ...state, frenzyUntil: 'soon' })!.frenzyUntil, 0);
    });

    test('a version 8 save, which had no energy, loads fully rested', () => {
        const base = game();
        const withoutEnergy = (buddy: object) => {
            const { energy: _energy, ...rest } = buddy as { energy?: number };
            return rest;
        };
        const v8 = { ...base, version: 8, seen: ['Agu_Digitama', 'Zurumon', 'Koromon', 'Agumon'], buddies: [withoutEnergy({ ...activeBuddy(base), stage: 'child', form: 'child', xp: xpForLevel(12) })] };
        const loaded = parseGame(JSON.parse(JSON.stringify(v8)))!;
        assert.strictEqual(loaded.version, 9);
        assert.strictEqual(activeBuddy(loaded).energy, RULES.maxEnergy);
        assert.strictEqual(levelOf(activeBuddy(loaded).xp), 12);
        assert.deepStrictEqual(loaded.seen, ['Agu_Digitama', 'Zurumon', 'Koromon', 'Agumon'], 'the guide carries over');
    });

    test('a version 7 save keeps the energy it had', () => {
        const base = game();
        const { seen: _seen, ...rest } = base;
        const v7 = { ...rest, version: 7, buddies: [{ ...activeBuddy(base), energy: 12 }] };
        assert.strictEqual(activeBuddy(parseGame(v7)!).energy, 12);
    });

    test('a save from a newer version is refused', () => {
        assert.strictEqual(parseGame({ ...game(), version: GAME_VERSION + 1 }), undefined);
    });

    test('buying a potion costs 1,000 bits and stocks it', () => {
        const { state, events } = buyPotion(game({ bits: 1_000 }));
        assert.strictEqual(state.bits, 0);
        assert.strictEqual(state.potions, 1);
        assert.deepStrictEqual(events, [{ kind: 'potionBought' }]);
    });

    test('a potion cannot be bought without enough bits', () => {
        const before = game({ bits: 999 });
        const { state, events } = buyPotion(before);
        assert.strictEqual(state, before);
        assert.deepStrictEqual(events, [{ kind: 'cannotAffordPotion' }]);
    });

    test('a potion gives the active buddy a flat 1,000 XP, even exhausted, at no energy cost', () => {
        const base = hatchedGame({ potions: 1 });
        const tired = { ...base, buddies: [{ ...activeBuddy(base), energy: 0 }] };
        const { state, events } = drinkPotion(tired);
        assert.strictEqual(state.potions, 0);
        assert.strictEqual(activeBuddy(state).xp, 1_000);
        assert.strictEqual(activeBuddy(state).energy, 0);
        assert.strictEqual(events[0].kind, 'drankPotion');
    });

    test('drinking with no potions does nothing', () => {
        const before = hatchedGame();
        const { state, events } = drinkPotion(before);
        assert.strictEqual(state, before);
        assert.deepStrictEqual(events, [{ kind: 'noPotions' }]);
    });

    test('cracking the oldest egg gives two potions, even with a full party', () => {
        const full = game({ eggOffers: [['agumon', 'gabumon'], ['piyomon', 'palmon']] });
        const party = { ...full, buddies: Array.from({ length: ROSTER.maxBuddies }, (_, i) => ({ ...activeBuddy(full), id: i === 0 ? full.activeId : `x${i}` })) };
        const { state, events } = crackEgg(party, ['agumon', 'gabumon']);
        assert.deepStrictEqual(state.eggOffers, [['piyomon', 'palmon']]);
        assert.strictEqual(state.potions, 2);
        assert.deepStrictEqual(events, [{ kind: 'eggCracked' }]);
    });

    test('cracking with no egg waiting is a no-op', () => {
        const before = game();
        const { state, events } = crackEgg(before, ['agumon', 'gabumon']);
        assert.strictEqual(state, before);
        assert.deepStrictEqual(events, []);
    });

    test('a potion hatches an egg one stage at a time', () => {
        const { state, events } = drinkPotion(game({ potions: 1 }));
        assert.strictEqual(activeBuddy(state).stage, 'babyI');
        assert.ok(events.some(event => event.kind === 'evolved'));
        assert.strictEqual(activeBuddy(tickGame(state, T0 + 1).state).stage, 'babyII');
    });

    test('a potion on a waiting Child or a starving pet adds XP without evolving', () => {
        const waiting = game({ potions: 1, buddies: [{ ...activeBuddy(game()), stage: 'child', xp: 25 * 24 ** 2 }] });
        const ready = drinkPotion(waiting).state;
        assert.strictEqual(activeBuddy(ready).stage, 'child');
        assert.strictEqual(activeBuddy(ready).xp, 25 * 24 ** 2 + 1_000);
        const starving = game({ potions: 1, buddies: [{ ...activeBuddy(game()), stage: 'babyI', xp: 0, fullness: 0 }] });
        assert.strictEqual(activeBuddy(drinkPotion(starving).state).stage, 'babyI');
    });

    test('changing form applies to the active buddy only', () => {
        const two = withSecondBuddy();
        const grown = { ...two, buddies: two.buddies.map(buddy => buddy.id === two.activeId ? { ...buddy, stage: 'child' as const, form: 'child' as const } : buddy) };
        const { state, events } = setGameForm(grown, 'babyI');
        assert.strictEqual(activeBuddy(state).form, 'babyI');
        assert.deepStrictEqual(state.buddies.filter(buddy => buddy.id !== two.activeId), grown.buddies.filter(buddy => buddy.id !== two.activeId));
        assert.strictEqual(events[0].kind, 'formChanged');
        assert.strictEqual(setGameForm(grown, 'adult').state, grown);
    });

    test('reorders the party without changing the active buddy', () => {
        const two = withSecondBuddy();
        const ids = two.buddies.map(buddy => buddy.id).reverse();
        const { state } = reorderBuddies(two, ids);
        assert.deepStrictEqual(state.buddies.map(buddy => buddy.id), ids);
        assert.strictEqual(state.activeId, two.activeId);
    });

    test('ignores a stale, partial, or duplicated order', () => {
        const two = withSecondBuddy();
        for (const ids of [['b1'], ['b1', 'b1'], ['b1', 'b9'], ['b1', 'b2', 'b3']]) {
            assert.strictEqual(reorderBuddies(two, ids).state, two, ids.join());
        }
    });

    test('cracking an egg the player did not confirm is a no-op', () => {
        // Another window chose the confirmed egg while this window's modal was open; the next one must survive.
        const later = game({ eggOffers: [['piyomon', 'palmon']] });
        const { state, events } = crackEgg(later, ['agumon', 'gabumon']);
        assert.strictEqual(state, later);
        assert.deepStrictEqual(events, []);
        assert.strictEqual(crackEgg(later, ['piyomon', 'palmon']).state.potions, ROSTER.potionsPerEgg);
    });

    /** An Agumon raised with potions until it has chosen `branch` and reached Adult. */
    function raisedToAdult(branch: 'good' | 'bad'): GameState {
        let current = game({ potions: 20 });
        while (activeBuddy(current).stage !== 'adult') {
            const drunk = drinkPotion(current).state;
            current = chooseGameBranch(drunk, branch).state;
        }
        return current;
    }

    test('a new game has seen its egg', () => {
        assert.deepStrictEqual(game().seen, ['Agu_Digitama']);
    });

    test('hatching, evolving and choosing a path add to the guide in order', () => {
        assert.deepStrictEqual(raisedToAdult('good').seen, ['Agu_Digitama', 'Zurumon', 'Koromon', 'Agumon', 'Greymon']);
    });

    test('choosing an egg adds it to the guide', () => {
        const offered = game({ eggOffers: [['gabumon', 'piyomon']] });
        assert.deepStrictEqual(chooseEgg(offered, 'gabumon', T0).state.seen, ['Agu_Digitama', 'Gabu_Digitama']);
    });

    test('changing form adds nothing to the guide', () => {
        const adult = raisedToAdult('good');
        assert.strictEqual(setGameForm(adult, 'babyII').state.seen, adult.seen);
    });

    test('releasing a buddy keeps what it showed', () => {
        const two = chooseEgg(game({ eggOffers: [['gabumon', 'piyomon']] }), 'gabumon', T0).state;
        assert.deepStrictEqual(releaseBuddy(two, two.buddies[1].id).state.seen, ['Agu_Digitama', 'Gabu_Digitama']);
    });

    test('a species shared by two lines is recorded once', () => {
        // Plotmon and Lopmon share their dark path from Adult on.
        const base = game();
        const dark = (lineId: string, id: string) => ({ ...activeBuddy(base), id, lineId, stage: 'adult' as const, form: 'adult' as const, branch: 'bad' as const });
        const { seen: _seen, ...rest } = base;
        const loaded = parseGame({ ...rest, version: 7, buddies: [dark('plotmon', 'b1'), dark('lopmon', 'b2')] })!;
        assert.strictEqual(loaded.seen.filter(name => name === 'BlackTailmon').length, 1);
        assert.strictEqual(new Set(loaded.seen).size, loaded.seen.length);
    });

    test('saves before the guide are backfilled from the party', () => {
        const base = game();
        const { seen: _seen, ...rest } = base;
        const v7 = { ...rest, version: 7, buddies: [{ ...activeBuddy(base), stage: 'perfect', form: 'child', branch: 'bad' }] };
        assert.deepStrictEqual(parseGame(v7)!.seen, ['Agu_Digitama', 'Zurumon', 'Koromon', 'Agumon', 'Tyrannomon', 'SkullGreymon']);
    });

    test('a malformed guide is rebuilt, not fatal', () => {
        for (const seen of [undefined, 'x', { a: 1 }, [1, 'Nope', 'Greymon', 'Greymon']]) {
            const loaded = parseGame({ ...game(), seen })!;
            assert.ok(loaded, JSON.stringify(seen));
            assert.ok(loaded.seen.includes('Agu_Digitama'));
            assert.strictEqual(new Set(loaded.seen).size, loaded.seen.length);
            assert.ok(!loaded.seen.some(name => typeof name !== 'string' || name === 'Nope'));
        }
        assert.deepStrictEqual(parseGame({ ...game(), seen: ['Greymon', 'Greymon'] })!.seen, ['Greymon', 'Agu_Digitama']);
    });
});
