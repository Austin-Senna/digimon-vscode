import * as assert from 'assert';
import { GuideFeed } from '../../guide';

suite('guide feed', () => {
    test('a closed guide is never stale', () => {
        const feed = new GuideFeed();
        assert.strictEqual(feed.stale(['Agu_Digitama']), false);
        feed.sent(['Agu_Digitama']);
        feed.close();
        assert.strictEqual(feed.stale(['Agu_Digitama', 'Zurumon']), false);
    });

    test('an open guide is stale once a species is added', () => {
        const feed = new GuideFeed();
        feed.sent(['Agu_Digitama']);
        assert.strictEqual(feed.stale(['Agu_Digitama']), false);
        assert.strictEqual(feed.stale(['Agu_Digitama', 'Zurumon']), true);
    });

    test('the same species in a new array is not stale', () => {
        // Every reload of the save builds a new list, so identity says nothing.
        const feed = new GuideFeed();
        feed.sent(['Agu_Digitama', 'Zurumon']);
        assert.strictEqual(feed.stale([...['Agu_Digitama', 'Zurumon']]), false);
    });

    test('starting over with a different egg is stale though the count is the same', () => {
        const feed = new GuideFeed();
        feed.sent(['Agu_Digitama']);
        assert.strictEqual(feed.stale(['Gabu_Digitama']), true);
    });
});
