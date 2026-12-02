import * as vscode from 'vscode';
import * as crypto from 'crypto';
import * as fs from 'fs';
import { PetController } from './PetController';
import { Appearance, resolveAppearance } from './appearance';
import { ClaudeAnimation, ClaudeListener } from './claude/bridge';
import { ClaudeStatus } from './claude/events';
import { GameEvent, GameState, ROSTER, activeBuddy, eggProgress, isFrenzy, isPartyFull } from './model/game';
import { FOODS, FoodKind, Mood, PetState, RULES, isReadyToChoose, levelOf, mood, nextEvolutionLevel, species, unlockedForms, xpForLevel } from './model/pet';
import { GuideFeed } from './guide';
import { TourOffer } from './tour';
import { BRANCHES, Branch, LINES, STAGES, STAGE_LABELS, Stage, allSpecies, displayName, findLine, spritePath } from './model/species';

/** Set once the player has finished or skipped the tour, so it is offered only once per machine. */
export const TOUR_SEEN_KEY = 'digimon.tourSeen';

type Animation = ClaudeAnimation | 'happy' | 'eat' | 'levelUp';

const MOOD_LABELS: Record<Mood, string> = {
    sleeping: 'Sleeping',
    starving: 'Starving',
    exhausted: 'Exhausted, take a break',
    hungry: 'Hungry',
    happy: 'Happy',
};

function claudeLabel(status: ClaudeStatus,
    waiting: number,
): string {
    if (status === 'waiting') {
        return waiting > 1 ? `${waiting} Claude sessions need you` : 'Claude needs you';
    }
    return status === 'working' ? 'Claude is working' : '';
}

const EVENT_ANIMATIONS: Partial<Record<GameEvent['kind'], Animation>> = {
    ate: 'eat',
    refused: 'refuse',
    cannotAfford: 'refuse',
    cannotAffordPotion: 'refuse',
    noPotions: 'refuse',
    drankPotion: 'happy',
    potionBought: 'happy',
    eggCracked: 'happy',
    woke: 'happy',
    leveledUp: 'levelUp',
    switched: 'happy',
    eggChosen: 'happy',
    formChanged: 'happy',
};

export class DigimonPlaygroundProvider implements vscode.WebviewViewProvider, ClaudeListener, vscode.Disposable {
    private _view: vscode.WebviewView | undefined;
    private _claudeStatus: ClaudeStatus = 'idle';
    private _claudeWaiting = 0;
    /** Shown instead of the saved appearance while the Customize picker is open. */
    private _preview: Appearance | undefined;
    private readonly _guide = new GuideFeed();
    private readonly _tour: TourOffer;
    private readonly _subscriptions: vscode.Disposable[];

    constructor(private readonly _extensionUri: vscode.Uri,
        private readonly _controller: PetController,
        private readonly _memento: vscode.Memento,
    ) {
        this._tour = new TourOffer(() => this._memento.get<boolean>(TOUR_SEEN_KEY, false));
        this._subscriptions = [
            _controller.onDidChange(events => {
                this._postState();
                for (const event of events) {
                    if (event.kind === 'evolved' || (event.kind === 'formChanged' && event.up)) {
                        this._playEvolution(event.from, event.fromStage, event.to, event.stage);
                        continue;
                    }
                    const animation = EVENT_ANIMATIONS[event.kind];
                    if (animation) {
                        this.play(animation);
                    }
                }
                // After the events, so a hatch scene is already playing and the tour waits for it.
                if (this._tour.changed(this._hatched())) {
                    this._postTour();
                }
            }),
            vscode.workspace.onDidChangeConfiguration(event => {
                if (event.affectsConfiguration('digimon.appearance')) {
                    this._postState();
                }
            }),
        ];
    }

    resolveWebviewView(webviewView: vscode.WebviewView): void {
        this._view = webviewView;
        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [vscode.Uri.joinPath(this._extensionUri, 'media')],
        };
        webviewView.webview.html = this._getHtmlForWebview(webviewView.webview);
        webviewView.webview.onDidReceiveMessage(message => {
            // Messages come from our own script, but validate anyway: nothing here should trust the webview.
            if (message?.type === 'ready') {
                this._postState();
                if (this._tour.pageReady(this._hatched())) {
                    this._postTour();
                }
            } else if (message?.type === 'tourDone') {
                void this._memento.update(TOUR_SEEN_KEY, true);
            } else if (message?.type === 'feed' && typeof message.food === 'string' && Object.hasOwn(FOODS, message.food)) {
                this._controller.feed(message.food as FoodKind);
            } else if (message?.type === 'choose' && (BRANCHES as readonly unknown[]).includes(message.branch)) {
                this._controller.choose(message.branch as Branch);
            } else if (message?.type === 'focusClaude') {
                void vscode.commands.executeCommand('digimon.focusClaude');
            } else if (message?.type === 'chooseEgg' && typeof message.lineId === 'string') {
                this._controller.chooseEgg(message.lineId);
            } else if (message?.type === 'switch' && typeof message.id === 'string') {
                this._controller.switchTo(message.id);
            } else if (message?.type === 'buyPotion') {
                this._controller.buyPotion();
            } else if (message?.type === 'drinkPotion') {
                this._controller.drinkPotion();
            } else if (message?.type === 'crackEgg') {
                void vscode.commands.executeCommand('digimon.crackEgg');
            } else if (message?.type === 'changeForm') {
                void vscode.commands.executeCommand('digimon.changeForm');
            } else if (message?.type === 'openGuide') {
                this._postGuide();
            } else if (message?.type === 'closeGuide') {
                this._guide.close();
            } else if (message?.type === 'reorder' && Array.isArray(message.ids) && message.ids.every((id: unknown) => typeof id === 'string')) {
                this._controller.reorder(message.ids as string[]);
            }
        });
        webviewView.onDidChangeVisibility(() => {
            if (!webviewView.visible) {
                // The page is discarded while hidden and comes back with the guide closed.
                this._guide.close();
                this._tour.pageGone();
            }
        });
        webviewView.onDidDispose(() => {
            this._tour.pageGone();
            this._view = undefined;
            this._guide.close();
        });
    }

    setClaudeStatus(status: ClaudeStatus,
        waiting: number,
    ): void {
        this._claudeStatus = status;
        this._claudeWaiting = waiting;
        this._postState();
    }

    play(animation: Animation): void {
        void this._view?.webview.postMessage({ type: 'play', animation });
    }

    /**
     * The evolution scene needs both forms: the old sprite goes into the sphere and the new one comes out.
     * The old form is whatever was shown, which may be several stages below the new one.
     */
    private _playEvolution(from: string,
        previous: Stage,
        to: string,
        stage: Stage,
    ): void {
        const webview = this._view?.webview;
        if (!webview) {
            return;
        }
        const uri = (atStage: Stage, name: string) =>
            webview.asWebviewUri(vscode.Uri.joinPath(this._extensionUri, ...spritePath(atStage, name))).toString();
        void webview.postMessage({
            type: 'evolve',
            from: { spriteUri: uri(previous, from), isEgg: previous === 'digitama' },
            to: { spriteUri: uri(stage, to), name: displayName(to), stage: STAGE_LABELS[stage] },
        });
    }

    /** Replay the tour on request. */
    showTour(): void {
        if (this._tour.replay()) {
            this._postTour();
        }
    }

    private _hatched(): boolean {
        return this._controller.state.stage !== 'digitama';
    }

    private _postTour(): void {
        void this._view?.webview.postMessage({ type: 'tour' });
    }

    previewAppearance(appearance: Appearance | undefined): void {
        this._preview = appearance;
        this._postState();
    }

    dispose(): void {
        this._subscriptions.forEach(subscription => subscription.dispose());
    }

    private _postState(): void {
        const view = this._view;
        if (!view) {
            return;
        }
        const now = Date.now();
        const game = this._controller.game;
        const state = activeBuddy(game);
        const currentMood = mood(state, now);
        const ready = isReadyToChoose(state);
        void view.webview.postMessage({
            type: 'state',
            name: displayName(species(state)),
            stage: STAGE_LABELS[state.form],
            spriteUri: this._spriteUri(view.webview, state),
            isEgg: state.stage === 'digitama',
            mood: currentMood,
            moodLabel: ready && currentMood !== 'sleeping' ? 'Ready to digivolve' : MOOD_LABELS[currentMood],
            choice: ready ? this._choice(view.webview, state) : null,
            fullness: state.fullness / RULES.maxFullness,
            energy: state.energy / RULES.maxEnergy,
            level: levelOf(state.xp),
            levelXp: Math.floor(state.xp - xpForLevel(levelOf(state.xp))),
            levelXpNeeded: xpForLevel(levelOf(state.xp) + 1) - xpForLevel(levelOf(state.xp)),
            evolveAtLevel: nextEvolutionLevel(state),
            nextStage: state.stage === 'ultimate' ? null : STAGE_LABELS[STAGES[STAGES.indexOf(state.stage) + 1]],
            appearance: this._preview ?? savedAppearance(),
            age: formatDuration(state.ageMs),
            claudeStatus: this._claudeStatus,
            claudeLabel: claudeLabel(this._claudeStatus, this._claudeWaiting),
            canChangeForm: unlockedForms(state).length > 1,
            bits: game.bits,
            potions: game.potions,
            potionPrice: ROSTER.potionPrice,
            potionXp: ROSTER.potionXp,
            frenzyMsLeft: isFrenzy(game, now) ? game.frenzyUntil - now : 0,
            frenzyMs: ROSTER.frenzyMs,
            food: (Object.keys(FOODS) as FoodKind[]).map(kind => ({
                kind,
                name: FOODS[kind].name,
                price: ROSTER.foodPrices[kind],
                effect: foodEffect(kind),
            })),
            nextEgg: eggProgress(game),
            roster: game.buddies.map(buddy => ({
                id: buddy.id,
                name: displayName(species(buddy)),
                stage: STAGE_LABELS[buddy.form],
                spriteUri: this._spriteUri(view.webview, buddy),
                isEgg: buddy.stage === 'digitama',
                active: buddy.id === game.activeId,
            })),
            maxBuddies: ROSTER.maxBuddies,
            eggOffer: this._eggOffer(view.webview, game),
            eggsWaiting: game.eggOffers.length,
            partyFull: isPartyFull(game),
        });
        if (this._guide.stale(game.seen)) {
            this._postGuide();
        }
    }

    /**
     * The field guide: every line's forms, with the ones never raised left unnamed. Sent when the guide opens and
     * again when it gains a species, not with every state, since it carries a sprite for every form.
     */
    private _postGuide(): void {
        const webview = this._view?.webview;
        if (!webview) {
            return;
        }
        const game = this._controller.game;
        const seen = new Set(game.seen);
        const entry = (stage: Stage, name: string) => ({
            name: seen.has(name) ? displayName(name) : '???',
            stage: STAGE_LABELS[stage],
            spriteUri: webview.asWebviewUri(vscode.Uri.joinPath(this._extensionUri, ...spritePath(stage, name))).toString(),
            seen: seen.has(name),
            isEgg: stage === 'digitama',
        });
        const late = (forms: readonly string[]) => forms.map((name, i) => entry(LATE_STAGES[i], name));
        this._guide.sent(game.seen);
        void webview.postMessage({
            type: 'guide',
            seen: game.seen.length,
            total: allSpecies().length,
            lines: LINES.map(line => ({
                base: [entry('digitama', line.digitama), entry('babyI', line.babyI), entry('babyII', line.babyII), entry('child', line.child)],
                good: late(line.good),
                bad: late(line.bad),
            })),
        });
    }

    /** The oldest waiting egg offer, with each line's Digitama sprite to preview. */
    private _eggOffer(webview: vscode.Webview,
        game: GameState,
    ) {
        const offer = game.eggOffers[0];
        if (!offer) {
            return null;
        }
        return offer.map(lineId => {
            const line = findLine(lineId)!;
            return {
                lineId,
                name: displayName(line.child),
                spriteUri: webview.asWebviewUri(vscode.Uri.joinPath(this._extensionUri, ...spritePath('digitama', line.digitama))).toString(),
            };
        });
    }

    /** Both Adult paths for a waiting Child, with the Adult sprite to preview. */
    private _choice(webview: vscode.Webview,
        state: PetState,
    ) {
        const line = findLine(state.lineId)!;
        return BRANCHES.map(branch => {
            const forms = branch === 'good' ? line.good : line.bad;
            return {
                branch,
                name: displayName(forms[0]),
                next: forms.slice(1).map(displayName),
                spriteUri: webview.asWebviewUri(vscode.Uri.joinPath(this._extensionUri, ...spritePath('adult', forms[0]))).toString(),
            };
        });
    }

    private _spriteUri(webview: vscode.Webview,
        pet: PetState,
    ): string {
        return webview.asWebviewUri(vscode.Uri.joinPath(this._extensionUri, ...spritePath(pet.form, species(pet)))).toString();
    }

    private _getHtmlForWebview(webview: vscode.Webview): string {
        const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this._extensionUri, 'media', 'styles.css'));
        const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this._extensionUri, 'media', 'script.js'));
        const nonce = crypto.randomBytes(16).toString('base64');
        const csp = [
            `default-src 'none'`,
            `img-src ${webview.cspSource}`,
            `style-src ${webview.cspSource}`,
            `font-src ${webview.cspSource}`,
            `script-src 'nonce-${nonce}'`,
        ].join('; ');

        const template = fs.readFileSync(vscode.Uri.joinPath(this._extensionUri, 'media', 'index.html').fsPath, 'utf8');
        return template
            .replace('{{csp}}', csp)
            .replace('{{styleUri}}', styleUri.toString())
            .replace('{{scriptUri}}', scriptUri.toString())
            .replace('{{nonce}}', nonce);
    }
}

const LATE_STAGES: readonly Stage[] = ['adult', 'perfect', 'ultimate'];

export function savedAppearance(): Appearance {
    const config = vscode.workspace.getConfiguration('digimon.appearance');
    return resolveAppearance(config.get('screen'));
}

function foodEffect(kind: FoodKind): string {
    const { fullness, energy } = FOODS[kind];
    if (fullness >= RULES.maxFullness && energy >= RULES.maxEnergy) {
        return 'Refills fullness and energy';
    }
    return [fullness > 0 && `+${fullness} fullness`, energy > 0 && `+${energy} energy`].filter(Boolean).join(', ');
}

function formatDuration(ms: number): string {
    const minutes = Math.floor(ms / 60_000);
    const hours = Math.floor(minutes / 60);
    return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}
