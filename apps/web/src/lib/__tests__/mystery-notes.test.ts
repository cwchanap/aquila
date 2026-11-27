import { describe, expect, it } from 'vitest';
import type {
    Locale,
    StoryFlowConfig,
    StoryMystery,
    StoryMysteryEvent,
    StoryMysteryEventKind,
    StoryNotes,
    StoryNoteText,
    Translations,
} from '@aquila/stories';
import { loadStoryNotes } from '@aquila/stories/async';
import { getTranslations } from '@aquila/stories/translations';
import type { StoryProgress } from '../story-progress-store';
import type { CharacterNotesLivePosition } from '../character-notes';
import { selectMysteryNotes } from '../mystery-notes';
import { createNoteNotificationStore, revealKeys } from '../note-notifications';

const t = {
    reader: {
        actLabel: 'Act {n}',
        actFinal: 'Final',
        actEpilogue: 'Epilogue',
        actRangeLabel: 'Acts {first}–{last}',
    },
} as unknown as Translations;

// Equal-depth branch scenes carry different act tokens (actFinal / act3) so
// every byDepth tie-break is observable through the clue's act label.
const flow = {
    start: 'act1',
    nodes: [
        { kind: 'scene', id: 'act1', sceneId: 'act1', next: 'act2' },
        { kind: 'scene', id: 'act2', sceneId: 'act2', next: 'choice:c1' },
        {
            kind: 'choice',
            id: 'choice:c1',
            choiceId: 'c1',
            nextByOption: { b1: 'b1_actFinal', b2: 'b2_act3' },
        },
        {
            kind: 'scene',
            id: 'b1_actFinal',
            sceneId: 'b1_actFinal',
            next: null,
        },
        {
            kind: 'scene',
            id: 'b2_act3',
            sceneId: 'b2_act3',
            next: 'b2_actFinal',
        },
        {
            kind: 'scene',
            id: 'b2_actFinal',
            sceneId: 'b2_actFinal',
            next: null,
        },
    ],
} as unknown as StoryFlowConfig;

const text = (zh: string, en: string, ja: string): StoryNoteText => ({
    zh,
    en,
    ja,
});

function mystery(overrides: Partial<StoryMystery> = {}): StoryMystery {
    return {
        id: 'mirror',
        icon: 'moon',
        title: text('鏡之謎', 'Mirror Mystery', '鏡の謎'),
        question: text(
            '誰打破了鏡子？',
            'Who broke the mirror?',
            '誰が鏡を割った？'
        ),
        clues: [
            { id: 'shard', text: text('碎片', 'Shard', '破片') },
            { id: 'fingerprint', text: text('指紋', 'Fingerprint', '指紋') },
        ],
        ...overrides,
    };
}

function event(
    mysteryId: string,
    sceneId: string,
    entryIndex: number,
    kind: StoryMysteryEventKind,
    clueId?: string
): StoryMysteryEvent {
    return { sceneId, entryIndex, mysteryId, kind, clueId };
}

function notes(
    mysteries: StoryMystery[],
    mysteryEvents: StoryMysteryEvent[]
): StoryNotes {
    return {
        storyId: 'fixture',
        characters: [],
        events: [],
        mysteries,
        mysteryEvents,
    };
}

function progress(overrides: Partial<StoryProgress> = {}): StoryProgress {
    return {
        sceneId: 'act1',
        dialogueIndex: 0,
        updatedAt: 0,
        finished: false,
        endings: [],
        ...overrides,
    };
}

function select(
    story: StoryNotes,
    saved: StoryProgress,
    locale: Locale = 'en',
    live?: CharacterNotesLivePosition
) {
    return selectMysteryNotes({
        notes: story,
        flow,
        progress: saved,
        live,
        locale,
        t,
    });
}

function view(story: ReturnType<typeof select>, id: string) {
    const found = story.mysteries.find(m => m.id === id);
    if (!found) throw new Error(`mystery ${id} missing from view`);
    return found;
}

describe('selectMysteryNotes', () => {
    it('exposes only the id for an undiscovered mystery', () => {
        const story = notes([mystery()], [event('mirror', 'act2', 0, 'open')]);

        const locked = select(story, progress());
        expect(locked.total).toBe(1);
        expect(view(locked, 'mirror')).toEqual({
            id: 'mirror',
            state: 'undiscovered',
        });
    });

    it('locks every mystery when no position or ending is known', () => {
        const story = notes([mystery()], [event('mirror', 'act1', 0, 'open')]);

        const locked = selectMysteryNotes({
            notes: story,
            flow,
            progress: null,
            locale: 'en',
            t,
        });
        expect(locked.total).toBe(1);
        expect(view(locked, 'mirror')).toEqual({
            id: 'mirror',
            state: 'undiscovered',
        });
    });

    it('opens with safe fields once an open event is reached', () => {
        const story = notes(
            [mystery()],
            [
                event('mirror', 'act2', 0, 'open'),
                event('mirror', 'act2', 1, 'clue', 'shard'),
            ]
        );

        const opened = select(
            story,
            progress({ sceneId: 'act2', dialogueIndex: 1 })
        );
        expect(opened.total).toBe(1);
        expect(view(opened, 'mirror')).toEqual({
            id: 'mirror',
            state: 'open',
            title: 'Mirror Mystery',
            icon: 'moon',
            question: 'Who broke the mirror?',
            clues: [{ id: 'shard', text: 'Shard', act: 'Act 2' }],
            clueCount: 2,
        });
    });

    // A real branch scene (the choice node really contains it) with later
    // clue and answer markers, so every lock/relock transition is provable.
    const branchStory = (): StoryNotes =>
        notes(
            [mystery({ answer: text('是他', 'It was him', 'あいつだ') })],
            [
                event('mirror', 'act2', 0, 'open'),
                event('mirror', 'b1_actFinal', 1, 'clue', 'shard'),
                event('mirror', 'b1_actFinal', 5, 'answer'),
            ]
        );
    const noCharacters = { characters: [], metCount: 0 };

    it('hides markers ahead of the live position even when the saved one passed them', () => {
        // The saved index sits at/after both branch markers while the live
        // index is still BEFORE the clue: live must win for the clue too.
        const trailing = select(
            branchStory(),
            progress({ sceneId: 'b1_actFinal', dialogueIndex: 5 }),
            'en',
            { sceneId: 'b1_actFinal', dialogueIndex: 0 }
        );
        expect(view(trailing, 'mirror')).toMatchObject({
            // The passed act2 open marker keeps the mystery discovered…
            state: 'open',
            // …but the branch clue and answer are not live-reached yet.
            clues: [],
        });
        expect('answer' in view(trailing, 'mirror')).toBe(false);
    });

    it('relocks the unfinished branch markers after jumping to a sibling route', () => {
        const away = select(
            branchStory(),
            progress({
                sceneId: 'b2_act3',
                dialogueIndex: 0,
                visited: ['act1', 'act2', 'b1_actFinal', 'b2_act3'],
            })
        );
        expect(view(away, 'mirror')).toMatchObject({
            // The act2 open marker keeps the mystery discovered…
            state: 'open',
            // …but the branch clue and answer hide again.
            clues: [],
        });
        expect('answer' in view(away, 'mirror')).toBe(false);
    });

    it('reveals the branch again on return without replaying announced keys', () => {
        const seen = select(
            branchStory(),
            progress({ sceneId: 'b1_actFinal', dialogueIndex: 5 })
        );
        const seenKeys = revealKeys('fixture', noCharacters, seen);
        expect(seenKeys).toEqual(
            new Set([
                'fixture/m/mirror/open',
                'fixture/m/mirror/clue/shard',
                'fixture/m/mirror/answer',
            ])
        );

        const away = select(
            branchStory(),
            progress({
                sceneId: 'b2_act3',
                dialogueIndex: 0,
                visited: ['act1', 'act2', 'b1_actFinal', 'b2_act3'],
            })
        );
        const awayKeys = revealKeys('fixture', noCharacters, away);
        expect(awayKeys).toEqual(new Set(['fixture/m/mirror/open']));

        const store = createNoteNotificationStore(null);
        store.seed(seenKeys); // announced live when first seen
        expect(store.diff(awayKeys)).toEqual(new Set());

        const returned = select(
            branchStory(),
            progress({ sceneId: 'b1_actFinal', dialogueIndex: 5 })
        );
        expect(view(returned, 'mirror')).toMatchObject({
            state: 'solved',
            answer: 'It was him',
            answerAct: 'Final',
        });
        expect(
            store.diff(revealKeys('fixture', noCharacters, returned))
        ).toEqual(new Set());
    });

    it('unlocks every event in a passed scene regardless of entry index', () => {
        const story = notes(
            [mystery()],
            [
                event('mirror', 'act1', 9, 'open'),
                event('mirror', 'act1', 4, 'clue', 'shard'),
            ]
        );

        const opened = select(
            story,
            progress({ sceneId: 'act2', dialogueIndex: 0 })
        );
        expect(view(opened, 'mirror')).toEqual({
            id: 'mirror',
            state: 'open',
            title: 'Mirror Mystery',
            icon: 'moon',
            question: 'Who broke the mirror?',
            clues: [{ id: 'shard', text: 'Shard', act: 'Act 1' }],
            clueCount: 2,
        });
    });

    it('solves with the answer and its act when the answer event is reached', () => {
        const story = notes(
            [mystery({ answer: text('是他', 'It was him', 'あいつだ') })],
            [
                event('mirror', 'act2', 0, 'open'),
                event('mirror', 'act2', 2, 'clue', 'shard'),
                event('mirror', 'b1_actFinal', 1, 'answer'),
            ]
        );

        const solved = select(
            story,
            progress({ sceneId: 'b1_actFinal', dialogueIndex: 1 })
        );
        expect(view(solved, 'mirror')).toEqual({
            id: 'mirror',
            state: 'solved',
            title: 'Mirror Mystery',
            icon: 'moon',
            question: 'Who broke the mirror?',
            clues: [{ id: 'shard', text: 'Shard', act: 'Act 2' }],
            clueCount: 2,
            answer: 'It was him',
            answerAct: 'Final',
        });
    });

    it('never reveals unreached clues even when solved', () => {
        const story = notes(
            [mystery({ answer: text('是他', 'It was him', 'あいつだ') })],
            [event('mirror', 'act2', 0, 'answer')]
        );

        const solved = select(
            story,
            progress({ sceneId: 'act2', dialogueIndex: 0 })
        );
        expect(view(solved, 'mirror')).toEqual({
            id: 'mirror',
            state: 'solved',
            title: 'Mirror Mystery',
            icon: 'moon',
            question: 'Who broke the mirror?',
            clues: [],
            clueCount: 2,
            answer: 'It was him',
            answerAct: 'Act 2',
        });
    });

    it('keeps an answer event open when no answer is authored', () => {
        const story = notes(
            [mystery()],
            [
                event('mirror', 'act2', 0, 'answer'),
                event('mirror', 'act2', 1, 'clue', 'shard'),
            ]
        );

        const opened = select(
            story,
            progress({ sceneId: 'act2', dialogueIndex: 1 })
        );
        expect(view(opened, 'mirror')).toEqual({
            id: 'mirror',
            state: 'open',
            title: 'Mirror Mystery',
            icon: 'moon',
            question: 'Who broke the mirror?',
            clues: [{ id: 'shard', text: 'Shard', act: 'Act 2' }],
            clueCount: 2,
        });
    });

    it('discovers clue-first without an explicit open event', () => {
        const story = notes(
            [mystery()],
            [event('mirror', 'act2', 3, 'clue', 'fingerprint')]
        );

        const opened = select(
            story,
            progress({ sceneId: 'act2', dialogueIndex: 3 })
        );
        expect(view(opened, 'mirror')).toEqual({
            id: 'mirror',
            state: 'open',
            title: 'Mirror Mystery',
            icon: 'moon',
            question: 'Who broke the mirror?',
            clues: [{ id: 'fingerprint', text: 'Fingerprint', act: 'Act 2' }],
            clueCount: 2,
        });
    });

    it('renders no clue slots for a zero-clue mystery', () => {
        const story = notes(
            [mystery({ clues: [] })],
            [event('mirror', 'act2', 0, 'open')]
        );

        const opened = select(
            story,
            progress({ sceneId: 'act2', dialogueIndex: 0 })
        );
        expect(view(opened, 'mirror')).toEqual({
            id: 'mirror',
            state: 'open',
            title: 'Mirror Mystery',
            icon: 'moon',
            question: 'Who broke the mirror?',
            clues: [],
            clueCount: 0,
        });
    });

    it('lists every mystery with discovered and anonymous slots', () => {
        const story = notes(
            [mystery(), mystery({ id: 'ring' })],
            [event('mirror', 'act2', 0, 'open')]
        );

        const opened = select(
            story,
            progress({ sceneId: 'act2', dialogueIndex: 0 })
        );
        expect(opened.total).toBe(2);
        expect(opened.mysteries.map(m => m.state)).toEqual([
            'open',
            'undiscovered',
        ]);
    });

    it('follows the live position over saved progress', () => {
        const story = notes(
            [mystery()],
            [event('mirror', 'act2', 3, 'clue', 'shard')]
        );

        const opened = select(
            story,
            progress({ sceneId: 'act1', dialogueIndex: 0 }),
            'en',
            { sceneId: 'act2', dialogueIndex: 3 }
        );
        expect(view(opened, 'mirror')).toMatchObject({
            state: 'open',
            clues: [{ id: 'shard', text: 'Shard', act: 'Act 2' }],
        });
    });

    it('localizes title, question and clue text', () => {
        const story = notes(
            [mystery()],
            [
                event('mirror', 'act2', 0, 'open'),
                event('mirror', 'act2', 1, 'clue', 'shard'),
            ]
        );

        const opened = select(
            story,
            progress({ sceneId: 'act2', dialogueIndex: 1 }),
            'ja'
        );
        expect(view(opened, 'mirror')).toMatchObject({
            title: '鏡の謎',
            question: '誰が鏡を割った？',
            clues: [{ id: 'shard', text: '破片', act: 'Act 2' }],
        });
    });

    it('serves the same text for every locale when the compiler emitted its zh fallback', () => {
        // The zh fallback is produced by the compiler (proven in packages/stories/src/compiler/__tests__/notes.test.ts); this fixture is exactly what the compiler emits for an untranslated field — the zh string in all three locales — so the selector must be a plain per-locale lookup.
        const story = notes(
            [
                mystery({
                    title: text('鏡之謎', '鏡之謎', '鏡之謎'),
                    question: text(
                        '誰打破了鏡子？',
                        '誰打破了鏡子？',
                        '誰打破了鏡子？'
                    ),
                    clues: [
                        { id: 'shard', text: text('碎片', 'Shard', '破片') },
                        {
                            id: 'fingerprint',
                            text: text('指紋', '指紋', '指紋'),
                        },
                    ],
                }),
            ],
            [
                event('mirror', 'act2', 0, 'open'),
                event('mirror', 'act2', 1, 'clue', 'shard'),
                event('mirror', 'act2', 2, 'clue', 'fingerprint'),
            ]
        );

        const english = select(
            story,
            progress({ sceneId: 'act2', dialogueIndex: 2 }),
            'en'
        );
        expect(view(english, 'mirror')).toMatchObject({
            title: '鏡之謎',
            question: '誰打破了鏡子？',
            clues: [
                { id: 'shard', text: 'Shard' },
                { id: 'fingerprint', text: '指紋' },
            ],
        });

        const japanese = select(
            story,
            progress({ sceneId: 'act2', dialogueIndex: 2 }),
            'ja'
        );
        expect(view(japanese, 'mirror')).toMatchObject({
            title: '鏡之謎',
            question: '誰打破了鏡子？',
            clues: [
                { id: 'shard', text: '破片' },
                { id: 'fingerprint', text: '指紋' },
            ],
        });
    });

    it('attributes repeated clues by shallowest flow depth first', () => {
        const story = notes(
            [mystery()],
            [
                event('mirror', 'act1', 9, 'clue', 'shard'),
                event('mirror', 'act2', 0, 'clue', 'shard'),
            ]
        );

        const opened = select(
            story,
            progress({ sceneId: 'act2', dialogueIndex: 0 })
        );
        expect(view(opened, 'mirror')).toMatchObject({
            clues: [{ id: 'shard', text: 'Shard', act: 'Act 1' }],
        });
    });

    it('collects a clue unlocked on any completed route exactly once', () => {
        const story = notes(
            [mystery()],
            [
                event('mirror', 'b1_actFinal', 0, 'clue', 'shard'),
                event('mirror', 'b2_act3', 0, 'clue', 'shard'),
            ]
        );

        const bothRoutes = select(
            story,
            progress({ endings: ['b1_actFinal', 'b2_actFinal'] })
        );
        expect(view(bothRoutes, 'mirror')).toMatchObject({
            state: 'open',
            clues: [{ id: 'shard', text: 'Shard', act: 'Final' }],
        });
    });

    it('prefers the current route on a depth tie', () => {
        const story = notes(
            [mystery()],
            [
                event('mirror', 'b1_actFinal', 5, 'clue', 'shard'),
                event('mirror', 'b2_act3', 0, 'clue', 'shard'),
            ]
        );

        const opened = select(
            story,
            progress({
                sceneId: 'b1_actFinal',
                dialogueIndex: 5,
                endings: ['b2_actFinal'],
            })
        );
        expect(view(opened, 'mirror')).toMatchObject({
            clues: [{ id: 'shard', text: 'Shard', act: 'Final' }],
        });
    });

    it('uses the lower entry index before the lexical scene tie-break', () => {
        const story = notes(
            [mystery()],
            [
                event('mirror', 'b1_actFinal', 5, 'clue', 'shard'),
                event('mirror', 'b2_act3', 0, 'clue', 'shard'),
            ]
        );

        const opened = select(
            story,
            progress({ endings: ['b1_actFinal', 'b2_actFinal'] })
        );
        expect(view(opened, 'mirror')).toMatchObject({
            clues: [{ id: 'shard', text: 'Shard', act: 'Act 3' }],
        });
    });

    it('falls back to the lexical scene id as the final tie-break', () => {
        const story = notes(
            [mystery()],
            [
                event('mirror', 'b2_act3', 0, 'clue', 'shard'),
                event('mirror', 'b1_actFinal', 0, 'clue', 'shard'),
            ]
        );

        const opened = select(
            story,
            progress({ endings: ['b1_actFinal', 'b2_actFinal'] })
        );
        expect(view(opened, 'mirror')).toMatchObject({
            clues: [{ id: 'shard', text: 'Shard', act: 'Final' }],
        });
    });

    it('attributes repeated answers by the shared byDepth comparator', () => {
        // Authored order deliberately disagrees with byDepth: a naive
        // first-match would attribute Act 3, the comparator attributes Final.
        const story = notes(
            [mystery({ answer: text('是他', 'It was him', 'あいつだ') })],
            [
                event('mirror', 'b2_act3', 0, 'answer'),
                event('mirror', 'b1_actFinal', 0, 'answer'),
            ]
        );

        const solved = select(
            story,
            progress({ endings: ['b1_actFinal', 'b2_actFinal'] })
        );
        expect(view(solved, 'mirror')).toMatchObject({
            state: 'solved',
            answer: 'It was him',
            answerAct: 'Final',
        });
    });

    it('keeps the production pilot unresolved and spoiler-safe', async () => {
        const { notes: real, flow: realFlow } =
            await loadStoryNotes('train_adventure');

        const untouched = selectMysteryNotes({
            notes: real,
            flow: realFlow,
            progress: null,
            locale: 'en',
            t,
        });
        expect(untouched.total).toBe(4);
        for (const id of [
            'long_tunnel',
            'sketchbook_spiral',
            'two_moons',
            'deserted_station',
        ]) {
            expect(view(untouched, id)).toEqual({ id, state: 'undiscovered' });
        }

        const reached = selectMysteryNotes({
            notes: real,
            flow: realFlow,
            progress: progress({
                sceneId: 'act2',
                dialogueIndex: 24,
                visited: ['act1', 'act2'],
            }),
            locale: 'en',
            t,
        });
        const tunnel = view(reached, 'long_tunnel');
        expect(tunnel).toMatchObject({
            state: 'open',
            clueCount: 2,
            clues: [
                { id: 'elapsed_time', act: 'Act 2' },
                { id: 'no_signal', act: 'Act 2' },
            ],
        });
        expect('answer' in tunnel).toBe(false);

        // The Act 3 mysteries stay undiscovered behind the Act 2 boundary.
        for (const id of ['two_moons', 'deserted_station']) {
            expect(view(reached, id)).toEqual({ id, state: 'undiscovered' });
        }

        // Reaching the totem line (act2 entry 52) opens the spiral mystery
        // clue-first while the tunnel keeps its earlier clues.
        const totem = selectMysteryNotes({
            notes: real,
            flow: realFlow,
            progress: progress({
                sceneId: 'act2',
                dialogueIndex: 52,
                visited: ['act1', 'act2'],
            }),
            locale: 'en',
            t,
        });
        expect(view(totem, 'sketchbook_spiral')).toMatchObject({
            state: 'open',
            title: 'The Sketchbook Totem',
            clueCount: 2,
            clues: [{ id: 'strange_totem', act: 'Act 2' }],
        });
        expect('answer' in view(totem, 'sketchbook_spiral')).toBe(false);
    });

    it('keeps every real pilot mystery event hidden until its exact localized boundary', async () => {
        const { notes: real, flow: realFlow } =
            await loadStoryNotes('train_adventure');
        const boundaries = [
            {
                mysteryId: 'long_tunnel',
                sceneId: 'act2',
                before: { index: 19, state: 'undiscovered' as const },
                at: {
                    index: 20,
                    state: 'open' as const,
                    clues: ['elapsed_time'],
                },
            },
            {
                mysteryId: 'long_tunnel',
                sceneId: 'act2',
                before: {
                    index: 20,
                    state: 'open' as const,
                    clues: ['elapsed_time'],
                },
                at: {
                    index: 21,
                    state: 'open' as const,
                    clues: ['elapsed_time', 'no_signal'],
                },
            },
            {
                mysteryId: 'sketchbook_spiral',
                sceneId: 'act2',
                before: { index: 51, state: 'undiscovered' as const },
                at: {
                    index: 52,
                    state: 'open' as const,
                    clues: ['strange_totem'],
                },
            },
            {
                mysteryId: 'sketchbook_spiral',
                sceneId: 'act2',
                before: {
                    index: 52,
                    state: 'open' as const,
                    clues: ['strange_totem'],
                },
                at: {
                    index: 53,
                    state: 'open' as const,
                    clues: ['strange_totem', 'unsettling_symmetry'],
                },
            },
            {
                mysteryId: 'two_moons',
                sceneId: 'act3',
                before: { index: 4, state: 'undiscovered' as const },
                at: {
                    index: 5,
                    state: 'open' as const,
                    clues: ['twin_crescents'],
                },
            },
            {
                mysteryId: 'deserted_station',
                sceneId: 'act3',
                before: { index: 29, state: 'undiscovered' as const },
                at: { index: 30, state: 'open' as const, clues: [] },
            },
            {
                mysteryId: 'deserted_station',
                sceneId: 'act3',
                before: { index: 31, state: 'open' as const, clues: [] },
                at: {
                    index: 32,
                    state: 'open' as const,
                    clues: ['dead_silence'],
                },
            },
            {
                mysteryId: 'deserted_station',
                sceneId: 'act3',
                before: {
                    index: 33,
                    state: 'open' as const,
                    clues: ['dead_silence'],
                },
                at: {
                    index: 34,
                    state: 'open' as const,
                    clues: ['dead_silence', 'no_lights_no_people'],
                },
            },
        ] as const;

        for (const locale of ['en', 'zh', 'ja'] as const) {
            const translations = getTranslations(locale);
            for (const boundary of boundaries) {
                expect(
                    real.mysteryEvents.some(
                        event =>
                            event.mysteryId === boundary.mysteryId &&
                            event.sceneId === boundary.sceneId &&
                            event.entryIndex === boundary.at.index
                    )
                ).toBe(true);

                for (const snapshot of [boundary.before, boundary.at]) {
                    const selected = selectMysteryNotes({
                        notes: real,
                        flow: realFlow,
                        progress: progress({
                            sceneId: boundary.sceneId,
                            dialogueIndex: snapshot.index,
                            visited:
                                boundary.sceneId === 'act2'
                                    ? ['act1', 'act2']
                                    : ['act1', 'act2', 'act3'],
                        }),
                        locale,
                        t: translations,
                    });
                    const actual = view(selected, boundary.mysteryId);
                    if (snapshot.state === 'undiscovered') {
                        expect(actual).toEqual({
                            id: boundary.mysteryId,
                            state: 'undiscovered',
                        });
                        continue;
                    }

                    const source = real.mysteries.find(
                        mystery => mystery.id === boundary.mysteryId
                    );
                    if (!source)
                        throw new Error('compiled pilot mystery missing');
                    const actNumber = boundary.sceneId === 'act2' ? '2' : '3';
                    expect(actual).toEqual({
                        id: source.id,
                        state: 'open',
                        title: source.title[locale],
                        icon: source.icon,
                        question: source.question[locale],
                        clues: snapshot.clues.map(id => {
                            const clue = source.clues.find(
                                candidate => candidate.id === id
                            );
                            if (!clue)
                                throw new Error(`compiled clue ${id} missing`);
                            return {
                                id,
                                text: clue.text[locale],
                                act: translations.reader.actLabel.replace(
                                    '{n}',
                                    actNumber
                                ),
                            };
                        }),
                        clueCount: source.clues.length,
                    });
                    expect('answer' in actual).toBe(false);
                }
            }
        }
    });
});
