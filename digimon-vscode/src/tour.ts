/**
 * Decides when the pet panel should be told to start the tour. The panel's page is thrown away whenever the view is
 * hidden and loads again when it is shown, so a message sent in between is lost: a tour is only ever sent to a page
 * that has said it is ready, and a replay asked for earlier waits for that.
 */
export class TourOffer {
    private _ready = false;
    private _replayWaiting = false;

    /** `seen` reports whether the player has already finished or skipped the first-run tour. */
    constructor(private readonly _seen: () => boolean) {}

    /** The page has loaded and been sent its first state. Returns whether to start the tour now. */
    pageReady(hatched: boolean): boolean {
        this._ready = true;
        if (this._replayWaiting) {
            this._replayWaiting = false;
            return true;
        }
        return this._firstRun(hatched);
    }

    /** The view was hidden or closed, taking its page with it. */
    pageGone(): void {
        this._ready = false;
    }

    /** The player asked to see the tour. Returns whether to start it now; otherwise it starts when the page is ready. */
    replay(): boolean {
        this._replayWaiting = !this._ready;
        return this._ready;
    }

    /** The game changed. Returns whether to offer the first-run tour, which an egg cannot use yet. */
    changed(hatched: boolean): boolean {
        return this._ready && this._firstRun(hatched);
    }

    private _firstRun(hatched: boolean): boolean {
        return hatched && !this._seen();
    }
}
