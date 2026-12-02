import * as assert from 'assert';
import { TourOffer } from '../../tour';

suite('tour offer', () => {
    test('a replay asked for before the page has loaded waits for it', () => {
        const tour = new TourOffer(() => true);
        assert.strictEqual(tour.replay(), false);
        assert.strictEqual(tour.pageReady(true), true);
        assert.strictEqual(tour.pageReady(true), false, 'only once');
    });

    test('a replay with the page loaded starts at once', () => {
        const tour = new TourOffer(() => true);
        tour.pageReady(true);
        assert.strictEqual(tour.replay(), true);
    });

    test('a replay while the view is hidden waits for the page to load again', () => {
        // A hidden view keeps its object but loses its page, so a message sent now would be lost.
        const tour = new TourOffer(() => true);
        tour.pageReady(true);
        tour.pageGone();
        assert.strictEqual(tour.replay(), false);
        assert.strictEqual(tour.pageReady(true), true);
    });

    test('the first-run tour is offered to a hatched buddy until it has been seen', () => {
        let seen = false;
        const tour = new TourOffer(() => seen);
        assert.strictEqual(tour.pageReady(false), false, 'not to an egg');
        assert.strictEqual(tour.changed(false), false, 'not to an egg');
        assert.strictEqual(tour.changed(true), true);
        seen = true;
        assert.strictEqual(tour.changed(true), false);
        assert.strictEqual(tour.pageReady(true), false);
    });

    test('nothing is offered while the page is gone', () => {
        const tour = new TourOffer(() => false);
        assert.strictEqual(tour.changed(true), false);
        assert.strictEqual(tour.pageReady(true), true);
        tour.pageGone();
        assert.strictEqual(tour.changed(true), false);
    });
});
