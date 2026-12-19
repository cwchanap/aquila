import { describe, expect, it } from 'vitest';
import { getTranslations, type Locale } from '@aquila/stories/translations';
import { STORY_CATALOG } from '@aquila/stories/catalog';
import { buildCards } from '../story-select';
import { startedStoryCards, summarizeProgress } from '../progress-summary';
import type { StoryProgress, StoryProgressMap } from '../story-progress-store';
import {
    buildEndingGallery,
    pickSelectedStory,
    type EndingGalleryModel,
} from '../ending-gallery';

const ASSET_BASE = 'https://assets.example/';

function progress(over: Partial<StoryProgress> = {}): StoryProgress {
    return {
        sceneId: 'ch1_act1',
        dialogueIndex: 0,
        updatedAt: 10,
        finished: false,
        endings: [],
        ...over,
    };
}

function galleryFor(
    map: StoryProgressMap = {},
    locale: Locale = 'en',
    assetBaseUrl: string = ASSET_BASE
) {
    const t = getTranslations(locale);
    const cards = buildCards(STORY_CATALOG, map, locale, t.stories);
    return {
        cards,
        gallery: buildEndingGallery(cards, locale, t, { assetBaseUrl }),
    };
}

function storyIn(gallery: EndingGalleryModel, id: string) {
    const story = gallery.stories.find(s => s.card.entry.id === id);
    if (!story) throw new Error(`missing story ${id}`);
    return story;
}

function foundSlotIds(story: ReturnType<typeof storyIn>): string[] {
    return story.slots.flatMap(slot => (slot.locked ? [] : [slot.id]));
}

describe('buildEndingGallery slots', () => {
    it('fills a found ending with localized details and leaves a locked slot empty', () => {
        const { gallery } = galleryFor({
            elevator_game: progress({
                sceneId: 'b1b_act4',
                finished: true,
                endings: ['b1b_act4'],
            }),
        });
        const story = storyIn(gallery, 'elevator_game');

        expect(story.complete).toBe(false);
        expect(story.notStarted).toBe(false);
        expect(story.slots).toStrictEqual([
            { n: 1, locked: true },
            {
                n: 2,
                locked: false,
                id: 'b1b_act4',
                kind: 'Act 4',
                name: 'The One Who Went Home',
                summary: undefined,
                avatarUrl:
                    'https://assets.example/vn/endings/elevator_game/b1b_act4.webp',
                href: '/en/reader?story=elevator_game&scene=b1b_act4&dialogue=1&replay=1',
            },
        ]);
        expect(Object.keys(story.slots[0]).sort()).toEqual(['locked', 'n']);
    });

    it('ignores an unlisted terminal scene such as Platform act 30', () => {
        const { gallery } = galleryFor({
            train_adventure: progress({
                sceneId: 'b1a_b2a_b3a_b4a_act48',
                finished: true,
                endings: ['b1a_b2a_b3a_b4a_act48', 'b1b_b2b_b3a_act30'],
            }),
        });
        const story = storyIn(gallery, 'train_adventure');

        expect(story.slots).toHaveLength(26);
        expect(foundSlotIds(story)).toEqual(['b1a_b2a_b3a_b4a_act48']);
        expect(story.slots[0]).toMatchObject({
            n: 1,
            locked: false,
            id: 'b1a_b2a_b3a_b4a_act48',
        });
        expect(story.slots[1]).toStrictEqual({ n: 2, locked: true });
        expect(gallery.summary.endingsFound).toBe(1);
    });

    it('keeps every slot locked when the only stop is an unlisted terminal scene', () => {
        const { gallery } = galleryFor({
            train_adventure: progress({
                sceneId: 'b1b_b2b_b3a_act30',
                finished: true,
                endings: ['b1b_b2b_b3a_act30'],
            }),
        });
        const story = storyIn(gallery, 'train_adventure');

        expect(story.slots).toHaveLength(26);
        expect(foundSlotIds(story)).toEqual([]);
        expect(story.slots.every(slot => slot.locked)).toBe(true);
        expect(gallery.summary.endingsFound).toBe(0);
    });

    it('exposes a localized summary when the ending has one', () => {
        const entry = STORY_CATALOG.find(e => e.id === 'elevator_game');
        if (!entry) throw new Error('missing elevator_game');
        const withSummary = {
            ...entry,
            endings: entry.endings.map((ending, index) =>
                index === 0
                    ? {
                          ...ending,
                          summary: {
                              zh: '中文摘要',
                              en: 'English summary',
                              ja: '日本語の要約',
                          },
                      }
                    : ending
            ),
        };
        const t = getTranslations('zh');
        const cards = buildCards(
            [withSummary],
            {
                elevator_game: progress({
                    finished: true,
                    endings: ['b1a_act4'],
                }),
            },
            'zh',
            t.stories
        );
        const gallery = buildEndingGallery(cards, 'zh', t, {
            assetBaseUrl: ASSET_BASE,
        });
        expect(storyIn(gallery, 'elevator_game').slots[0]).toMatchObject({
            locked: false,
            summary: '中文摘要',
        });
    });
});

describe('buildEndingGallery kinds', () => {
    it.each([
        ['en', 'Final', 'Epilogue', 'Act 4'],
        ['zh', '最終章', '尾聲', '第 4 章'],
        ['ja', '最終幕', 'エピローグ', '第 4 幕'],
    ] as const)(
        'localizes actFinal, actEpilogue and numbered acts in %s',
        (locale, finalKind, epilogueKind, actKind) => {
            const { gallery } = galleryFor(
                {
                    train_adventure: progress({
                        finished: true,
                        endings: [
                            'b1a_b2b_b3a_b4a_actFinal',
                            'b1b_b2c_actEpilogue',
                        ],
                    }),
                    elevator_game: progress({
                        finished: true,
                        endings: ['b1a_act4'],
                    }),
                },
                locale
            );

            const trainSlots = storyIn(gallery, 'train_adventure').slots;
            expect(trainSlots[2]).toMatchObject({
                locked: false,
                id: 'b1a_b2b_b3a_b4a_actFinal',
                kind: finalKind,
            });
            expect(trainSlots[25]).toMatchObject({
                locked: false,
                id: 'b1b_b2c_actEpilogue',
                kind: epilogueKind,
            });

            const shortSlot = storyIn(gallery, 'elevator_game').slots[0];
            expect(shortSlot).toMatchObject({
                locked: false,
                id: 'b1a_act4',
                kind: actKind,
            });
        }
    );

    it('uses the page locale for the ending name', () => {
        const map: StoryProgressMap = {
            train_adventure: progress({
                finished: true,
                endings: ['b1b_b2c_actEpilogue'],
            }),
        };
        const names = (['en', 'zh', 'ja'] as const).map(locale => {
            const slot = storyIn(
                galleryFor(map, locale).gallery,
                'train_adventure'
            ).slots[25];
            return slot.locked ? null : slot.name;
        });
        expect(names).toEqual(['A New Life', '新的人生', '新たな人生']);
    });
});

describe('buildEndingGallery avatar URLs and links', () => {
    it('omits avatarUrl without an asset host', () => {
        const { gallery } = galleryFor(
            { elevator_game: progress({ endings: ['b1a_act4'] }) },
            'en',
            ''
        );
        const slot = storyIn(gallery, 'elevator_game').slots[0];
        expect(slot.locked).toBe(false);
        if (!slot.locked) expect(slot.avatarUrl).toBeUndefined();
    });

    it('scopes avatar URLs by story so shared ending ids stay distinct', () => {
        const { gallery } = galleryFor({
            elevator_game: progress({ endings: ['b1a_act4'] }),
            day_4012: progress({ endings: ['b1a_act4'] }),
        });
        const elevator = storyIn(gallery, 'elevator_game').slots[0];
        const day = storyIn(gallery, 'day_4012').slots[0];
        expect(elevator.locked).toBe(false);
        expect(day.locked).toBe(false);
        if (elevator.locked || day.locked) return;

        expect(elevator.avatarUrl).toBe(
            'https://assets.example/vn/endings/elevator_game/b1a_act4.webp'
        );
        expect(day.avatarUrl).toBe(
            'https://assets.example/vn/endings/day_4012/b1a_act4.webp'
        );
        expect(elevator.avatarUrl).not.toBe(day.avatarUrl);
    });

    it('builds the Read again href for the ending scene in the page locale', () => {
        const { gallery } = galleryFor(
            {
                train_adventure: progress({
                    finished: true,
                    endings: ['b1a_b2a_b3a_b4a_act48'],
                }),
            },
            'zh'
        );
        const slot = storyIn(gallery, 'train_adventure').slots[0];
        expect(slot.locked).toBe(false);
        if (!slot.locked) {
            expect(slot.href).toBe(
                '/zh/reader?story=train_adventure&scene=b1a_b2a_b3a_b4a_act48&dialogue=1&replay=1'
            );
        }
    });
});

describe('buildEndingGallery summary, states and rail order', () => {
    it('takes page totals from summarizeProgress and per-story counts from cards', () => {
        const map: StoryProgressMap = {
            train_adventure: progress({
                sceneId: 'b1b_b2c_actEpilogue',
                finished: true,
                endings: [
                    'b1a_b2a_b3a_b4a_act48',
                    'b1b_b2c_actEpilogue',
                    'b1b_b2b_b3a_act30',
                ],
            }),
            demon_lord_is_hiring: progress({
                finished: true,
                endings: ['b1a_act3', 'b1b_act3', 'b1c_act3'],
            }),
        };
        const { cards, gallery } = galleryFor(map);

        expect(gallery.summary).toEqual(summarizeProgress(cards));
        expect(gallery.summary).toEqual({
            total: 8,
            started: 2,
            finished: 2,
            endingsFound: 5,
            endingsTotal: 39,
        });

        const train = storyIn(gallery, 'train_adventure');
        expect(train.card.endingsFound).toBe(2);
        expect(train.card.endingsTotal).toBe(26);
        expect(foundSlotIds(train)).toHaveLength(2);
    });

    it('marks a story complete when every ending is found', () => {
        const { gallery } = galleryFor({
            demon_lord_is_hiring: progress({
                finished: true,
                endings: ['b1a_act3', 'b1b_act3', 'b1c_act3'],
            }),
            elevator_game: progress({
                finished: true,
                endings: ['b1a_act4'],
            }),
        });
        const complete = storyIn(gallery, 'demon_lord_is_hiring');
        expect(complete.complete).toBe(true);
        expect(complete.notStarted).toBe(false);
        expect(foundSlotIds(complete)).toEqual([
            'b1a_act3',
            'b1b_act3',
            'b1c_act3',
        ]);
        expect(storyIn(gallery, 'elevator_game').complete).toBe(false);
    });

    it('marks an unstarted story as not started with only locked slots', () => {
        const { gallery } = galleryFor();
        const story = storyIn(gallery, 'train_adventure');
        expect(story.notStarted).toBe(true);
        expect(story.complete).toBe(false);
        expect(story.slots).toHaveLength(26);
        expect(story.slots.every(slot => slot.locked)).toBe(true);
    });

    it('lists sagas then quick reads, in catalog order within each group', () => {
        const { gallery } = galleryFor();
        expect(gallery.stories.map(story => story.card.entry.id)).toEqual([
            'the_seventh_mirror',
            'train_adventure',
            'dont_save_me_before_midnight',
            'elevator_game',
            'demon_lord_is_hiring',
            'three_am_laundromat',
            'day_4012',
            'one_pot_before_dawn',
        ]);
    });
});

describe('pickSelectedStory', () => {
    it('selects a valid ?story= even when another story was read more recently', () => {
        const { gallery } = galleryFor({
            elevator_game: progress({ updatedAt: 900 }),
            train_adventure: progress({ updatedAt: 100 }),
        });
        const selected = pickSelectedStory(gallery, 'train_adventure');
        expect(selected).toBe(storyIn(gallery, 'train_adventure'));
    });

    it('selects a valid unstarted ?story=', () => {
        const { gallery } = galleryFor();
        const selected = pickSelectedStory(gallery, 'day_4012');
        expect(selected).toBe(storyIn(gallery, 'day_4012'));
    });

    it('falls back to the most recently read story for an unknown or missing id', () => {
        const { gallery } = galleryFor({
            elevator_game: progress({ updatedAt: 300 }),
            train_adventure: progress({ updatedAt: 900 }),
            the_seventh_mirror: progress({ updatedAt: 500 }),
        });
        expect(pickSelectedStory(gallery, 'ghost')).toBe(
            storyIn(gallery, 'train_adventure')
        );
        expect(pickSelectedStory(gallery, undefined)).toBe(
            storyIn(gallery, 'train_adventure')
        );
        expect(pickSelectedStory(gallery, '')).toBe(
            storyIn(gallery, 'train_adventure')
        );
    });

    it('breaks updatedAt ties in catalog order, matching My Progress', () => {
        const map: StoryProgressMap = {
            train_adventure: progress({ updatedAt: 500 }),
            elevator_game: progress({ updatedAt: 500 }),
        };
        const { cards, gallery } = galleryFor(map);
        expect(startedStoryCards(cards)[0].entry.id).toBe('elevator_game');
        expect(pickSelectedStory(gallery, undefined)).toBe(
            storyIn(gallery, 'elevator_game')
        );
        expect(pickSelectedStory(gallery, 'ghost')).toBe(
            storyIn(gallery, 'elevator_game')
        );
    });

    it('falls back to the first saga when nothing has been started', () => {
        const { gallery } = galleryFor();
        expect(pickSelectedStory(gallery, undefined)).toBe(
            storyIn(gallery, 'the_seventh_mirror')
        );
        expect(pickSelectedStory(gallery, 'ghost')).toBe(
            storyIn(gallery, 'the_seventh_mirror')
        );
    });
});
