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
import type { StoryProgress } from '../story-progress-store';
import type { CharacterNotesLivePosition } from '../character-notes';
import { selectMysteryNotes } from '../mystery-notes';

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

    it('stays undiscovered for events in a visited-but-unfinished non-active scene', () => {
        const story = notes(
            [mystery()],
            [event('mirror', 'b1_act3', 0, 'open')]
        );

        const hidden = select(
            story,
            progress({
                sceneId: 'act1',
                dialogueIndex: 0,
                visited: ['act1', 'act2', 'b1_act3'],
            })
        );
        expect(view(hidden, 'mirror')).toEqual({
            id: 'mirror',
            state: 'undiscovered',
        });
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
        expect(untouched.total).toBe(1);
        expect(view(untouched, 'long_tunnel')).toEqual({
            id: 'long_tunnel',
            state: 'undiscovered',
        });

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
    });
});
