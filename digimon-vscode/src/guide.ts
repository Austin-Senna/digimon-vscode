/**
 * Tracks what the open field guide was last sent, so it is sent again only when what the player has discovered
 * changes. The contents are compared, not the count: starting over swaps one egg for another.
 */
export class GuideFeed {
    private _sent: string | undefined;

    /** The guide was sent this list of discovered species. */
    sent(seen: readonly string[]): void {
        this._sent = key(seen);
    }

    /** The guide was closed, or its page went away. */
    close(): void {
        this._sent = undefined;
    }

    /** Whether the guide is open and showing something other than `seen`. */
    stale(seen: readonly string[]): boolean {
        return this._sent !== undefined && this._sent !== key(seen);
    }
}

/** Species names never contain a newline. */
function key(seen: readonly string[]): string {
    return seen.join('\n');
}
