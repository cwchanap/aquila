// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { getTranslations } from '@aquila/stories/translations';
import { STORY_CATALOG } from '@aquila/stories/catalog';
import { buildCards } from '../story-select';
import type { StoryProgressMap } from '../story-progress-store';
import {
    lastReadLabel,
    startedStoryCards,
    summarizeProgress,
} from '../progress-summary';

const NOW = new Date('2024-01-01T12:00:00.000Z').getTime();

function cardsFor(progress: StoryProgressMap) {
    return buildCards(
        STORY_CATALOG,
        progress,
        'en',
        getTranslations('en').stories
    );
}

describe('summarizeProgress', () => {
    it('counts only catalog-bound cards and caps endings at catalog totals', () => {
        const cards = cardsFor({
            elevator_game: {
                sceneId: 's1',
                dialogueIndex: 3,
                updatedAt: 5_000,
                finished: false,
                endings: ['b1a_act4'],
            },
            train_adventure: {
                sceneId: 'ch4_act2',
                dialogueIndex: 0,
                updatedAt: 4_000,
                finished: false,
                endings: ['b1a_b2a_b3a_b4a_act48', 'b1b_b2c_actEpilogue'],
            },
            ghost_story: {
                sceneId: 'x',
                dialogueIndex: 0,
                updatedAt: 9_999,
                finished: true,
                endings: ['a', 'b', 'c', 'd'],
            },
        });

        const summary = summarizeProgress(cards);
        expect(summary).toEqual({
            total: STORY_CATALOG.length,
            started: 2,
            finished: 2,
            endingsFound: 3,
            endingsTotal: STORY_CATALOG.reduce(
                (n, e) => n + e.endings.length,
                0
            ),
        });
    });

    it('counts stories with endings found (even mid re-read) and stories marked finished without endings', () => {
        const cards = cardsFor({
            elevator_game: {
                sceneId: 's1',
                dialogueIndex: 1,
                updatedAt: 1_000,
                finished: false,
                endings: ['b1a_act4'],
            },
            the_seventh_mirror: {
                sceneId: 'ch28_act8',
                dialogueIndex: 0,
                updatedAt: 2_000,
                finished: true,
                endings: [],
            },
        });

        const summary = summarizeProgress(cards);
        expect(summary.finished).toBe(2);
        expect(summary.started).toBe(2);
    });

    it('does not count a stale finished scene as finished', () => {
        const cards = cardsFor({
            train_adventure: {
                sceneId: 'b1b_b2a_b3b_b4a_b5a_b6b_b7a_b8a_act71',
                dialogueIndex: 0,
                updatedAt: 3_000,
                finished: true,
                endings: [],
            },
        });

        const summary = summarizeProgress(cards);
        expect(summary.finished).toBe(0);
        expect(summary.endingsFound).toBe(0);
    });

    it('does not count a stop only at Platform act 30 as finished or an ending', () => {
        const cards = cardsFor({
            train_adventure: {
                sceneId: 'b1b_b2b_b3a_act30',
                dialogueIndex: 0,
                updatedAt: 3_000,
                finished: true,
                endings: ['b1b_b2b_b3a_act30'],
            },
        });

        const summary = summarizeProgress(cards);
        expect(summary.finished).toBe(0);
        expect(summary.endingsFound).toBe(0);
    });

    it('counts a finished flag at a listed ending when endings were trimmed', () => {
        const cards = cardsFor({
            train_adventure: {
                sceneId: 'b1a_b2a_b3a_b4a_act48',
                dialogueIndex: 0,
                updatedAt: 3_000,
                finished: true,
                endings: [],
            },
        });

        const summary = summarizeProgress(cards);
        expect(summary.finished).toBe(1);
        expect(summary.endingsFound).toBe(0);
    });

    it('reports zeroes for an empty progress map', () => {
        const summary = summarizeProgress(cardsFor({}));
        expect(summary.started).toBe(0);
        expect(summary.finished).toBe(0);
        expect(summary.endingsFound).toBe(0);
        expect(summary.total).toBe(STORY_CATALOG.length);
    });
});

describe('startedStoryCards', () => {
    it('sorts by updatedAt descending and keeps catalog order on ties', () => {
        const cards = cardsFor({
            elevator_game: {
                sceneId: 's1',
                dialogueIndex: 3,
                updatedAt: 5_000,
                finished: false,
                endings: ['e1'],
            },
            the_seventh_mirror: {
                sceneId: 'ch2_act1',
                dialogueIndex: 0,
                updatedAt: 4_000,
                finished: false,
                endings: [],
            },
            train_adventure: {
                sceneId: 'ch9_act3',
                dialogueIndex: 0,
                updatedAt: 4_000,
                finished: false,
                endings: [],
            },
        });

        const ids = startedStoryCards(cards).map(card => card.entry.id);
        // the_seventh_mirror precedes train_adventure in the catalog, so it
        // wins the updatedAt tie.
        expect(ids).toEqual([
            'elevator_game',
            'the_seventh_mirror',
            'train_adventure',
        ]);
    });

    it('drops cards with no progress and ignores unknown story ids', () => {
        const cards = cardsFor({
            day_4012: {
                sceneId: 's1',
                dialogueIndex: 0,
                updatedAt: 100,
                finished: false,
                endings: [],
            },
            ghost_story: {
                sceneId: 'x',
                dialogueIndex: 0,
                updatedAt: 999,
                finished: true,
                endings: ['a'],
            },
        });

        const started = startedStoryCards(cards);
        expect(started).toHaveLength(1);
        expect(started[0].entry.id).toBe('day_4012');
    });
});

describe('lastReadLabel', () => {
    it('omits the label for seeded or imported records stamped at epoch', () => {
        expect(lastReadLabel(0, 'en', NOW)).toBeNull();
    });

    it('formats hours, days and yesterday with Intl.RelativeTimeFormat', () => {
        expect(lastReadLabel(NOW - 60 * 60 * 1000, 'en', NOW)).toBe(
            '1 hour ago'
        );
        expect(lastReadLabel(NOW - 3 * 24 * 60 * 60 * 1000, 'en', NOW)).toBe(
            '3 days ago'
        );
        expect(lastReadLabel(NOW - 24 * 60 * 60 * 1000, 'en', NOW)).toBe(
            'yesterday'
        );
    });

    it('localizes relative time for zh and ja', () => {
        expect(lastReadLabel(NOW - 60 * 60 * 1000, 'zh', NOW)).toBe('1 小時前');
        expect(lastReadLabel(NOW - 3 * 24 * 60 * 60 * 1000, 'ja', NOW)).toBe(
            '3 日前'
        );
    });

    it('clamps future timestamps to now instead of formatting "in N minutes"', () => {
        expect(lastReadLabel(NOW + 3 * 60 * 1000, 'en', NOW)).toBe('now');
        expect(lastReadLabel(NOW + 3 * 60 * 1000, 'zh', NOW)).toBe('現在');
    });

    it('promotes rounded values at unit boundaries', () => {
        const MINUTE = 60 * 1000;
        const HOUR = 60 * MINUTE;
        const DAY = 24 * HOUR;
        expect(lastReadLabel(NOW - 59.6 * 1000, 'en', NOW)).toBe(
            '1 minute ago'
        );
        expect(lastReadLabel(NOW - 59.6 * MINUTE, 'en', NOW)).toBe(
            '1 hour ago'
        );
        expect(lastReadLabel(NOW - 23.6 * HOUR, 'en', NOW)).toBe('yesterday');
        expect(lastReadLabel(NOW - 6.6 * DAY, 'en', NOW)).toBe('last week');
        expect(lastReadLabel(NOW - 29.6 * DAY, 'en', NOW)).toBe('last month');
        expect(lastReadLabel(NOW - 11.6 * 30 * DAY, 'en', NOW)).toBe(
            'last year'
        );
    });
});
