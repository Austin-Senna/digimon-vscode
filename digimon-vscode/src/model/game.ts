import {
    ActivityKind, FoodKind, PetEvent, PetState, activityEffort, chooseBranch, createEgg, feed, gainXp, parseState, reachedSpecies, recordActivity, setForm, tick,
} from './pet';
import { Branch, LINES, Stage, allSpecies } from './species';

export const GAME_VERSION = 9;

const MINUTE = 60_000;

export const ROSTER = {
    maxBuddies: 6,
    /** How many different lines each earned egg lets the player choose between. */
    eggChoices: 2,
    /** Lifetime effort per new egg (about one active day); repeats forever. */
    effortPerEgg: 5_000,
    /** Bits earned per point of effort. */
    bitsPerEffort: 1,
    startingBits: 300,
    /** Sirloin refills both meters, so it costs as much as three single-stat foods. */
    foodPrices: { meat: 100, vitamin: 100, sirloin: 300 } as Record<FoodKind, number>,
    /** Each egg earned starts a coding frenzy: pet XP is multiplied and egg progress pauses until it ends. */
    frenzyMs: 30 * MINUTE,
    frenzyXpMultiplier: 3,
    potionPrice: 1_000,
    potionXp: 1_000,
    /** Potions from cracking one spare egg. */
    potionsPerEgg: 2,
};

/**
 * Version 6 roughly tripled XP income and scaled levels, eggs, and prices up to match. Saves before it are rescaled on
 * load so every buddy keeps its level, egg progress is kept, and bits keep their buying power. Version 7 added
 * potions and the frenzy without touching the curve, so version 6 saves load unscaled. Version 8 (release 0.1.8)
 * dropped energy and added the field guide; version 9 brought energy back, so version 8 buddies load fully rested.
 */
const V6_RESCALE = { xp: 25 / 15, effort: 5_000 / 1_500, bits: 2 };

/** Food prices before version 6, which version 2 refunds are valued at. */
const V2_FOOD_PRICES: Record<FoodKind, number> = { meat: 50, vitamin: 50, sirloin: 150 };

export interface Buddy extends PetState {
    readonly id: string;
}

/** Line ids to choose between for one earned egg. */
export type EggOffer = readonly string[];

/**
 * How much of one Claude session has been credited. It lives in the shared save so that every window reading the
 * event log credits each event once between them.
 */
export interface ClaudeSessionCredit {
    /** Time of the last event credited; events at or before it are already paid for. */
    readonly lastT: number;
    /** Whether the session was working after that event, so the gap to the next one counts as work. */
    readonly working: boolean;
    /** Work time toward the next whole minute. */
    readonly bankedMs: number;
}

/** Everything the player owns. Only the active buddy lives in real time; the rest are frozen. */
export interface GameState {
    readonly version: typeof GAME_VERSION;
    readonly activeId: string;
    readonly buddies: readonly Buddy[];
    /** Money for food. Earned from effort, spent when buying food; evolution XP is never spent. */
    readonly bits: number;
    /** Earned eggs waiting for the player to pick one of two lines, oldest first. */
    readonly eggOffers: readonly EggOffer[];
    /** Lifetime base XP from all activity, whether or not the pet could use it. */
    readonly effort: number;
    /** Eggs granted so far from effort milestones. */
    readonly eggsGranted: number;
    readonly nextBuddyId: number;
    /** Crediting progress per recent Claude session, keyed by session id. */
    readonly claudeSessions: Readonly<Record<string, ClaudeSessionCredit>>;
    /** XP potions in stock. */
    readonly potions: number;
    /** When the current coding frenzy ends (epoch ms); 0 or past means none. */
    readonly frenzyUntil: number;
    /** Field guide: every species a buddy has ever been, oldest first. Outlives the buddy that showed it. */
    readonly seen: readonly string[];
}

export type GameEvent =
    | PetEvent
    | { kind: 'eggOffered' }
    | { kind: 'frenzyStarted'; until: number }
    | { kind: 'eggChosen'; lineId: string }
    | { kind: 'cannotAfford'; food: FoodKind }
    | { kind: 'potionBought' }
    | { kind: 'cannotAffordPotion' }
    | { kind: 'drankPotion' }
    | { kind: 'noPotions' }
    | { kind: 'eggCracked' }
    | { kind: 'switched'; id: string };

export interface GameUpdate {
    readonly state: GameState;
    readonly events: GameEvent[];
}

export function createGame(now: number,
    random: () => number = Math.random,
): GameState {
    return withFirstBuddy(createEgg(now, random), now);
}

/** Wrap a pre-roster (v1) pet as the first buddy of a new game. */
export function migrateFromPet(pet: PetState,
    now: number,
): GameState {
    return withFirstBuddy({ ...pet, xp: Math.floor(pet.xp * V6_RESCALE.xp), lastTickAt: now }, now);
}

export function activeBuddy(game: GameState): Buddy {
    const buddy = game.buddies.find(candidate => candidate.id === game.activeId);
    if (!buddy) {
        throw new Error(`Active buddy ${game.activeId} is missing`);
    }
    return buddy;
}

export function isFrenzy(game: GameState,
    now: number,
): boolean {
    return now < game.frenzyUntil;
}

/** How far lifetime effort is toward the next egg. */
export function eggProgress(game: GameState): { current: number; target: number } {
    return { current: game.effort % ROSTER.effortPerEgg, target: ROSTER.effortPerEgg };
}

export function tickGame(game: GameState,
    now: number,
): GameUpdate {
    const update = tick(activeBuddy(game), now);
    return { state: replaceActive(game, update.state), events: update.events };
}

export function recordGameActivity(game: GameState,
    kind: ActivityKind,
    now: number,
): GameUpdate {
    const active = activeBuddy(game);
    const frenzy = isFrenzy(game, now);
    const effort = activityEffort(active, kind, now);
    const update = recordActivity(active, kind, now, frenzy ? ROSTER.frenzyXpMultiplier : 1);
    if (update.state === active && effort === 0) {
        return { state: game, events: update.events };
    }
    // Bits always come in; egg progress pauses during a frenzy so one frenzy cannot bring on the next.
    const next = replaceActive({
        ...game,
        effort: frenzy ? game.effort : game.effort + effort,
        bits: game.bits + effort * ROSTER.bitsPerEffort,
    }, update.state);
    const rewards = grantEggs(next, now);
    return { state: rewards.state, events: [...update.events, ...rewards.events] };
}

/** Buy one food and feed it to the active buddy. Nothing is charged if the buddy refuses it. */
export function feedGame(game: GameState,
    food: FoodKind,
): GameUpdate {
    const price = ROSTER.foodPrices[food];
    if (game.bits < price) {
        return { state: game, events: [{ kind: 'cannotAfford', food }] };
    }
    const update = feed(activeBuddy(game), food);
    if (update.state === activeBuddy(game)) {
        return { state: game, events: update.events };
    }
    return { state: replaceActive({ ...game, bits: game.bits - price }, update.state), events: update.events };
}

/** Buy one XP potion into stock. */
export function buyPotion(game: GameState): GameUpdate {
    if (game.bits < ROSTER.potionPrice) {
        return { state: game, events: [{ kind: 'cannotAffordPotion' }] };
    }
    return { state: { ...game, bits: game.bits - ROSTER.potionPrice, potions: game.potions + 1 }, events: [{ kind: 'potionBought' }] };
}

/** Give the active buddy one potion's XP, which ignores care penalties and the frenzy. */
export function drinkPotion(game: GameState): GameUpdate {
    if (game.potions <= 0) {
        return { state: game, events: [{ kind: 'noPotions' }] };
    }
    const update = gainXp(activeBuddy(game), ROSTER.potionXp);
    return {
        state: replaceActive({ ...game, potions: game.potions - 1 }, update.state),
        events: [{ kind: 'drankPotion' }, ...update.events],
    };
}

/**
 * Turn the oldest waiting egg offer into potions instead of a buddy. Works with a full party. `confirmed` is the offer
 * the player agreed to crack; if another window has taken it meanwhile, nothing happens rather than cracking the next.
 */
export function crackEgg(game: GameState,
    confirmed: EggOffer,
): GameUpdate {
    const [offer, ...rest] = game.eggOffers;
    if (!offer || offer.length !== confirmed.length || !offer.every((lineId, i) => lineId === confirmed[i])) {
        return { state: game, events: [] };
    }
    return { state: { ...game, eggOffers: rest, potions: game.potions + ROSTER.potionsPerEgg }, events: [{ kind: 'eggCracked' }] };
}

export function chooseGameBranch(game: GameState,
    branch: Branch,
): GameUpdate {
    const update = chooseBranch(activeBuddy(game), branch);
    return { state: update.state === activeBuddy(game) ? game : replaceActive(game, update.state), events: update.events };
}

/** Show another unlocked form of the active buddy. */
export function setGameForm(game: GameState,
    form: Stage,
): GameUpdate {
    const update = setForm(activeBuddy(game), form);
    return { state: update.state === activeBuddy(game) ? game : replaceActive(game, update.state), events: update.events };
}

/** Make another buddy active. The outgoing one freezes as-is; the incoming one resumes from now. */
export function switchBuddy(game: GameState,
    id: string,
    now: number,
): GameUpdate {
    const target = game.buddies.find(buddy => buddy.id === id);
    if (!target || id === game.activeId) {
        return { state: game, events: [] };
    }
    const settled = tickGame(game, now);
    const resumed: Buddy = { ...target, lastTickAt: now, lastActivityAt: now };
    return {
        state: {
            ...settled.state,
            activeId: id,
            buddies: settled.state.buddies.map(buddy => buddy.id === id ? resumed : buddy),
        },
        events: [...settled.events, { kind: 'switched', id }],
    };
}

/** Permanently remove a buddy other than the active one, freeing a slot for a waiting egg. */
export function releaseBuddy(game: GameState,
    id: string,
): GameUpdate {
    if (id === game.activeId || !game.buddies.some(buddy => buddy.id === id)) {
        return { state: game, events: [] };
    }
    return { state: { ...game, buddies: game.buddies.filter(buddy => buddy.id !== id) }, events: [] };
}

/** Put the party in the order of `ids`, which must name every buddy exactly once; anything else (a stale order from another window) is ignored. */
export function reorderBuddies(game: GameState,
    ids: readonly string[],
): GameUpdate {
    const byId = new Map(game.buddies.map(buddy => [buddy.id, buddy]));
    if (ids.length !== byId.size || new Set(ids).size !== ids.length || !ids.every(id => byId.has(id))) {
        return { state: game, events: [] };
    }
    return { state: { ...game, buddies: ids.map(id => byId.get(id)!) }, events: [] };
}

export function isPartyFull(game: GameState): boolean {
    return game.buddies.length >= ROSTER.maxBuddies;
}

/** Take the egg of `lineId` from the oldest offer. Needs a free slot; the egg joins the party but does not become active. */
export function chooseEgg(game: GameState,
    lineId: string,
    now: number,
): GameUpdate {
    const [offer, ...rest] = game.eggOffers;
    if (!offer || !offer.includes(lineId) || isPartyFull(game)) {
        return { state: game, events: [] };
    }
    const egg: Buddy = { ...createEgg(now, () => 0, [lineId]), id: `b${game.nextBuddyId}` };
    return {
        state: withSeen({ ...game, eggOffers: rest, buddies: [...game.buddies, egg], nextBuddyId: game.nextBuddyId + 1 }),
        events: [{ kind: 'eggChosen', lineId }],
    };
}

/** Two different lines for an egg offer, preferring lines the player does not own yet. */
export function eggOffer(ownedLineIds: readonly string[],
    random: () => number = Math.random,
): EggOffer {
    const owned = new Set(ownedLineIds);
    const fresh = LINES.map(line => line.id).filter(id => !owned.has(id));
    // Draw without replacement so the result is always distinct, whatever the random source returns.
    const pool = [...(fresh.length >= ROSTER.eggChoices ? fresh : LINES.map(line => line.id))];
    const picks: string[] = [];
    while (picks.length < ROSTER.eggChoices && pool.length > 0) {
        picks.push(pool.splice(Math.floor(random() * pool.length), 1)[0]);
    }
    return picks;
}

/**
 * Accept a well-formed game whose active buddy exists, keeping only known fields.
 * Version 2 saves held food items from milestones; they are refunded as bits at today's prices.
 * Saves before version 8 have no field guide; it starts from what the current party has been.
 */
export function parseGame(raw: unknown): GameState | undefined {
    if (typeof raw !== 'object' || raw === null) {
        return undefined;
    }
    const candidate = raw as Record<string, unknown>;
    if (typeof candidate.version !== 'number' || candidate.version < 2 || candidate.version > GAME_VERSION
        || !Array.isArray(candidate.buddies) || typeof candidate.activeId !== 'string') {
        return undefined;
    }
    const buddies = candidate.buddies.map((buddy: unknown) => {
        const pet = parseState(buddy);
        const id = (buddy as { id?: unknown } | null)?.id;
        return pet && typeof id === 'string' ? { ...pet, id } : undefined;
    });
    const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
    if (!buddies.every(buddy => buddy !== undefined) || !buddies.some(buddy => buddy!.id === candidate.activeId)
        || !finite(candidate.effort) || !finite(candidate.nextBuddyId)) {
        return undefined;
    }
    const eggOffers = candidate.version >= 4 ? parseOffers(candidate.eggOffers) : pendingEggsAsOffers(candidate, buddies as Buddy[]);
    if (!eggOffers) {
        return undefined;
    }
    const money = candidate.version === 2 ? refundV2(candidate) : { bits: candidate.bits, eggsGranted: candidate.eggsGranted };
    if (!money || !finite(money.bits) || !finite(money.eggsGranted)) {
        return undefined;
    }
    const potions = candidate.version >= 7 ? candidate.potions : 0;
    if (typeof potions !== 'number' || !Number.isInteger(potions) || potions < 0) {
        return undefined;
    }
    // Flooring keeps levels and eggs earned: both thresholds land on whole numbers after rescaling.
    const rescale = candidate.version < 6;
    return withSeen({
        version: GAME_VERSION,
        activeId: candidate.activeId,
        buddies: rescale ? (buddies as Buddy[]).map(buddy => ({ ...buddy, xp: Math.floor(buddy.xp * V6_RESCALE.xp) })) : buddies as Buddy[],
        bits: rescale ? money.bits * V6_RESCALE.bits : money.bits,
        eggOffers,
        effort: rescale ? Math.floor(candidate.effort * V6_RESCALE.effort) : candidate.effort,
        eggsGranted: money.eggsGranted,
        nextBuddyId: candidate.nextBuddyId,
        claudeSessions: candidate.version >= 5 ? parseClaudeSessions(candidate.claudeSessions) : {},
        potions,
        // Bookkeeping like the session map: a malformed value only ends a frenzy early.
        frenzyUntil: finite(candidate.frenzyUntil) ? candidate.frenzyUntil : 0,
        seen: parseSeen(candidate.seen),
    });
}

/** A record, not progress the game depends on: unknown entries are dropped, and the party fills in the rest. */
function parseSeen(raw: unknown): string[] {
    if (!Array.isArray(raw)) {
        return [];
    }
    const known = new Set(allSpecies());
    return [...new Set(raw.filter((name): name is string => typeof name === 'string' && known.has(name)))];
}

/** Add any species the party has been that the guide lacks. Returns the same game when there is nothing new. */
function withSeen(game: GameState): GameState {
    const seen = new Set(game.seen);
    const fresh = [...new Set(game.buddies.flatMap(reachedSpecies))].filter(name => !seen.has(name));
    return fresh.length > 0 ? { ...game, seen: [...game.seen, ...fresh] } : game;
}

/**
 * Bookkeeping, not progress: a malformed map is dropped rather than failing the save. At worst a session's
 * next event is credited twice or a partial minute is lost.
 */
function parseClaudeSessions(raw: unknown): Record<string, ClaudeSessionCredit> {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        return {};
    }
    const sessions: Record<string, ClaudeSessionCredit> = {};
    for (const [id, value] of Object.entries(raw)) {
        const credit = value as Partial<ClaudeSessionCredit> | null;
        if (credit && Number.isFinite(credit.lastT) && typeof credit.working === 'boolean' && Number.isFinite(credit.bankedMs)) {
            sessions[id] = { lastT: credit.lastT!, working: credit.working, bankedMs: credit.bankedMs! };
        }
    }
    return sessions;
}

function parseOffers(raw: unknown): EggOffer[] | undefined {
    const known = new Set(LINES.map(line => line.id));
    const valid = Array.isArray(raw) && raw.every(offer => Array.isArray(offer) && offer.length > 0
        && offer.every(id => typeof id === 'string' && known.has(id)));
    return valid ? raw as EggOffer[] : undefined;
}

/** Saves before version 4 counted eggs waiting for a free slot; each becomes an offer to choose from. */
function pendingEggsAsOffers(save: Record<string, unknown>,
    buddies: readonly Buddy[],
): EggOffer[] | undefined {
    const pending = save.pendingEggs;
    if (typeof pending !== 'number' || !Number.isInteger(pending) || pending < 0) {
        return undefined;
    }
    return Array.from({ length: pending }, () => eggOffer(buddies.map(buddy => buddy.lineId)));
}

function refundV2(save: Record<string, unknown>): { bits: unknown; eggsGranted: unknown } | undefined {
    const food = save.food as Record<string, unknown> | undefined;
    const granted = save.granted as Record<string, unknown> | undefined;
    const kinds = Object.keys(V2_FOOD_PRICES) as FoodKind[];
    if (!food || !granted || !kinds.every(kind => Number.isFinite(food[kind]))) {
        return undefined;
    }
    return {
        bits: kinds.reduce((total, kind) => total + (food[kind] as number) * V2_FOOD_PRICES[kind], 0),
        eggsGranted: granted.egg,
    };
}

function withFirstBuddy(pet: PetState,
    now: number,
): GameState {
    const first: Buddy = { ...pet, id: 'b1' };
    return withSeen({
        version: GAME_VERSION,
        activeId: first.id,
        buddies: [first],
        bits: ROSTER.startingBits,
        eggOffers: [],
        effort: 0,
        eggsGranted: 0,
        nextBuddyId: 2,
        claudeSessions: {},
        potions: 0,
        frenzyUntil: 0,
        seen: [],
    });
}

function replaceActive(game: GameState,
    pet: PetState,
): GameState {
    return withSeen({
        ...game,
        buddies: game.buddies.map(buddy => buddy.id === game.activeId ? { ...pet, id: buddy.id } : buddy),
    });
}

/** Each egg milestone adds an offer of two lines, which the player picks with `chooseEgg`, and a frenzy. */
function grantEggs(game: GameState,
    now: number,
    random: () => number = Math.random,
): GameUpdate {
    const due = Math.floor(game.effort / ROSTER.effortPerEgg) - game.eggsGranted;
    if (due <= 0) {
        return { state: game, events: [] };
    }
    const owned = game.buddies.map(buddy => buddy.lineId);
    const offers = Array.from({ length: due }, () => eggOffer(owned, random));
    const frenzyUntil = Math.max(now, game.frenzyUntil) + due * ROSTER.frenzyMs;
    return {
        state: { ...game, eggOffers: [...game.eggOffers, ...offers], eggsGranted: game.eggsGranted + due, frenzyUntil },
        events: [...offers.map(() => ({ kind: 'eggOffered' as const })), { kind: 'frenzyStarted', until: frenzyUntil }],
    };
}
