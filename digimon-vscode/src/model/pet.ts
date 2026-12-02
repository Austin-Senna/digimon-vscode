import { Branch, LINES, STAGES, Stage, findLine, speciesFor } from './species';

const SECOND = 1000;
const MINUTE = 60 * SECOND;

export const RULES = {
    /**
     * Reaching level L takes 25 * (L - 1)^2 total XP, so each level costs a little more than the last and levels
     * never run out. A median coder (about 1.5 hours a day in the editor) earns roughly 3,300 XP a day:
     * Lv 10 in ~1 day, Lv 25 in ~4-5 days, Lv 50 in ~3-4 weeks.
     */
    xpPerLevelUnit: 25,
    /** Level at which each stage evolves. A Child at its level waits for the player to choose its path. */
    evolveAtLevel: {
        digitama: 2,
        babyI: 4,
        babyII: 10,
        child: 25,
        adult: 35,
        perfect: 50,
    } as Record<Exclude<Stage, 'ultimate'>, number>,
    maxFullness: 100,
    maxEnergy: 100,
    /** Below this fullness the pet reads as hungry. */
    hungryBelow: 25,
    /** A full stomach lasts 80 minutes; one meat buys 20. */
    fullnessDecayPerMinute: 1.25,
    /** Charged on base XP, so energy lasts the same hour of work whatever the multipliers. */
    energyCostPerXp: 0.05 / 3,
    energyRegenPerMinuteAsleep: 2,
    /** No activity for this long and the pet falls asleep. */
    sleepAfterMs: 5 * MINUTE,
    /** Time only advances while VS Code is open; longer gaps between ticks are clamped to this. */
    maxTickGapMs: 5 * MINUTE,
    /**
     * XP per rewarded activity. `claudeWork` is 30 seconds of a Claude session working; `active` is a minute with any
     * editor interaction; `save` only counts when the file had unsaved changes (checked by the caller).
     */
    xpPerActivity: { edit: 1, save: 15, commit: 30, command: 9, prompt: 15, claudeWork: 5, active: 10 } as Record<ActivityKind, number>,
    /**
     * Effort (bits and egg progress) per activity, kept at the rates from before XP was raised so the economy does
     * not inflate. Active minutes earn XP only.
     */
    effortPerActivity: { edit: 1, save: 5, commit: 10, command: 3, prompt: 5, claudeWork: 2, active: 0 } as Record<ActivityKind, number>,
    /** Minimum gap between rewards of the same kind, so mashing keys, saves, or empty commits earns nothing extra. */
    cooldownMs: { edit: SECOND, save: 30 * SECOND, commit: MINUTE, command: 10 * SECOND, active: MINUTE } as Record<CooldownKind, number>,
    /** Care penalties stack: a starving, exhausted pet earns a quarter. */
    starvingXpMultiplier: 0.5,
    exhaustedXpMultiplier: 0.5,
};

export const STATE_VERSION = 1;

export interface PetState {
    readonly version: typeof STATE_VERSION;
    readonly lineId: string;
    /** Highest stage reached; drives evolution. */
    readonly stage: Stage;
    /** Form shown, any unlocked stage up to `stage`. Cosmetic only. */
    readonly form: Stage;
    readonly branch: Branch | null;
    readonly xp: number;
    readonly fullness: number;
    readonly energy: number;
    /** Time VS Code has been open with this pet. */
    readonly ageMs: number;
    readonly bornAt: number;
    readonly lastTickAt: number;
    readonly lastActivityAt: number;
    /** Last time each cooldown-limited activity earned XP. */
    readonly lastEditXpAt: number;
    readonly lastSaveXpAt: number;
    readonly lastCommitXpAt: number;
    readonly lastCommandXpAt: number;
    readonly lastActiveXpAt: number;
}

/**
 * `command` is a command run in a VS Code terminal; `active` is a minute of any editor interaction;
 * `prompt` and `claudeWork` come from Claude Code sessions.
 */
export type ActivityKind = 'edit' | 'save' | 'commit' | 'command' | 'active' | 'prompt' | 'claudeWork';

export type CooldownKind = 'edit' | 'save' | 'commit' | 'command' | 'active';

const COOLDOWN_FIELDS: Record<CooldownKind, 'lastEditXpAt' | 'lastSaveXpAt' | 'lastCommitXpAt' | 'lastCommandXpAt' | 'lastActiveXpAt'> = {
    edit: 'lastEditXpAt',
    save: 'lastSaveXpAt',
    commit: 'lastCommitXpAt',
    command: 'lastCommandXpAt',
    active: 'lastActiveXpAt',
};

/** The state field recording when `kind` last earned XP, or undefined for activities with no cooldown. */
function cooldownField(kind: ActivityKind) {
    return kind in COOLDOWN_FIELDS ? COOLDOWN_FIELDS[kind as CooldownKind] : undefined;
}

function onCooldown(state: PetState,
    kind: ActivityKind,
    now: number,
): boolean {
    const field = cooldownField(kind);
    return field !== undefined && now - state[field] < RULES.cooldownMs[kind as CooldownKind];
}

export type PetEvent =
    | { kind: 'evolved'; from: string; fromStage: Stage; to: string; stage: Stage }
    | { kind: 'formChanged'; from: string; fromStage: Stage; to: string; stage: Stage; up: boolean }
    | { kind: 'ate' }
    | { kind: 'refused' }
    | { kind: 'starving' }
    | { kind: 'readyToChoose' }
    | { kind: 'leveledUp'; level: number }
    | { kind: 'exhausted' }
    | { kind: 'woke' };

export interface Update {
    readonly state: PetState;
    readonly events: PetEvent[];
}

export type FoodKind = 'meat' | 'vitamin' | 'sirloin';

export const FOODS: Record<FoodKind, { readonly name: string; readonly fullness: number; readonly energy: number }> = {
    meat: { name: 'Meat', fullness: 25, energy: 0 },
    vitamin: { name: 'Vitamin', fullness: 0, energy: 40 },
    sirloin: { name: 'Sirloin', fullness: 100, energy: 100 },
};

export type Mood = 'sleeping' | 'starving' | 'exhausted' | 'hungry' | 'happy';

export function createEgg(now: number,
    random: () => number = Math.random,
    lineIds: readonly string[] = LINES.map(line => line.id),
): PetState {
    return {
        version: STATE_VERSION,
        lineId: lineIds[Math.floor(random() * lineIds.length)],
        stage: 'digitama',
        form: 'digitama',
        branch: null,
        xp: 0,
        fullness: RULES.maxFullness,
        energy: RULES.maxEnergy,
        ageMs: 0,
        bornAt: now,
        lastTickAt: now,
        lastActivityAt: now,
        lastEditXpAt: 0,
        lastSaveXpAt: 0,
        lastCommitXpAt: 0,
        lastCommandXpAt: 0,
        lastActiveXpAt: 0,
    };
}

/** The species of the form shown. */
export function species(state: PetState): string {
    return speciesAt(state, state.form);
}

/** The species this pet would be at `stage`, on its own line and path. */
export function speciesAt(state: PetState,
    stage: Stage,
): string {
    return speciesFor(lineOf(state), stage, state.branch);
}

/** Every species this pet has been, from its egg to the highest stage reached. */
export function reachedSpecies(state: PetState): string[] {
    return STAGES.slice(0, STAGES.indexOf(state.stage) + 1).map(stage => speciesAt(state, stage));
}

/** Forms the pet can show: an egg is only an egg; after hatching, Baby I up to the highest stage reached. */
export function unlockedForms(state: PetState): Stage[] {
    return state.stage === 'digitama' ? ['digitama'] : STAGES.slice(1, STAGES.indexOf(state.stage) + 1);
}

/** Devolve or re-evolve to an unlocked form; level, XP, and the chosen path are untouched. Not while starving. */
export function setForm(state: PetState,
    form: Stage,
): Update {
    if (form === state.form) {
        return { state, events: [] };
    }
    if (state.fullness <= 0 || !unlockedForms(state).includes(form)) {
        return { state, events: [{ kind: 'refused' }] };
    }
    const next: PetState = { ...state, form };
    const up = STAGES.indexOf(form) > STAGES.indexOf(state.form);
    return { state: next, events: [{ kind: 'formChanged', from: species(state), fromStage: state.form, to: species(next), stage: form, up }] };
}

export function isAsleep(state: PetState,
    now: number,
): boolean {
    return state.stage !== 'digitama' && now - state.lastActivityAt >= RULES.sleepAfterMs;
}

export function mood(state: PetState,
    now: number,
): Mood {
    if (isAsleep(state, now)) {
        return 'sleeping';
    }
    if (state.fullness <= 0) {
        return 'starving';
    }
    if (state.energy <= 0) {
        return 'exhausted';
    }
    if (state.fullness < RULES.hungryBelow) {
        return 'hungry';
    }
    return 'happy';
}

/** Total XP needed to reach `level`. */
export function xpForLevel(level: number): number {
    return RULES.xpPerLevelUnit * (level - 1) ** 2;
}

/** Current level from total XP; starts at 1 and has no cap. */
export function levelOf(xp: number): number {
    return Math.floor(Math.sqrt(Math.max(0, xp) / RULES.xpPerLevelUnit)) + 1;
}

/** Level at which the current stage evolves, or null once it is Ultimate. */
export function nextEvolutionLevel(state: PetState): number | null {
    return state.stage === 'ultimate' ? null : RULES.evolveAtLevel[state.stage];
}

/** A Child at its evolution level waits for the player to pick its Adult path instead of evolving on its own. */
export function isReadyToChoose(state: PetState): boolean {
    return state.stage === 'child' && levelOf(state.xp) >= RULES.evolveAtLevel.child && state.fullness > 0;
}

/** Evolve a waiting Child into the chosen Adult; the branch then fixes its Perfect and Ultimate forms. */
export function chooseBranch(state: PetState,
    branch: Branch,
): Update {
    if (!isReadyToChoose(state)) {
        return { state, events: [] };
    }
    const next: PetState = { ...state, stage: 'adult', form: 'adult', branch };
    return { state: next, events: [{ kind: 'evolved', from: species(state), fromStage: state.form, to: species(next), stage: 'adult' }] };
}

/** Advance real time: hunger while awake, energy recovery while asleep, evolution. */
export function tick(state: PetState,
    now: number,
): Update {
    const elapsed = Math.max(0, Math.min(now - state.lastTickAt, RULES.maxTickGapMs));
    const minutes = elapsed / MINUTE;
    const events: PetEvent[] = [];
    let next: PetState = { ...state, lastTickAt: now, ageMs: state.ageMs + elapsed };

    if (next.stage !== 'digitama') {
        if (isAsleep(next, now)) {
            // Asleep: it rests instead of getting hungry, so an idle VS Code left open never starves it.
            next = { ...next, energy: Math.min(RULES.maxEnergy, next.energy + RULES.energyRegenPerMinuteAsleep * minutes) };
        } else {
            const fullness = Math.max(0, next.fullness - RULES.fullnessDecayPerMinute * minutes);
            if (fullness <= 0 && state.fullness > 0) {
                events.push({ kind: 'starving' });
            }
            next = { ...next, fullness };
        }
    }

    const evolution = evolve(next);
    return { state: evolution.state, events: [...events, ...evolution.events] };
}

/**
 * Credit coding activity, evolving immediately if it crosses a threshold. `xpMultiplier` (the frenzy) applies on top
 * of care penalties. Returns the same state object when nothing changed.
 */
export function recordActivity(state: PetState,
    kind: ActivityKind,
    now: number,
    xpMultiplier = 1,
): Update {
    const events: PetEvent[] = [];
    if (isAsleep(state, now)) {
        events.push({ kind: 'woke' });
    }
    if (onCooldown(state, kind, now)) {
        if (events.length === 0) {
            return { state, events };
        }
        return { state: { ...state, lastActivityAt: now }, events };
    }

    let next: PetState = { ...state, lastActivityAt: now };
    const field = cooldownField(kind);
    if (field) {
        next = { ...next, [field]: now };
    }

    const baseXp = RULES.xpPerActivity[kind];
    const xp = baseXp
        * (state.fullness > 0 ? 1 : RULES.starvingXpMultiplier)
        * (state.energy > 0 ? 1 : RULES.exhaustedXpMultiplier)
        * xpMultiplier;
    const energy = Math.max(0, state.energy - baseXp * RULES.energyCostPerXp);
    if (energy <= 0 && state.energy > 0) {
        events.push({ kind: 'exhausted' });
    }
    return afterXp(state, { ...next, xp: state.xp + xp, energy }, events);
}

/** Grant XP outright (a potion): no care penalties, no energy cost, no cooldown. */
export function gainXp(state: PetState,
    xp: number,
): Update {
    return afterXp(state, { ...state, xp: state.xp + xp }, []);
}

/** Eat one food. Refused (and not consumed) by eggs, or when the food would change nothing. */
export function feed(state: PetState,
    food: FoodKind,
): Update {
    const { fullness, energy } = FOODS[food];
    const helps = (fullness > 0 && state.fullness < RULES.maxFullness) || (energy > 0 && state.energy < RULES.maxEnergy);
    if (state.stage === 'digitama' || !helps) {
        return { state, events: [{ kind: 'refused' }] };
    }
    return {
        state: {
            ...state,
            fullness: Math.min(RULES.maxFullness, state.fullness + fullness),
            energy: Math.min(RULES.maxEnergy, state.energy + energy),
        },
        events: [{ kind: 'ate' }],
    };
}

/**
 * Effort an activity is worth, or 0 while on cooldown. Ignores hunger and exhaustion.
 * Drives bits and eggs, so a starving pet can still earn its way back to food.
 */
export function activityEffort(state: PetState,
    kind: ActivityKind,
    now: number,
): number {
    return onCooldown(state, kind, now) ? 0 : RULES.effortPerActivity[kind];
}

const NUMBER_FIELDS = ['xp', 'fullness', 'ageMs', 'bornAt', 'lastTickAt', 'lastActivityAt', 'lastEditXpAt'] as const;
/** Added after the first release; older saves read them as never used. */
const OPTIONAL_NUMBER_FIELDS = ['lastSaveXpAt', 'lastCommitXpAt', 'lastCommandXpAt', 'lastActiveXpAt'] as const;

/**
 * Accept only a well-formed state for a line that still exists, keeping just the known fields.
 * Older saves may carry removed fields (care mistakes) or the removed Numemon branch, which reads as the dark path.
 */
export function parseState(raw: unknown): PetState | undefined {
    if (typeof raw !== 'object' || raw === null) {
        return undefined;
    }
    const candidate = raw as Record<string, unknown>;
    const branch = candidate.branch === 'neglected' ? 'bad' : candidate.branch;
    const valid = candidate.version === STATE_VERSION
        && typeof candidate.lineId === 'string' && findLine(candidate.lineId) !== undefined
        && typeof candidate.stage === 'string' && (STAGES as readonly string[]).includes(candidate.stage)
        && (branch === null || branch === 'good' || branch === 'bad')
        && NUMBER_FIELDS.every(key => typeof candidate[key] === 'number' && Number.isFinite(candidate[key]));
    if (!valid) {
        return undefined;
    }
    const state: Record<string, unknown> = { version: STATE_VERSION, lineId: candidate.lineId, stage: candidate.stage, branch };
    NUMBER_FIELDS.forEach(key => state[key] = candidate[key]);
    OPTIONAL_NUMBER_FIELDS.forEach(key => state[key] = Number.isFinite(candidate[key]) ? candidate[key] : 0);
    // Release 0.1.8 saved no energy; those pets come back fully rested.
    state.energy = Number.isFinite(candidate.energy) ? candidate.energy : RULES.maxEnergy;
    // Saves before forms, or with a form the pet has not unlocked, show the highest stage.
    const pet = state as unknown as PetState;
    return { ...pet, form: unlockedForms({ ...pet, form: pet.stage }).includes(candidate.form as Stage) ? candidate.form as Stage : pet.stage };
}

/** Announce levels and a waiting choice that `next`'s new XP brought, then evolve at most one stage. */
function afterXp(state: PetState,
    next: PetState,
    events: PetEvent[],
): Update {
    if (levelOf(next.xp) > levelOf(state.xp)) {
        events.push({ kind: 'leveledUp', level: levelOf(next.xp) });
    }
    if (isReadyToChoose(next) && !isReadyToChoose(state)) {
        events.push({ kind: 'readyToChoose' });
    }
    const evolution = evolve(next);
    return { state: evolution.state, events: [...events, ...evolution.events] };
}

/** Automatic evolution for every stage except Child, which waits for `chooseBranch`. */
function evolve(state: PetState): Update {
    const level = nextEvolutionLevel(state);
    if (level === null || levelOf(state.xp) < level || state.fullness <= 0 || state.stage === 'child') {
        return { state, events: [] };
    }
    // Reaching a new stage always shows it, even from a lower form: that is the moment worth seeing.
    const stage = STAGES[STAGES.indexOf(state.stage) + 1];
    const next: PetState = { ...state, stage, form: stage };
    return { state: next, events: [{ kind: 'evolved', from: species(state), fromStage: state.form, to: species(next), stage }] };
}

function lineOf(state: PetState) {
    const line = findLine(state.lineId);
    if (!line) {
        throw new Error(`Unknown evolution line: ${state.lineId}`);
    }
    return line;
}
