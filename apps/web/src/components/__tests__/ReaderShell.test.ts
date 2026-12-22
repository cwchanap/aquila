// @vitest-environment jsdom
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import {
    render,
    screen,
    waitFor,
    fireEvent,
    within,
} from '@testing-library/svelte';
import { tick } from 'svelte';
import '@testing-library/jest-dom';
import type { DialogueEntry, StoryFlowConfig } from '@aquila/stories';
import {
    StoryLoadError,
    hasStoryNotes,
    loadStoryNotes,
} from '@aquila/stories/async';
import {
    AssetResolverError,
    type AssetResolver,
    type AssetResolverSource,
    type ValidatedAssetRelease,
} from '@aquila/stories/runtime-assets';
import {
    VisualStateController,
    type RuntimeReleaseIdentity,
    type VisualReaderRuntime,
} from '@/lib/visual-assets';
import { createBgmPlayer as createDefaultBgmPlayer } from '@/lib/audio/bgm-player';
import { createSfxPlayer as createDefaultSfxPlayer } from '@/lib/audio/sfx-player';
import { createVoicePlayer as createRealVoicePlayer } from '@/lib/audio/voice-player';
import type {
    AudioCueResolution,
    AudioReaderRuntime,
} from '@/lib/audio/audio-runtime';
import { READER_MODE_KEY } from '@/lib/reader-mode';
import { READER_SECOND_LANGUAGE_KEY } from '@/lib/reader-second-language';
import { READER_FURIGANA_KEY } from '@/lib/reader-furigana';
import { READER_TYPING_SPEED_KEY } from '@/lib/reader-typing-speed';

const { mockGetTranslations, mockSupportsVisualMode } = vi.hoisted(() => ({
    mockSupportsVisualMode: vi.fn(() => true),
    mockGetTranslations: vi.fn((locale: string) => ({
        notes: {
            title: 'Notes',
            charactersTab: 'Characters',
            mysteriesTab: 'Mysteries',
            loading: 'Loading notes…',
            error: 'Notes could not be loaded.',
            unknown: 'Unknown character',
            nameUnknown: 'Name ???',
            unmetLabel: '?',
            facts: 'Notes',
            met: 'Characters met: {count}',
            back: 'Back',
            close: 'Close',
            select: 'Select a character',
            locked: 'Locked note',
            tagline: 'People met',
            mysteries: 'Mysteries found: {count}',
            unknownMystery: 'Undiscovered mystery',
            selectMystery: 'Select a mystery',
            clues: 'Clues',
            answer: 'Answer',
            answerLocked: 'Not yet revealed',
            solved: 'Solved',
            new: 'New',
            unread: 'Unread notes',
            newNotes: { one: '1 new note', other: '{count} new notes' },
            view: 'View',
            dismiss: 'Dismiss',
            newNote: 'New note',
        },
        reader: {
            unknown: 'Unknown',
            continue: 'Continue',
            choose: 'Choose',
            nextScene: 'Next Scene',
            complete: 'Complete',
            endOfStory: 'End of story!',
            bookmark: 'Bookmark',
            pageDisplay: '{current} / {total}',
            actPanel: 'Acts',
            actLabel: 'Act {n}',
            actFinal: 'Final',
            actEpilogue: 'Epilogue',
            actRangeLabel: 'Acts {first}–{last}',
            chapterLabel: 'Chapter {n}',
            openActsPanel: 'Open acts panel',
            closeActsPanel: 'Close acts panel',
            historyTitle: 'History',
            openMenu: 'Open menu',
            closeMenu: 'Close menu',
            closeEnding: 'Close ending',
            viewAllEndings: 'View all endings',
            endingFoundCount: 'Ending {found} of {total} found',
            openHistory: 'Open history',
            closeHistory: 'Close history',
            dialogueBodyLabel: 'Dialogue content',
            tapToContinue: 'Tap to continue',
            lineProgress: 'Line {current} of {total}',
            previousLine: 'Previous line',
            loadingStory: 'Loading story',
            storyLoadFailed: 'Story failed to load',
            unknownStory: 'Unknown story',
            unsupportedLocale: 'Unsupported locale',
            backToStories: 'Back to stories',
            retry: 'Retry',
            readerMode: 'Reader mode',
            textMode: 'Text',
            visualNovelMode: 'Visual Novel',
            openSettings: 'Open reader settings',
            settingsTitle: 'Reader settings',
            closeSettings: 'Close reader settings',
            soundEffects: 'Sound effects',
            soundEffectsOn: 'On',
            soundEffectsOff: 'Off',
            backgroundMusic: 'Background Music',
            backgroundMusicOn: 'On',
            backgroundMusicOff: 'Off',
            voice: 'Voice',
            voiceOn: 'On',
            voiceOff: 'Off',
            replayVoice: 'Play voice',
            visualStaleRelease: 'Using previously validated visuals',
            visualAssetFallback: 'Some visuals are unavailable',
            visualUnavailable: 'Visuals are unavailable',
            secondLanguage: 'Second language',
            secondLanguageOff: 'Off',
            secondLanguageUnavailable: 'Not available for this story',
            readingSettings: 'Reading settings',
            typingSpeed: 'Typing speed',
            typingSpeedInstant: 'Instant',
            typingSpeedFast: 'Fast',
            typingSpeedNormal: 'Normal',
            revealText: 'Reveal text',
            furigana: 'Furigana',
            furiganaOn: 'On',
            furiganaOff: 'Off',
            crossroads: {
                back: 'Back to the last line',
                route: 'Route {letter}',
                keyHint: 'Press {key}',
            },
            storyMap: {
                title: 'Story map',
                open: 'Open story map',
                close: 'Close story map',
                locateCurrent: 'Locate current position',
                currentPosition: 'Current position',
                youAreHere: 'You are here',
                legend: 'Story map legend',
                yourRoute: 'Your route',
                explored: 'Explored',
                ending: 'Ending',
                jumpToDecision: 'Jump to this decision',
                jumpToEnding: 'Read this ending again',
                statsActs: { one: '{n} act', other: '{n} acts' },
                statsDecisions: {
                    one: '{n} decision',
                    other: '{n} decisions',
                },
                statsEndings: { one: '{n} ending', other: '{n} endings' },
                statsActsLabel: 'Acts',
                statsDecisionsLabel: 'Decisions',
                statsEndingsLabel: 'Endings',
                expandRun: 'Expand {label}',
                collapseRun: 'Collapse {label}',
                decision: 'Decision',
                options: { one: '{n} option', other: '{n} options' },
                unreadLabel: 'Not read yet',
                endingLabel: 'Ending {label}',
                withBranch: '{label} — {branch}',
                currentNode: '{position}: {label}',
                decisionNode: '{decision} · {options}',
                jumpTo: 'Jump to {label}',
            },
        },
        stories: { elevatorGame: 'The Elevator Game' },
        characterNames: { narrator: 'Narrator' },
        common: {
            backToHome: '← Back to Home',
            backToHomeLabel: 'Back to Home',
        },
        languages: { english: 'English', chinese: '中文', japanese: '日本語' },
        locale,
    })),
}));

vi.mock('@aquila/stories/translations', async importOriginal => ({
    ...(await importOriginal<typeof import('@aquila/stories/translations')>()),
    getTranslations: mockGetTranslations,
}));

vi.mock('@aquila/stories/async', async importOriginal => {
    const mod = await importOriginal<typeof import('@aquila/stories/async')>();
    asyncActuals.hasStoryNotes = mod.hasStoryNotes;
    asyncActuals.loadStoryNotes = mod.loadStoryNotes;
    return {
        ...mod,
        supportsVisualMode: mockSupportsVisualMode,
        loadStoryNotes: vi.fn(mod.loadStoryNotes),
        hasStoryNotes: vi.fn(mod.hasStoryNotes),
    };
});

import ReaderShell from '../ReaderShell.svelte';
import { readerState } from '@/lib/reader-state.svelte';
import { getNoteNotifications } from '@/lib/note-notifications-store.svelte';
import { NOTE_NOTIFICATIONS_KEY } from '@/lib/note-notifications';

// Holds the real async implementations so tests can stub the mocks and
// restore them afterwards.
const asyncActuals = vi.hoisted(() => ({
    hasStoryNotes: null as null | ((storyId: string) => boolean),
    loadStoryNotes: null as null | ((storyId: string) => Promise<unknown>),
}));

const mockDialogue: DialogueEntry[] = [
    { characterId: 'narrator', dialogue: 'First dialogue line.' },
    { characterId: 'narrator', dialogue: 'Second dialogue line.' },
    { characterId: 'narrator', dialogue: 'Third dialogue line.' },
];

const sfxDialogue: DialogueEntry[] = [
    { characterId: 'narrator', dialogue: 'Silent first line.' },
    {
        characterId: 'narrator',
        dialogue: 'Door opens on the second line.',
        sfx: 'door-open',
    },
];

const sfxDialogueWithReturn: DialogueEntry[] = [
    ...sfxDialogue,
    { characterId: 'narrator', dialogue: 'Silent third line.' },
];

const bgmDialogue: DialogueEntry[] = [
    {
        characterId: 'narrator',
        dialogue: 'Dawn starts here.',
        bgm: 'dawn-apartment',
    },
    { characterId: 'narrator', dialogue: 'Dawn continues.' },
    {
        characterId: 'narrator',
        dialogue: 'Tension begins.',
        bgm: 'tension-pulse',
    },
    { characterId: 'narrator', dialogue: 'Silence follows.', bgm: null },
    { characterId: 'narrator', dialogue: 'Silence continues.' },
];

const flow = {
    start: 'act1',
    nodes: [{ kind: 'scene', id: 'act1', sceneId: 'act1', next: null }],
} as unknown as StoryFlowConfig;

const jumpFlow = {
    start: 'act1',
    nodes: [
        { kind: 'scene', id: 'act1', sceneId: 'act1', next: 'act2' },
        { kind: 'scene', id: 'act2', sceneId: 'act2', next: null },
    ],
} as unknown as StoryFlowConfig;

const jumpPassedFlow = {
    start: 'act1',
    nodes: [
        { kind: 'scene', id: 'act1', sceneId: 'act1', next: 'act2' },
        { kind: 'scene', id: 'act2', sceneId: 'act2', next: 'act3' },
        { kind: 'scene', id: 'act3', sceneId: 'act3', next: null },
    ],
} as unknown as StoryFlowConfig;

const bgmFlow = {
    start: 'act1',
    nodes: [
        { kind: 'scene', id: 'act1', sceneId: 'act1', next: 'act2' },
        { kind: 'scene', id: 'act2', sceneId: 'act2', next: 'act3' },
        { kind: 'scene', id: 'act3', sceneId: 'act3', next: null },
    ],
} as unknown as StoryFlowConfig;

const branchFlow = {
    start: 'act1',
    nodes: [
        { kind: 'scene', id: 'act1', sceneId: 'act1', next: 'act2' },
        { kind: 'scene', id: 'act2', sceneId: 'act2', next: 'choice:c1' },
        {
            kind: 'choice',
            id: 'choice:c1',
            choiceId: 'c1',
            nextByOption: { b1a: 'b1a_act3', b1b: 'b1b_act3' },
        },
        { kind: 'scene', id: 'b1a_act3', sceneId: 'b1a_act3', next: null },
        { kind: 'scene', id: 'b1b_act3', sceneId: 'b1b_act3', next: null },
    ],
} as unknown as StoryFlowConfig;

const branchChoices = {
    c1: {
        prompt: 'Which fork?',
        options: [
            { id: 'b1a', nextScene: 'b1a_act3', label: 'Left path' },
            { id: 'b1b', nextScene: 'b1b_act3', label: 'Right path' },
        ],
    },
};

const deepBranchFlow = {
    start: 'act1',
    nodes: [
        { kind: 'scene', id: 'act1', sceneId: 'act1', next: 'act2' },
        { kind: 'scene', id: 'act2', sceneId: 'act2', next: 'choice:c1' },
        {
            kind: 'choice',
            id: 'choice:c1',
            choiceId: 'c1',
            nextByOption: { b1a: 'b1a_act3', b1b: 'b1b_act3' },
        },
        { kind: 'scene', id: 'b1a_act3', sceneId: 'b1a_act3', next: null },
        {
            kind: 'scene',
            id: 'b1b_act3',
            sceneId: 'b1b_act3',
            next: 'b1b_act4',
        },
        { kind: 'scene', id: 'b1b_act4', sceneId: 'b1b_act4', next: null },
    ],
} as unknown as StoryFlowConfig;

// elevator_game's authored endings are b1a_act4/b1b_act4; the choice keeps
// the story map available so the dialog shows all three existing buttons.
const listedEndingFlow = {
    start: 'act1',
    nodes: [
        { kind: 'scene', id: 'act1', sceneId: 'act1', next: 'act2' },
        { kind: 'scene', id: 'act2', sceneId: 'act2', next: 'choice:c1' },
        {
            kind: 'choice',
            id: 'choice:c1',
            choiceId: 'c1',
            nextByOption: { b1a: 'b1a_act4', b1b: 'b1b_act4' },
        },
        { kind: 'scene', id: 'b1a_act4', sceneId: 'b1a_act4', next: null },
        { kind: 'scene', id: 'b1b_act4', sceneId: 'b1b_act4', next: null },
    ],
} as unknown as StoryFlowConfig;

const listedEndingChoices = {
    c1: {
        prompt: 'Which floor?',
        options: [
            { id: 'b1a', nextScene: 'b1a_act4', label: 'Stay inside' },
            { id: 'b1b', nextScene: 'b1b_act4', label: 'Go home' },
        ],
    },
};

function mapProgress(
    visited: string[],
    endings: string[] = [],
    dialogueIndex = 0
) {
    return {
        sceneId: visited[visited.length - 1] ?? 'act1',
        dialogueIndex,
        updatedAt: 0,
        finished: false,
        endings,
        visited,
    };
}

const FIXTURE_RELEASE_ID = 'sha256-fixed-release';
const FIXTURE_MANIFEST_SHA256 =
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const previewAssetSource: AssetResolverSource = {
    environment: 'preview',
    storyId: 'the_seventh_mirror',
    baseUrl: 'https://assets.example/',
    target: { kind: 'preview', previewId: 'hpa-233' },
};

function readyRelease(): ValidatedAssetRelease {
    return {
        pointer: {
            releaseId: FIXTURE_RELEASE_ID,
            manifestSha256: FIXTURE_MANIFEST_SHA256,
        },
        manifest: {},
        validatedAt: '2026-07-26T00:00:00.000Z',
        source: 'network',
    } as ValidatedAssetRelease;
}

function createRuntimeHarness(
    options: {
        loadRelease?: () => Promise<ValidatedAssetRelease>;
        source?: AssetResolverSource;
    } = {}
): {
    runtime: VisualReaderRuntime;
    softRevalidate: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
    subscribe: ReturnType<typeof vi.spyOn>;
} {
    const source: AssetResolverSource = options.source ?? {
        environment: 'local',
        storyId: 'the_seventh_mirror',
        baseUrl: 'http://localhost:5090/assets/',
        target: { kind: 'preview', previewId: 'hpa-228-local' },
    };
    const resolver: AssetResolver = {
        source,
        loadActiveRelease: vi.fn(
            options.loadRelease ??
                (async () => {
                    throw new AssetResolverError(
                        'unavailable',
                        'No visual release in this component test'
                    );
                })
        ),
        resolve: vi.fn(() => {
            throw new Error('resolve is unreachable without an active release');
        }),
        prefetchNextEdge: vi.fn(async request => ({
            requested: request.assets.length,
            cached: 0,
            failed: [],
        })),
        clear: vi.fn(),
    };
    const cache = {
        load: vi.fn(async () => {
            throw new Error('load is unreachable without an active release');
        }),
        prefetch: vi.fn(async () => {}),
        setProtectedKeys: vi.fn(),
    };
    const controller = new VisualStateController({
        resolver,
        source,
        cache,
        getSceneDialogue: () => null,
    });
    const subscribe = vi.spyOn(controller, 'subscribe');
    const softRevalidate = vi.fn(async () => {});
    const dispose = vi.fn(async () => {
        controller.dispose();
    });
    return {
        runtime: {
            controller,
            softRevalidate,
            dispose,
            resolvePortraitUrl: () => null,
        },
        softRevalidate,
        dispose,
        subscribe,
    };
}

function createSfxHarness() {
    return {
        player: {
            play: vi.fn(),
            stop: vi.fn(),
            dispose: vi.fn(),
        },
    };
}

function createBgmHarness() {
    return {
        player: {
            play: vi.fn(),
            stop: vi.fn(),
            dispose: vi.fn(),
        },
    };
}

const AUDIO_RELEASE_IDENTITY: RuntimeReleaseIdentity = {
    assetEnvironment: 'preview',
    previewId: 'hpa-610',
    releaseId: 'sha256-audio-release',
    manifestSha256:
        'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
};

function deferred<T>(): {
    promise: Promise<T>;
    resolve: (value: T) => void;
} {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(value => {
        resolve = value;
    });
    return { promise, resolve };
}

function createAudioRuntimeHarness(
    loadRelease: Promise<RuntimeReleaseIdentity | null> = Promise.resolve(
        AUDIO_RELEASE_IDENTITY
    )
): {
    runtime: AudioReaderRuntime;
    loadActiveRelease: ReturnType<typeof vi.fn>;
    softRevalidate: ReturnType<typeof vi.fn>;
    resolve: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
} {
    const loadActiveRelease = vi.fn(() => loadRelease);
    const softRevalidate = vi.fn(async () => AUDIO_RELEASE_IDENTITY);
    const resolve = vi.fn(
        (type: 'sfx' | 'bgm', key: string): AudioCueResolution => ({
            status: 'resolved',
            url: `https://audio.example/${type}/${key}.mp3`,
            asset: null,
        })
    );
    const dispose = vi.fn();
    return {
        runtime: {
            loadActiveRelease,
            softRevalidate,
            resolve,
            dispose,
        },
        loadActiveRelease,
        softRevalidate,
        resolve,
        dispose,
    };
}

type FakeAudio = {
    src: string;
    play: ReturnType<typeof vi.fn>;
    pause: ReturnType<typeof vi.fn>;
    currentTime: number;
    loop: boolean;
};

function fakeAudio(src: string): FakeAudio {
    return {
        src,
        play: vi.fn(() => Promise.resolve()),
        pause: vi.fn(),
        currentTime: 0,
        loop: false,
    };
}

const originalMatchMedia = window.matchMedia;

function createMockMql(media: string, initial: boolean) {
    let listeners: Array<(e: { matches: boolean }) => void> = [];
    const mql = {
        matches: initial,
        media,
        onchange: null,
        addEventListener: (_: string, cb: (e: { matches: boolean }) => void) =>
            listeners.push(cb),
        removeEventListener: (
            _: string,
            cb: (e: { matches: boolean }) => void
        ) => {
            listeners = listeners.filter(l => l !== cb);
        },
        addListener: (cb: (e: { matches: boolean }) => void) =>
            listeners.push(cb),
        removeListener: (cb: (e: { matches: boolean }) => void) => {
            listeners = listeners.filter(l => l !== cb);
        },
        dispatchEvent: () => true,
    };
    return {
        mql,
        setMatches(v: boolean) {
            mql.matches = v;
            listeners.forEach(l => l({ matches: v }));
        },
        listenerCount: () => listeners.length,
    };
}

function stubMatchMedia(initial: boolean, reducedMotion = false) {
    const mobile = createMockMql('(max-width: 1023px)', initial);
    const motion = createMockMql(
        '(prefers-reduced-motion: reduce)',
        reducedMotion
    );
    Object.defineProperty(window, 'matchMedia', {
        value: vi.fn((query: string) =>
            query.includes('reduced-motion') ? motion.mql : mobile.mql
        ),
        writable: true,
        configurable: true,
    });
    return {
        setMatches: mobile.setMatches,
        setReducedMotion: motion.setMatches,
        motionListenerCount: motion.listenerCount,
    };
}

let restoreResizeObserver: (() => void) | null = null;

afterEach(() => {
    Object.defineProperty(window, 'matchMedia', {
        value: originalMatchMedia,
        writable: true,
        configurable: true,
    });
    // A test that fails before unmounting must not leave
    // window.ResizeObserver patched for the remaining tests.
    restoreResizeObserver?.();
});

/** Controllable ResizeObserver double installed at the window boundary
 *  (jsdom ships none): instances and callbacks are captured so tests can
 *  deliver measurements manually. */
function installResizeObserver() {
    const browser = window as unknown as Record<string, unknown>;
    const original = browser.ResizeObserver;
    const instances: {
        observe: ReturnType<typeof vi.fn>;
        unobserve: ReturnType<typeof vi.fn>;
        disconnect: ReturnType<typeof vi.fn>;
        callback: VoidFunction;
    }[] = [];
    class TestResizeObserver {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
        callback: VoidFunction;
        constructor(callback: VoidFunction) {
            this.callback = callback;
            instances.push(this);
        }
    }
    browser.ResizeObserver = TestResizeObserver;
    restoreResizeObserver = () => {
        if (original === undefined) delete browser.ResizeObserver;
        else browser.ResizeObserver = original;
        restoreResizeObserver = null;
    };
    return {
        instances,
        /** The captured observer whose observe() saw exactly `target`. */
        observing(target: Element) {
            return instances.find(instance =>
                instance.observe.mock.calls.some(
                    ([observed]) => observed === target
                )
            );
        },
        restore() {
            restoreResizeObserver?.();
        },
    };
}

/** Stub one element's viewport geometry (jsdom reports all zeros). */
function stubRect(el: Element, rect: Partial<DOMRect>) {
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        toJSON: () => ({}),
        ...rect,
    } as DOMRect);
}

async function chooseReaderMode(mode: 'Text' | 'Visual Novel'): Promise<void> {
    await fireEvent.click(
        screen.getByRole('button', { name: 'Open reader settings' })
    );
    await fireEvent.click(screen.getByRole('button', { name: mode }));
}

function renderVisualWithBgm(
    bgm: ReturnType<typeof createBgmHarness>,
    overrides: Record<string, unknown> = {}
): ReturnType<typeof render> {
    localStorage.setItem(READER_MODE_KEY, 'visual');
    return render(ReaderShell, {
        props: {
            createBgmPlayer: () => bgm.player,
            createVisualRuntime: () => createRuntimeHarness().runtime,
            ...overrides,
        },
    });
}

describe('ReaderShell', () => {
    // The global beforeEach in test-setup.ts resets readerState; seed the
    // store here so the bridge derives non-empty dialogue/locale.
    beforeEach(() => {
        localStorage.clear();
        readerState.dialogue = mockDialogue;
        readerState.storyId = 'the_seventh_mirror';
        readerState.currentSceneId = 'act1';
        readerState.locale = 'en';
        readerState.activeFlow = flow;
        readerState.hasActivePayload = true;
        readerState.loadStatus = 'ready';
    });
    afterEach(() => {
        vi.clearAllMocks();
        for (const [mock, actual] of [
            [loadStoryNotes, asyncActuals.loadStoryNotes],
            [hasStoryNotes, asyncActuals.hasStoryNotes],
        ] as const) {
            vi.mocked(mock).mockReset();
            if (actual) vi.mocked(mock).mockImplementation(actual as never);
        }
        vi.unstubAllEnvs();
    });

    it('opens notes without remounting the reader and restores focus on Escape', async () => {
        stubMatchMedia(false);
        readerState.storyId = 'train_adventure';
        const snapshot = vi.fn(() => null);
        const createVisualRuntime = vi.fn(() => null);
        render(ReaderShell, {
            props: {
                getCurrentStoryProgressSnapshot: snapshot,
                createVisualRuntime,
            },
        });
        const reader = screen.getByTestId('reader-ready');
        const trigger = document.getElementById(
            'reader-notes-trigger'
        ) as HTMLButtonElement;
        expect(trigger).toBeInTheDocument();
        const silentSeq = readerState.silentPositionSeq;
        snapshot.mockClear();
        await fireEvent.click(trigger);
        expect(readerState.silentPositionSeq).toBe(silentSeq);
        expect(snapshot).toHaveBeenCalledTimes(1);
        expect(
            screen.getByRole('dialog', { name: 'Notes' })
        ).toBeInTheDocument();
        expect(
            within(screen.getByRole('dialog', { name: 'Notes' })).getByRole(
                'button',
                { name: 'Close' }
            )
        ).toBeInTheDocument();
        expect(reader).toHaveAttribute('inert');
        await fireEvent.keyDown(window, { key: 'Escape' });
        await tick();
        expect(
            screen.queryByRole('dialog', { name: 'Notes' })
        ).not.toBeInTheDocument();
        expect(screen.getByTestId('reader-ready')).toBe(reader);
        expect(trigger).toHaveFocus();
        expect(createVisualRuntime).not.toHaveBeenCalled();
    });

    it('shows the notes error state when the notes load fails', async () => {
        stubMatchMedia(false);
        readerState.storyId = 'train_adventure';
        vi.mocked(loadStoryNotes).mockRejectedValueOnce(
            new StoryLoadError('load-failed', 'boom')
        );
        render(ReaderShell);
        await fireEvent.click(document.getElementById('reader-notes-trigger')!);
        expect(
            await screen.findByText('Notes could not be loaded.')
        ).toBeInTheDocument();
        expect(screen.getByRole('alert')).toBeInTheDocument();
    });

    it('retries a failed notes load on the next ready activation without an explicit open', async () => {
        stubMatchMedia(false);
        readerState.storyId = 'train_adventure';
        // Warm payload for the retry to resolve with; the eager load's own
        // call is the next one and fails.
        const payload = await loadStoryNotes('train_adventure');
        const callsBefore = vi.mocked(loadStoryNotes).mock.calls.length;
        vi.mocked(loadStoryNotes).mockRejectedValueOnce(
            new StoryLoadError('load-failed', 'boom')
        );
        render(ReaderShell);
        await tick();
        await Promise.resolve();
        await tick();
        // The eager activation attempt failed; the error is keyed to this
        // activation's silent sequence.
        expect(vi.mocked(loadStoryNotes).mock.calls.length).toBe(
            callsBefore + 1
        );
        vi.mocked(loadStoryNotes).mockResolvedValueOnce(payload);

        // A same-story ready activation (successful applySession bumping the
        // silent sequence) must retry the failed load on its own — the plan
        // demands retry on the next ready activation, not only on open.
        readerState.silentPositionSeq += 1;
        await tick();
        await Promise.resolve();
        await tick();
        expect(vi.mocked(loadStoryNotes).mock.calls.length).toBe(
            callsBefore + 2
        );
    });

    it('keys a notes-load failure to the activation that started the request', async () => {
        stubMatchMedia(false);
        readerState.storyId = 'train_adventure';
        let rejectRequest!: (reason: unknown) => void;
        const pending = new Promise<never>((_, reject) => {
            rejectRequest = reject;
        });
        vi.mocked(loadStoryNotes).mockImplementationOnce(() => pending);
        const callsBefore = vi.mocked(loadStoryNotes).mock.calls.length;
        render(ReaderShell);
        await tick();
        await Promise.resolve();
        expect(vi.mocked(loadStoryNotes).mock.calls.length).toBe(
            callsBefore + 1
        );

        // The activation changes while the original request is in flight,
        // and the request settles in the same batch. Keying the failure to
        // the already-updated sequence would suppress this activation's retry.
        rejectRequest(new Error('boom'));
        readerState.silentPositionSeq += 1;
        await tick();
        await Promise.resolve();
        await tick();
        expect(vi.mocked(loadStoryNotes).mock.calls.length).toBe(
            callsBefore + 2
        );
    });

    it('closes the notes sheet when the scrim is clicked', async () => {
        stubMatchMedia(false);
        readerState.storyId = 'train_adventure';
        render(ReaderShell);
        await fireEvent.click(document.getElementById('reader-notes-trigger')!);
        expect(
            screen.getByRole('dialog', { name: 'Notes' })
        ).toBeInTheDocument();
        await fireEvent.click(screen.getByTestId('notes-scrim'));
        expect(
            screen.queryByRole('dialog', { name: 'Notes' })
        ).not.toBeInTheDocument();
    });

    it('moves focus to the notes dialog container instead of Close when a click leaves focus on the body', async () => {
        stubMatchMedia(false);
        readerState.storyId = 'train_adventure';
        render(ReaderShell);
        await fireEvent.click(document.getElementById('reader-notes-trigger')!);
        await tick();
        const sheet = screen.getByRole('dialog', { name: 'Notes' });
        expect(sheet).toHaveAttribute('tabindex', '-1');
        (document.activeElement as HTMLElement | null)?.blur?.();
        expect(document.activeElement).toBe(document.body);
        await fireEvent.click(sheet);
        expect(document.activeElement).toBe(sheet);
        await fireEvent.keyDown(sheet, { key: 'Enter' });
        await fireEvent.keyDown(sheet, { key: ' ' });
        expect(screen.getByRole('dialog', { name: 'Notes' })).toBe(sheet);
    });

    it('uses the mobile chrome and lets the native detail consume the first Escape', async () => {
        stubMatchMedia(true);
        readerState.storyId = 'train_adventure';
        await loadStoryNotes('train_adventure');
        Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
            configurable: true,
            value() {
                this.setAttribute('open', '');
            },
        });
        Object.defineProperty(HTMLDialogElement.prototype, 'close', {
            configurable: true,
            value() {
                this.removeAttribute('open');
            },
        });
        const view = render(ReaderShell);
        try {
            expect(document.getElementById('reader-notes-trigger')).toBeNull();
            await fireEvent.click(
                document.getElementById('mobile-reader-menu-trigger')!
            );
            await fireEvent.click(
                screen.getByRole('button', { name: 'Notes' })
            );
            await tick();
            await Promise.resolve();
            await tick();
            const outer = screen.getByRole('dialog', { name: 'Notes' });
            const cast = within(outer).getByRole('region', {
                name: 'Characters',
            });
            await fireEvent.click(within(cast).getAllByRole('button')[0]);
            const inner = screen
                .getAllByRole('dialog')
                .find(dialog => dialog !== outer)!;
            const escape = new KeyboardEvent('keydown', {
                key: 'Escape',
                bubbles: true,
                cancelable: true,
            });
            expect(inner.dispatchEvent(escape)).toBe(true);
            expect(escape.defaultPrevented).toBe(false);
            expect(outer).toBeInTheDocument();
            await fireEvent(inner, new Event('cancel', { cancelable: true }));
            expect(inner).not.toBeInTheDocument();
            await fireEvent.keyDown(window, { key: 'Escape' });
            await tick();
            expect(outer).not.toBeInTheDocument();
            expect(
                document.getElementById('mobile-reader-menu-trigger')
            ).toHaveFocus();
        } finally {
            view.unmount();
            delete (HTMLDialogElement.prototype as Partial<HTMLDialogElement>)
                .showModal;
            delete (HTMLDialogElement.prototype as Partial<HTMLDialogElement>)
                .close;
        }
    });

    it('keeps the reader and BGM alive through toast View and Notes Close', async () => {
        stubMatchMedia(false);
        localStorage.setItem(READER_MODE_KEY, 'visual');
        readerState.storyId = 'train_adventure';
        readerState.currentSceneId = 'act1';
        readerState.dialogueIndex = 4;
        readerState.dialogue = Array.from({ length: 30 }, (_, index) => ({
            characterId: 'narrator',
            dialogue: 'Line',
            ...(index === 4 ? { bgm: 'dawn-apartment' } : {}),
            ...(index === 6 ? { bgm: 'night-walk' } : {}),
        }));
        getNoteNotifications().announced.clear();
        getNoteNotifications().opened.clear();
        localStorage.removeItem(NOTE_NOTIFICATIONS_KEY);
        const visual = createRuntimeHarness();
        const audio = createAudioRuntimeHarness();
        const bgm = createBgmHarness();
        const sfx = createSfxHarness();
        const voice = {
            load: vi.fn(async () => true),
            play: vi.fn(),
            has: vi.fn(() => false),
            resume: vi.fn(),
            stop: vi.fn(),
            dispose: vi.fn(),
        };
        const onIndexChange = vi.fn();
        // The factories are the shell's real audio-controller seam: wrap
        // them to catch a recreation across View/Close (a remount would
        // rebuild the players, dropping playback state).
        const createBgmPlayer = vi.fn(() => bgm.player);
        const createVoicePlayer = vi.fn(() => voice);
        const rendered = render(ReaderShell, {
            props: {
                createVisualRuntime: () => visual.runtime,
                createAudioRuntime: () => audio.runtime,
                createBgmPlayer,
                createSfxPlayer: () => sfx.player,
                createVoicePlayer,
                getCurrentStoryProgressSnapshot: () =>
                    mapProgress(['act1'], [], readerState.dialogueIndex),
                onIndexChange,
            },
        });
        await tick();
        await Promise.resolve();
        const reader = screen.getByTestId('reader-ready');
        await fireEvent.pointerDown(reader);
        expect(bgm.player.play).toHaveBeenCalledOnce();
        expect(bgm.player.play).toHaveBeenCalledWith('dawn-apartment');
        bgm.player.play.mockClear();
        bgm.player.stop.mockClear();

        await loadStoryNotes('train_adventure');
        await tick();
        await Promise.resolve();
        await tick();
        readerState.dialogueIndex = 5;
        await tick();
        expect(screen.getByTestId('note-toast')).toBeInTheDocument();
        await fireEvent.click(screen.getByRole('button', { name: 'View' }));
        await tick();
        expect(
            screen.getByRole('dialog', { name: 'Notes' })
        ).toBeInTheDocument();
        await fireEvent.keyDown(window, { key: 'Escape' });
        await tick();
        expect(
            screen.queryByRole('dialog', { name: 'Notes' })
        ).not.toBeInTheDocument();

        expect(screen.getByTestId('reader-ready')).toBe(reader);
        expect(onIndexChange).not.toHaveBeenCalled();
        expect(visual.dispose).not.toHaveBeenCalled();
        expect(audio.dispose).not.toHaveBeenCalled();
        expect(bgm.player.play).not.toHaveBeenCalled();
        expect(bgm.player.stop).not.toHaveBeenCalled();
        expect(bgm.player.dispose).not.toHaveBeenCalled();
        expect(voice.stop).not.toHaveBeenCalled();
        expect(voice.dispose).not.toHaveBeenCalled();
        expect(sfx.player.stop).not.toHaveBeenCalled();
        // Same controllers: View/Close must not recreate the players.
        expect(createBgmPlayer).toHaveBeenCalledOnce();
        expect(createVoicePlayer).toHaveBeenCalledOnce();

        // Negative control for the whole seam: a genuine cue change (the
        // next line carries its own bgm) must move play — proving the
        // no-replay assertion above would catch a View/Close replay — and
        // unmount must dispose — proving the lifecycle assertions are live.
        readerState.dialogueIndex = 6;
        await tick();
        await Promise.resolve();
        expect(bgm.player.play).toHaveBeenCalledWith('night-walk');
        rendered.unmount();
        await tick();
        expect(bgm.player.dispose).toHaveBeenCalledOnce();
        expect(voice.dispose).toHaveBeenCalledOnce();
    });

    it('upgrades safe met portraits when the visual release becomes available', async () => {
        stubMatchMedia(false);
        localStorage.setItem(READER_MODE_KEY, 'visual');
        readerState.storyId = 'train_adventure';
        readerState.dialogue = Array.from({ length: 12 }, () => ({
            dialogue: 'Line',
        }));
        readerState.dialogueIndex = 8;
        await loadStoryNotes('train_adventure');
        const visual = createRuntimeHarness();
        let portrait: string | null = null;
        visual.runtime.resolvePortraitUrl = () => portrait;
        render(ReaderShell, {
            props: {
                createVisualRuntime: () => visual.runtime,
                createAudioRuntime: () => null,
            },
        });
        await tick();
        await fireEvent.click(document.getElementById('reader-notes-trigger')!);
        await tick();
        await Promise.resolve();
        await tick();
        const sheet = screen.getByRole('dialog', { name: 'Notes' });
        expect(
            within(sheet).getByText('Loudmouth Student')
        ).toBeInTheDocument();
        expect(sheet.querySelector('img')).toBeNull();
        portrait = 'https://assets.example/vn/objects/opaque.webp';
        (
            visual.runtime.controller as unknown as {
                publish: (snapshot: object) => void;
            }
        ).publish({
            releaseIdentity: {
                assetEnvironment: 'production',
                previewId: null,
                releaseId: 'release',
                manifestSha256: 'hash',
            },
        });
        await tick();
        expect(sheet.querySelector('img')).toHaveAttribute('src', portrait);
    });

    it('refreshes the snapshot on each open and respects the live line boundary', async () => {
        stubMatchMedia(false);
        readerState.storyId = 'train_adventure';
        readerState.dialogue = Array.from({ length: 12 }, () => ({
            dialogue: 'Line',
        }));
        readerState.dialogueIndex = 4;
        await loadStoryNotes('train_adventure');
        const snapshot = vi.fn(() => null);
        render(ReaderShell, {
            props: { getCurrentStoryProgressSnapshot: snapshot },
        });
        await tick();
        snapshot.mockClear();
        const trigger = document.getElementById('reader-notes-trigger')!;
        await fireEvent.click(trigger);
        await tick();
        await Promise.resolve();
        await tick();
        expect(screen.queryByText('Twenty-eight.')).toBeNull();
        await fireEvent.keyDown(window, { key: 'Escape' });
        readerState.dialogueIndex = 5;
        await tick();
        await fireEvent.click(trigger);
        expect(screen.getByText('Twenty-eight.')).toBeInTheDocument();
        expect(snapshot).toHaveBeenCalledTimes(2);
    });

    describe('note notifications', () => {
        // The notification store is a module singleton whose in-memory sets
        // survive localStorage.clear(); reset both halves per test.
        function resetNoteNotifications(): void {
            const store = getNoteNotifications();
            store.announced.clear();
            store.opened.clear();
            localStorage.removeItem(NOTE_NOTIFICATIONS_KEY);
        }

        function seedReader(
            options: {
                sceneId?: string;
                dialogueIndex?: number;
                visited?: string[];
                lineCount?: number;
            } = {}
        ) {
            readerState.storyId = 'train_adventure';
            readerState.currentSceneId = options.sceneId ?? 'act1';
            readerState.dialogueIndex = options.dialogueIndex ?? 4;
            readerState.dialogue = Array.from(
                { length: options.lineCount ?? 30 },
                () => ({ dialogue: 'Line' })
            );
            // The real snapshot is taken at the applied destination, so it
            // carries the destination's dialogue index.
            return mapProgress(
                options.visited ?? ['act1'],
                [],
                options.dialogueIndex ?? 4
            );
        }

        async function settleNotes(): Promise<void> {
            await loadStoryNotes('train_adventure');
            await tick();
            await Promise.resolve();
            await tick();
        }

        it('seeds the first load silently and toasts the next ordinary reveal', async () => {
            stubMatchMedia(false);
            resetNoteNotifications();
            const progress = seedReader({ dialogueIndex: 4 });
            render(ReaderShell, {
                props: { getCurrentStoryProgressSnapshot: () => progress },
            });
            await settleNotes();
            // Li Jie's met+name markers (act1 entry 4) are seeded, not toasted.
            expect(screen.queryByTestId('note-toast')).not.toBeInTheDocument();

            readerState.dialogueIndex = 5; // ordinary line: age fact unlocks
            await tick();
            const toast = screen.getByTestId('note-toast');
            expect(toast).toBeInTheDocument();
            // Single key: the safe met label with initials, never a canonical
            // hidden name and not the generic count.
            expect(toast).toHaveTextContent('Li Jie');
            expect(toast).toHaveTextContent('LJ');

            const live = screen.getByTestId('note-toast-live');
            const firstAnnouncement = live.querySelector('span');
            expect(live).toHaveTextContent('Li Jie');
            readerState.dialogueIndex = 6; // ordinary line: habit fact unlocks
            await tick();
            // The region itself persists across the replacement toast; only
            // its keyed announcement text node is re-inserted.
            expect(screen.getByTestId('note-toast-live')).toBe(live);
            expect(live.querySelector('span')).not.toBe(firstAnnouncement);
            expect(live).toHaveTextContent('Li Jie');
        });

        it('toasts a single mystery clue with the safe title and its icon', async () => {
            stubMatchMedia(false);
            resetNoteNotifications();
            readerState.activeFlow = bgmFlow;
            seedReader({
                sceneId: 'act3',
                dialogueIndex: 30,
                visited: ['act1', 'act2', 'act3'],
            });
            render(ReaderShell, {
                props: {
                    getCurrentStoryProgressSnapshot: () =>
                        mapProgress(['act1', 'act2', 'act3'], [], 30),
                },
            });
            await settleNotes();
            // The station's open event (act3 entry 30) seeds silently with
            // the rest of the destination view.
            expect(screen.queryByTestId('note-toast')).not.toBeInTheDocument();

            readerState.dialogueIndex = 31; // no event between open and clue
            await tick();
            expect(screen.queryByTestId('note-toast')).not.toBeInTheDocument();

            readerState.dialogueIndex = 32; // dead_silence: ONE fresh key
            await tick();
            const toast = screen.getByTestId('note-toast');
            expect(toast).toBeInTheDocument();
            // A mystery single-item toast carries the discovered title and
            // the mystery's icon — never a canonical name, never a count.
            expect(toast).toHaveTextContent('The "Jakkai" Station');
            expect(toast).not.toHaveTextContent('new note');
            expect(toast.querySelector('.lucide-map-pin')).not.toBeNull();
        });

        it('seeds the latest silent destination silently when the payload resolves after a cross-scene jump', async () => {
            stubMatchMedia(false);
            resetNoteNotifications();
            // The reader is ready at mount, so the eager load consumes the
            // deferred once-mock immediately: the request is genuinely in
            // flight while the jump below happens.
            readerState.activeFlow = bgmFlow;
            seedReader({ dialogueIndex: 4 });
            let currentProgress = mapProgress(['act1'], [], 4);
            const snapshot = vi.fn(() => currentProgress);
            const payload = await loadStoryNotes('train_adventure');
            const gate = deferPayload();
            vi.mocked(loadStoryNotes).mockImplementationOnce(
                () => gate.promise
            );
            const callsBeforeLoad = vi.mocked(loadStoryNotes).mock.calls.length;
            try {
                render(ReaderShell, {
                    props: { getCurrentStoryProgressSnapshot: snapshot },
                });
                await tick();
                // Confirm the deferred request is in flight BEFORE the jump:
                // the ready activation's eager load owns the gated once-mock.
                expect(vi.mocked(loadStoryNotes).mock.calls).toHaveLength(
                    callsBeforeLoad + 1
                );

                // A silent jump across scenes while that load is still pending:
                // the captured destination is replaced by the newest silent
                // navigation, and the pending seed neither freezes a gate nor
                // toasts — the destination view is seeded silently.
                readerState.activeFlow = bgmFlow;
                readerState.currentSceneId = 'act2';
                readerState.dialogueIndex = 20;
                readerState.silentPositionSeq += 1;
                currentProgress = mapProgress(['act1', 'act2'], [], 20);
                await tick();

                gate.resolve(payload);
                await settleNotes();
                // The latest silent destination (act2 entry 20) is what seeds:
                // its whole reached view — both acts' characters and the tunnel
                // mystery's opening keys — is announced silently, so nothing
                // toasts and no unread marker lights up.
                expect(
                    screen.queryByTestId('note-toast')
                ).not.toBeInTheDocument();
                const announced = [...getNoteNotifications().announced];
                expect(announced).toContain('train_adventure/c/li_jie/met');
                expect(announced).toContain(
                    'train_adventure/c/li_jie/fact/age'
                );
                expect(announced).toContain(
                    'train_adventure/m/long_tunnel/clue/elapsed_time'
                );
                expect(announced).toContain(
                    'train_adventure/m/long_tunnel/open'
                );
            } finally {
                // If any step above throws, gate.resolve never runs and the
                // deferred once-mock stays queued; clearAllMocks() in the
                // afterEach only clears call history, so the next test would
                // hang on the unresolved gate. mockReset() drops the queued
                // once-mock and restores the mock's original (real)
                // implementation on both the success and failure paths.
                vi.mocked(loadStoryNotes).mockReset();
            }
        });

        it('seeds the destination when the payload resolves after an ordinary advance', async () => {
            stubMatchMedia(false);
            resetNoteNotifications();
            const progress = seedReader({ dialogueIndex: 4 });
            render(ReaderShell, {
                props: { getCurrentStoryProgressSnapshot: () => progress },
            });
            // Ordinary reading while the notes payload is still loading: the
            // destination (entry 4) seeds silently, the reveal (entry 5,
            // age fact) must toast — never be silently seeded.
            readerState.dialogueIndex = 5;
            await settleNotes();
            const toast = screen.getByTestId('note-toast');
            expect(toast).toBeInTheDocument();
            expect(toast).toHaveTextContent('Li Jie');
            // Only the reveal was fresh (a single key → the safe label, not
            // a count); the destination keys were seeded silently.
            expect(toast).not.toHaveTextContent('new note');
        });

        it('seeds mystery keys from the destination when no gate was captured', async () => {
            stubMatchMedia(false);
            resetNoteNotifications();
            seedReader({
                sceneId: 'act2',
                dialogueIndex: 53,
                visited: ['act1', 'act2'],
            });
            // Start before the flow is ready so the first capture attempt
            // cannot freeze a gate. The same batched update below activates
            // the flow and crosses into act3, so the destination's act2 key
            // never matches the act3 snapshot key either.
            readerState.activeFlow = null;
            let currentProgress = mapProgress(['act1', 'act2'], [], 53);
            const snapshot = vi.fn(() => currentProgress);
            const payload = await loadStoryNotes('train_adventure');
            const gate = deferPayload();
            vi.mocked(loadStoryNotes).mockImplementationOnce(
                () => gate.promise
            );
            try {
                render(ReaderShell, {
                    props: { getCurrentStoryProgressSnapshot: snapshot },
                });
                await tick();

                readerState.activeFlow = bgmFlow;
                readerState.currentSceneId = 'act3';
                readerState.dialogueIndex = 0;
                currentProgress = mapProgress(['act1', 'act2', 'act3'], [], 0);
                await tick();

                gate.resolve(payload);
                await settleNotes();
                // The captured act2 destination seeds its whole view even
                // though the act3 snapshot could not freeze its gate. Without
                // the live position, mystery keys are omitted here and the
                // current view immediately re-reports them as fresh.
                expect(
                    screen.queryByTestId('note-toast')
                ).not.toBeInTheDocument();
                const announced = [...getNoteNotifications().announced];
                expect(announced).toContain(
                    'train_adventure/m/long_tunnel/open'
                );
                expect(announced).toContain(
                    'train_adventure/m/long_tunnel/clue/elapsed_time'
                );
            } finally {
                vi.mocked(loadStoryNotes).mockReset();
            }
        });

        /** A payload gate for tests that must observe the reader while the
         *  notes payload is still in flight. */
        function deferPayload(): {
            promise: Promise<Awaited<ReturnType<typeof loadStoryNotes>>>;
            resolve: (
                value: Awaited<ReturnType<typeof loadStoryNotes>>
            ) => void;
            reject: (reason: unknown) => void;
        } {
            let resolve!: (
                value: Awaited<ReturnType<typeof loadStoryNotes>>
            ) => void;
            let reject!: (reason: unknown) => void;
            const promise = new Promise<
                Awaited<ReturnType<typeof loadStoryNotes>>
            >((res, rej) => {
                resolve = res;
                reject = rej;
            });
            return { promise, resolve, reject };
        }

        it('toasts the Act 2 drawing when normal reading passes the scene before Notes load', async () => {
            stubMatchMedia(false);
            resetNoteNotifications();
            // The reader is ready in act2 and later crosses into act3, so its
            // flow must contain that chain for the destination boundary.
            readerState.activeFlow = bgmFlow;
            seedReader({
                sceneId: 'act2',
                dialogueIndex: 51,
                visited: ['act1', 'act2'],
            });
            const destinationProgress = mapProgress(['act1', 'act2'], [], 51);
            let currentProgress = destinationProgress;
            const snapshot = vi.fn(() => currentProgress);
            const payload = await loadStoryNotes('train_adventure');
            const gate = deferPayload();
            vi.mocked(loadStoryNotes).mockImplementationOnce(
                () => gate.promise
            );
            render(ReaderShell, {
                props: { getCurrentStoryProgressSnapshot: snapshot },
            });
            await tick();

            // Ordinary reading reaches Emi's drawing at Act 2 entry 52, then
            // crosses into Act 3 while the notes payload remains pending.
            readerState.dialogueIndex = 52;
            await tick();
            currentProgress = mapProgress(['act1', 'act2', 'act3'], [], 0);
            readerState.currentSceneId = 'act3';
            readerState.dialogueIndex = 0;
            readerState.dialogue = Array.from({ length: 20 }, () => ({
                dialogue: 'Line',
            }));
            await tick();
            expect(snapshot).toHaveBeenCalledTimes(2);

            gate.resolve(payload);
            await settleNotes();
            expect(screen.getByTestId('note-toast')).toBeInTheDocument();
            expect(getNoteNotifications().announced).toContain(
                'train_adventure/c/shimizu_emi/fact/drawing'
            );
        });

        it('still toasts an advance made while loading after a snapshot refresh under the same key', async () => {
            stubMatchMedia(false);
            resetNoteNotifications();
            seedReader({ dialogueIndex: 4 });
            readerState.activeFlow = deepBranchFlow;
            readerState.activeChoices = branchChoices;
            const snapshot = vi.fn(() =>
                mapProgress(['act1'], [], readerState.dialogueIndex)
            );
            const payload = await loadStoryNotes('train_adventure');
            const gate = deferPayload();
            vi.mocked(loadStoryNotes).mockImplementationOnce(
                () => gate.promise
            );
            render(ReaderShell, {
                props: { getCurrentStoryProgressSnapshot: snapshot },
            });
            await tick(); // initial ready activation captures entry 4 first
            // Ordinary reading while the notes payload is loading, then a
            // Story Map refresh: the shared snapshot now contains entry 5 under
            // the SAME story/scene/sequence key. It must not replace the
            // pending entry-4 destination.
            readerState.dialogueIndex = 5;
            await tick();
            await fireEvent.click(
                screen.getByRole('button', { name: 'Open reader settings' })
            );
            await fireEvent.click(
                screen.getByRole('button', { name: 'Story map' })
            );
            expect(snapshot).toHaveLastReturnedWith(
                expect.objectContaining({ sceneId: 'act1', dialogueIndex: 5 })
            );
            gate.resolve(payload);
            await settleNotes();
            expect(screen.getByTestId('note-toast')).toHaveTextContent(
                'Li Jie'
            );
            expect([...getNoteNotifications().announced].sort()).toEqual([
                'train_adventure/c/li_jie/fact/age',
                'train_adventure/c/li_jie/met',
                'train_adventure/c/li_jie/name',
            ]);
        });

        it('pins the latest silent destination when a jump lands while the payload is loading', async () => {
            stubMatchMedia(false);
            resetNoteNotifications();
            // The reader is ready at the jump, so its flow contains the
            // destination scene; the captured boundary needs act2's ancestry.
            readerState.activeFlow = jumpFlow;
            const progress = seedReader({ dialogueIndex: 4 });
            const snapshot = vi.fn(() => progress);
            const gate = deferPayload();
            vi.mocked(loadStoryNotes).mockImplementationOnce(
                () => gate.promise
            );
            render(ReaderShell, {
                props: { getCurrentStoryProgressSnapshot: snapshot },
            });
            // Ordinary advance while loading (act1 entry 5 unlocks the age
            // fact), then a Story Map jump: destination + sequence in one
            // batch, the shared snapshot refreshed at the destination.
            readerState.dialogueIndex = 5;
            await tick();
            snapshot.mockReturnValue(mapProgress(['act1', 'act2'], [], 0));
            readerState.currentSceneId = 'act2';
            readerState.dialogue = Array.from({ length: 60 }, () => ({
                dialogue: 'Line',
            }));
            readerState.dialogueIndex = 0;
            readerState.silentPositionSeq++;
            await tick();
            gate.resolve(await loadStoryNotes('train_adventure'));
            await settleNotes();
            // No toast for the pre-jump reveal: the jump destination is what
            // seeds, and its reached set is exactly the passed act1 keys.
            expect(screen.queryByTestId('note-toast')).not.toBeInTheDocument();
            const announced = [...getNoteNotifications().announced].sort();
            // met keys for every act1 character, a name key only where a name
            // event exists (li_jie), and each reached fact.
            expect(announced).toEqual(
                [
                    'c/li_jie/fact/age',
                    'c/li_jie/fact/habit',
                    'c/li_jie/met',
                    'c/li_jie/name',
                    'c/ling_mo/fact/watcher',
                    'c/ling_mo/met',
                    'c/saito_ren/fact/facade',
                    'c/saito_ren/met',
                    'c/sato_takumi/fact/calm',
                    'c/sato_takumi/met',
                    'c/shimizu_emi/fact/earphones',
                    'c/shimizu_emi/fact/sketchbook',
                    'c/shimizu_emi/met',
                    'c/suzuki_asuka/fact/strong_zero',
                    'c/suzuki_asuka/met',
                    'c/takahashi_misaki/fact/details',
                    'c/takahashi_misaki/met',
                    'c/tanaka_kenta/fact/izakaya',
                    'c/tanaka_kenta/fact/talk',
                    'c/tanaka_kenta/met',
                ].map(suffix => `train_adventure/${suffix}`)
            );
            // The next real reveal still notifies.
            readerState.dialogueIndex = 20; // tunnel open + first clue
            await tick();
            expect(screen.getByTestId('note-toast')).toHaveTextContent(
                '2 new notes'
            );
        });

        it('an ordinary advance under a pending silent-jump seed still toasts its own fresh key', async () => {
            // Ordering regression: the destination captured at the silent
            // sequence bump (entry 0) must seed from its FROZEN gate even
            // when an ordinary advance (no bump, same story/scene/sequence
            // key) refreshes the shared snapshot to the advanced position
            // before the payload resolves. Seeding the live view instead
            // would swallow the advance's own fresh key.
            stubMatchMedia(false);
            resetNoteNotifications();
            readerState.activeFlow = jumpPassedFlow;
            seedReader({ dialogueIndex: 4 });
            const snapshot = vi.fn(() => mapProgress(['act1'], [], 4));
            const payload = await loadStoryNotes('train_adventure');
            const gate = deferPayload();
            vi.mocked(loadStoryNotes).mockImplementationOnce(
                () => gate.promise
            );
            render(ReaderShell, {
                props: { getCurrentStoryProgressSnapshot: snapshot },
            });
            await tick(); // first activation captures act1 entry 4

            // Silent jump to act2 entry 0: destination + sequence in one
            // batch; the snapshot refreshes to the destination.
            snapshot.mockReturnValue(mapProgress(['act1', 'act2'], [], 0));
            readerState.currentSceneId = 'act2';
            readerState.dialogue = Array.from({ length: 60 }, () => ({
                dialogue: 'Line',
            }));
            readerState.dialogueIndex = 0;
            readerState.silentPositionSeq++;
            await tick();

            // An ordinary advance under the SAME key (no bump), snapshot
            // refreshed to the advanced position before the payload lands.
            // act2's entries 2–6 only re-contribute already-announced met
            // keys; the first genuinely fresh keys are the tunnel open+clue
            // at entry 20.
            readerState.dialogueIndex = 20;
            await tick();
            // First refresh the shared snapshot without changing the passed
            // boundary (the no-change control), then refresh it again with a
            // visited descendant that makes act2 passed. Both refreshes are
            // triggered through a real Notes open/close while the payload is
            // still pending: mockReturnValue alone only affects later calls.
            snapshot.mockReturnValue(mapProgress(['act1', 'act2'], [], 20));
            await fireEvent.click(
                document.getElementById('reader-notes-trigger')!
            );
            await screen.findByRole('dialog', { name: 'Notes' });
            await fireEvent.click(screen.getByTestId('notes-scrim'));
            expect(snapshot.mock.results.at(-1)?.value).toMatchObject({
                sceneId: 'act2',
                dialogueIndex: 20,
            });

            snapshot.mockReturnValue({
                ...mapProgress(['act1', 'act2', 'act3'], [], 20),
                sceneId: 'act2',
            });
            await fireEvent.click(
                document.getElementById('reader-notes-trigger')!
            );
            await screen.findByRole('dialog', { name: 'Notes' });
            await fireEvent.click(screen.getByTestId('notes-scrim'));
            expect(snapshot.mock.results.at(-1)?.value).toMatchObject({
                sceneId: 'act2',
                dialogueIndex: 20,
                visited: ['act1', 'act2', 'act3'],
            });
            gate.resolve(payload);
            await settleNotes();

            // The entry-0 destination seeded silently under its frozen gate;
            // the refreshed act2 keys remain available to the toast diff —
            // never swallowed by the seed. If the descendant recomputed the
            // gate, act2 would count as passed at the destination and those
            // keys would be silently seeded instead.
            expect(screen.queryByTestId('note-toast')).toBeInTheDocument();
            expect(screen.getByTestId('note-toast')).toHaveTextContent(
                'new notes'
            );
        });

        it('an ordinary choice landing toasts exactly its destination fresh key and hides the other route', async () => {
            // The plan requires a genuinely fresh reveal AT an ordinary
            // choice destination. Choice landings are ordinary navigation —
            // unlike history/Story-Map jumps they never bump the silent
            // sequence — so the destination's own fresh key must toast
            // exactly once, and the OTHER route's key must stay hidden
            // (never announced, never shown). The landing is applied through
            // the shell's real onChoice delegation (reader-manager's
            // production role, mirrored in the fixture because the manager
            // itself is not rendered here); the browser-level counterpart
            // ('ordinary choice landing is silent' in story-mysteries.spec.ts)
            // drives the real manager click-for-click.
            stubMatchMedia(false);
            resetNoteNotifications();
            const real = await loadStoryNotes('train_adventure');
            // The notes gate derives from the payload's compiled flow, so
            // the reader's flow must be that same compiled flow (as in
            // production, where the reader-manager applies the payload), and
            // the landing scenes are the real b1a_act4/b1b_act4 routes.
            // loadStoryNotes types the flow loosely (FlowConfig<string>);
            // the train_adventure payload really is trainAdventureFlow, a
            // member of the StoryFlowConfig union the reader state holds.
            readerState.activeFlow = real.flow as StoryFlowConfig;
            seedReader({
                sceneId: 'act3',
                dialogueIndex: 46,
                visited: ['act1', 'act2', 'act3'],
                lineCount: 47,
            });
            readerState.activeChoices = {
                choice_act3: {
                    prompt: 'Which way?',
                    options: [
                        {
                            id: 'b1a',
                            nextScene: 'b1a_act4',
                            label: 'Leave the train',
                        },
                        {
                            id: 'b1b',
                            nextScene: 'b1b_act4',
                            label: 'Stay aboard',
                        },
                    ],
                },
            };
            readerState.choice = readerState.activeChoices.choice_act3;
            readerState.canGoNext = false;
            let currentProgress = mapProgress(['act1', 'act2', 'act3'], [], 46);
            const snapshot = vi.fn(() => currentProgress);
            // Minimal fixture on the real payload: ito_nana's hell fact
            // (really anchored at act3 entry 18) and kobayashi_shota's dark
            // fact (really at act2 entry 40) move to their route's landing
            // line — one genuinely fresh key per route destination. The
            // production story has no fresh keys at its act4 destinations,
            // which is exactly why the plan demands this fixture form.
            const hellAnchor = real.notes.events.findIndex(
                event =>
                    event.kind === 'fact' &&
                    event.characterId === 'ito_nana' &&
                    event.factId === 'hell'
            );
            const darkAnchor = real.notes.events.findIndex(
                event =>
                    event.kind === 'fact' &&
                    event.characterId === 'kobayashi_shota' &&
                    event.factId === 'dark'
            );
            expect(
                hellAnchor,
                'hell fact anchor missing'
            ).toBeGreaterThanOrEqual(0);
            expect(
                darkAnchor,
                'dark fact anchor missing'
            ).toBeGreaterThanOrEqual(0);
            const payload = {
                ...real,
                notes: {
                    ...real.notes,
                    events: [
                        ...real.notes.events.filter(
                            (_, index) =>
                                index !== hellAnchor && index !== darkAnchor
                        ),
                        {
                            sceneId: 'b1a_act4',
                            entryIndex: 0,
                            characterId: 'ito_nana',
                            kind: 'fact' as const,
                            factId: 'hell',
                        },
                        {
                            sceneId: 'b1b_act4',
                            entryIndex: 0,
                            characterId: 'kobayashi_shota',
                            kind: 'fact' as const,
                            factId: 'dark',
                        },
                    ],
                },
            };
            vi.mocked(loadStoryNotes).mockImplementation(storyId =>
                storyId === 'train_adventure'
                    ? Promise.resolve(payload)
                    : // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
                      (asyncActuals.loadStoryNotes!(storyId) as never)
            );
            try {
                // The landing handler in the reader-manager's production
                // role (handleChoice → goToScene): apply the destination
                // scene synchronously — new scene, entry 0, no silent
                // sequence bump — and refresh the shared snapshot to the
                // destination. Bound as the REAL onChoice prop so the route
                // click lands through the shell's actual delegation.
                const applyLanding = (nextScene: string): void => {
                    expect(nextScene).toBe('b1a_act4');
                    currentProgress = mapProgress(
                        ['act1', 'act2', 'act3', 'b1a_act4'],
                        [],
                        0
                    );
                    readerState.currentSceneId = 'b1a_act4';
                    readerState.dialogue = Array.from({ length: 6 }, () => ({
                        dialogue: 'Branch line.',
                    }));
                    readerState.dialogueIndex = 0;
                    readerState.choice = null;
                    readerState.canGoNext = false;
                };
                render(ReaderShell, {
                    props: {
                        getCurrentStoryProgressSnapshot: snapshot,
                        onChoice: applyLanding,
                    },
                });
                await settleNotes();
                // Seeded silently at the fork: no premature toast.
                expect(
                    screen.queryByTestId('note-toast')
                ).not.toBeInTheDocument();
                const announcedAtFork = new Set(
                    getNoteNotifications().announced
                );
                expect(announcedAtFork).not.toContain(
                    'train_adventure/c/ito_nana/fact/hell'
                );
                expect(announcedAtFork).not.toContain(
                    'train_adventure/c/kobayashi_shota/fact/dark'
                );

                await fireEvent.click(
                    screen.getByRole('button', { name: 'Choose' })
                );
                const dialog = screen.getByRole('dialog', {
                    name: /Decision · Act 3/,
                });
                await fireEvent.click(
                    within(dialog).getAllByTestId('crossroads-route')[0]
                );
                // The shell delegated the route to onChoice, which applied
                // the ordinary landing exactly as the reader-manager's
                // handleChoice does (new scene, index 0, destination
                // entered, no silent sequence bump).
                await tick();
                await Promise.resolve();
                await tick();

                // Exactly one toast with exactly ONE fresh key — the Route A
                // fact, under its safe met label. The Route B key stays
                // hidden: not announced, not shown.
                const toast = screen.getByTestId('note-toast');
                expect(toast).toBeInTheDocument();
                expect(toast).toHaveTextContent('Anxious Wife');
                expect(toast).not.toHaveTextContent('new notes');
                expect(toast).not.toHaveTextContent('Kobayashi');
                const added = [...getNoteNotifications().announced].filter(
                    key => !announcedAtFork.has(key)
                );
                expect(added.sort()).toEqual([
                    'train_adventure/c/ito_nana/fact/hell',
                ]);
            } finally {
                // Restore the mock's default (real) implementation so later
                // tests keep loading the unmodified payload.
                vi.mocked(loadStoryNotes).mockImplementation(
                    storyId =>
                        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
                        asyncActuals.loadStoryNotes!(storyId) as never
                );
            }
        });

        it('shows the unread dot and localized accessible name on the desktop notes trigger until opened', async () => {
            stubMatchMedia(false);
            resetNoteNotifications();
            const progress = seedReader({ dialogueIndex: 4 });
            render(ReaderShell, {
                props: { getCurrentStoryProgressSnapshot: () => progress },
            });
            await settleNotes();
            const trigger = document.getElementById(
                'reader-notes-trigger'
            ) as HTMLButtonElement;
            expect(trigger).toBeInTheDocument();
            expect(
                trigger.querySelector('[data-testid="reader-notes-dot"]')
            ).not.toBeNull();
            expect(trigger).toHaveAttribute(
                'aria-label',
                'Notes, Unread notes'
            );

            // Opening the sheet auto-selects the first met item on desktop;
            // marking it opened clears the dot and the accessible suffix.
            await fireEvent.click(trigger);
            await tick();
            await Promise.resolve();
            await tick();
            expect(
                screen.getByRole('dialog', { name: 'Notes' })
            ).toBeInTheDocument();
            expect(
                trigger.querySelector('[data-testid="reader-notes-dot"]')
            ).toBeNull();
            expect(trigger).toHaveAttribute('aria-label', 'Notes');
        });

        it('clears the toast when its target relocks after backing up', async () => {
            stubMatchMedia(false);
            resetNoteNotifications();
            const progress = seedReader({ dialogueIndex: 4 });
            render(ReaderShell, {
                props: { getCurrentStoryProgressSnapshot: () => progress },
            });
            await settleNotes();
            readerState.dialogueIndex = 5; // age fact unlocks
            await tick();
            expect(screen.getByTestId('note-toast')).toBeInTheDocument();

            // Backing up past the met marker relocks the toast's item — a
            // stale toast must not stay actionable for an unavailable target.
            readerState.dialogueIndex = 3;
            await tick();
            expect(screen.queryByTestId('note-toast')).not.toBeInTheDocument();
        });

        it('a stale notes completion cannot write payload or error over a newer request', async () => {
            stubMatchMedia(false);
            resetNoteNotifications();
            vi.mocked(hasStoryNotes).mockReturnValue(true);
            const trainPayload = await loadStoryNotes('train_adventure');
            // The mirror has an (empty) notes registry entry for this test:
            // a payload distinct from the train one, with no characters.
            const mirrorPayload = {
                notes: {
                    storyId: 'the_seventh_mirror',
                    characters: [],
                    events: [],
                    mysteries: [],
                    mysteryEvents: [],
                },
                flow: flow,
            };
            let trainStale = true;
            const stale = deferPayload();
            const newer = deferPayload();
            vi.mocked(loadStoryNotes).mockImplementation(id => {
                if (id === 'the_seventh_mirror') {
                    return newer.promise;
                }
                if (id === 'train_adventure' && trainStale) {
                    trainStale = false;
                    return stale.promise;
                }
                return Promise.resolve(trainPayload);
            });
            vi.mocked(loadStoryNotes).mockClear();
            readerState.storyId = 'train_adventure';
            readerState.currentSceneId = 'act1';
            readerState.dialogueIndex = 4;
            readerState.dialogue = Array.from({ length: 30 }, () => ({
                dialogue: 'Line',
            }));
            try {
                render(ReaderShell, {
                    props: {
                        getCurrentStoryProgressSnapshot: () =>
                            mapProgress(
                                ['act1'],
                                [],
                                readerState.dialogueIndex
                            ),
                    },
                });
                await tick(); // eager train request starts (deferred)
                readerState.storyId = 'the_seventh_mirror';
                readerState.currentSceneId = 'ch1_act1';
                await tick(); // mirror request starts while train is still pending
                stale.reject(new StoryLoadError('load-failed', 'stale'));
                await Promise.resolve();
                await tick();

                // Re-enter the ready activation while mirror remains pending.
                // A stale completion must not have cleared its in-flight guard.
                readerState.activeFlow = null;
                await tick();
                readerState.activeFlow = flow;
                await tick();
                expect(
                    vi
                        .mocked(loadStoryNotes)
                        .mock.calls.filter(
                            ([id]) => id === 'the_seventh_mirror'
                        )
                ).toHaveLength(1);

                await fireEvent.click(
                    document.getElementById('reader-notes-trigger')!
                );
                const dialog = screen.getByRole('dialog', { name: 'Notes' });
                // Mirror remains loading; no train content or stale error
                // may leak into its activation.
                expect(
                    within(dialog).queryByText('Li Jie')
                ).not.toBeInTheDocument();
                expect(
                    within(dialog).getByText('Loading notes…')
                ).toBeInTheDocument();

                // The stale train completion cannot show an error or replace
                // the mirror payload while its own request is still in flight.
                expect(screen.queryByRole('alert')).toBeNull();
                expect(
                    within(dialog).queryByText('Li Jie')
                ).not.toBeInTheDocument();
                newer.resolve(mirrorPayload);
                await Promise.resolve();
                await tick();

                // Returning to the train story recovers through a FRESH
                // request — exactly one per activation, no duplicates. The
                // story switch itself closes the sheet, so reopen it.
                readerState.storyId = 'train_adventure';
                readerState.currentSceneId = 'act1';
                await tick();
                await Promise.resolve();
                await tick();
                await fireEvent.click(
                    document.getElementById('reader-notes-trigger')!
                );
                const reopened = screen.getByRole('dialog', { name: 'Notes' });
                expect(
                    within(reopened).getByRole('button', { name: /Li Jie/ })
                ).toBeInTheDocument();
                expect(
                    vi.mocked(loadStoryNotes).mock.calls.map(([id]) => id)
                ).toEqual([
                    'train_adventure',
                    'the_seventh_mirror',
                    'train_adventure',
                ]);
            } finally {
                vi.mocked(hasStoryNotes).mockImplementation(
                    id => asyncActuals.hasStoryNotes?.(id) ?? false
                );
                vi.mocked(loadStoryNotes).mockImplementation(
                    async id =>
                        (await asyncActuals.loadStoryNotes?.(id)) as Awaited<
                            ReturnType<typeof loadStoryNotes>
                        >
                );
            }
        });

        it('clears the toast target on close: the next ordinary open does not reopen it', async () => {
            stubMatchMedia(false);
            resetNoteNotifications();
            const progress = seedReader({
                sceneId: 'act2',
                dialogueIndex: 19,
                visited: ['act1', 'act2'],
            });
            render(ReaderShell, {
                props: { getCurrentStoryProgressSnapshot: () => progress },
            });
            await settleNotes();
            readerState.dialogueIndex = 20; // tunnel open + first clue
            await tick();
            expect(screen.getByTestId('note-toast')).toBeInTheDocument();

            await fireEvent.click(screen.getByRole('button', { name: 'View' }));
            await tick();
            await tick();
            const dialog = screen.getByRole('dialog', { name: 'Notes' });
            expect(
                within(dialog).getByRole('tab', { name: 'Mysteries' })
            ).toHaveAttribute('aria-selected', 'true');
            await fireEvent.keyDown(window, { key: 'Escape' });
            await tick();
            expect(
                screen.queryByRole('dialog', { name: 'Notes' })
            ).not.toBeInTheDocument();

            // An ordinary open must land on the default tab — the consumed
            // View target must never replay.
            await fireEvent.click(
                document.getElementById('reader-notes-trigger')!
            );
            await tick();
            await tick();
            const reopened = screen.getByRole('dialog', { name: 'Notes' });
            expect(
                within(reopened).getByRole('tab', { name: 'Characters' })
            ).toHaveAttribute('aria-selected', 'true');
        });

        it('seeds an unannounced silent destination and still toasts the next ordinary reveal', async () => {
            stubMatchMedia(false);
            resetNoteNotifications();
            seedReader({ dialogueIndex: 4 });
            const snapshot = () =>
                mapProgress(['act1'], [], readerState.dialogueIndex);
            render(ReaderShell, {
                props: { getCurrentStoryProgressSnapshot: snapshot },
            });
            await settleNotes();
            const before = readerState.silentPositionSeq;

            // Same-scene history restore to entry 5 is a real new destination:
            // its age key is silently seeded, not toasted.
            readerState.dialogueIndex = 5;
            readerState.silentPositionSeq++;
            await tick();
            expect(readerState.silentPositionSeq).toBe(before + 1);
            expect(screen.queryByTestId('note-toast')).not.toBeInTheDocument();
            expect([...getNoteNotifications().announced].sort()).toEqual([
                'train_adventure/c/li_jie/fact/age',
                'train_adventure/c/li_jie/met',
                'train_adventure/c/li_jie/name',
            ]);

            // The first ordinary line after the destination still notifies.
            readerState.dialogueIndex = 6;
            await tick();
            expect(screen.getByTestId('note-toast')).toHaveTextContent(
                'Li Jie'
            );
            expect([...getNoteNotifications().announced].sort()).toEqual([
                'train_adventure/c/li_jie/fact/age',
                'train_adventure/c/li_jie/fact/habit',
                'train_adventure/c/li_jie/met',
                'train_adventure/c/li_jie/name',
            ]);
        });

        it('clears a stale toast on a story switch', async () => {
            stubMatchMedia(false);
            resetNoteNotifications();
            const progress = seedReader({ dialogueIndex: 4 });
            render(ReaderShell, {
                props: { getCurrentStoryProgressSnapshot: () => progress },
            });
            await settleNotes();
            readerState.dialogueIndex = 5;
            await tick();
            expect(screen.getByTestId('note-toast')).toBeInTheDocument();

            // The mirror has no wired notes: the payload never matches, so
            // the stale toast must clear through the story-mismatch path.
            readerState.storyId = 'the_seventh_mirror';
            readerState.currentSceneId = 'ch1_act1';
            readerState.silentPositionSeq++;
            await tick();
            expect(screen.queryByTestId('note-toast')).not.toBeInTheDocument();
            // Announced keys from the previous story stay persisted.
            const saved = JSON.parse(
                localStorage.getItem(NOTE_NOTIFICATIONS_KEY) ?? '{}'
            ) as { announced?: string[] };
            expect(
                saved.announced?.some(key =>
                    key.startsWith('train_adventure/c/li_jie/fact/age')
                )
            ).toBe(true);
        });

        it('groups one reached-set change into one counted toast and View opens its target', async () => {
            stubMatchMedia(false);
            resetNoteNotifications();
            const progress = seedReader({
                sceneId: 'act2',
                dialogueIndex: 19,
                visited: ['act1', 'act2'],
            });
            render(ReaderShell, {
                props: { getCurrentStoryProgressSnapshot: () => progress },
            });
            await settleNotes();

            readerState.dialogueIndex = 20; // first tunnel clue: open + clue
            await tick();
            const toast = screen.getByTestId('note-toast');
            expect(toast).toHaveTextContent('2 new notes');

            await fireEvent.click(screen.getByRole('button', { name: 'View' }));
            await tick();
            await tick();
            expect(screen.queryByTestId('note-toast')).not.toBeInTheDocument();
            const dialog = screen.getByRole('dialog', { name: 'Notes' });
            expect(
                within(dialog).getByRole('tab', { name: 'Mysteries' })
            ).toHaveAttribute('aria-selected', 'true');
            expect(
                within(dialog).getByRole('heading', {
                    name: 'The Endless Tunnel',
                })
            ).toBeVisible();
        });

        it('marks only the opened item: the auto-selected detail clears its New tag', async () => {
            stubMatchMedia(false);
            resetNoteNotifications();
            const progress = seedReader({
                sceneId: 'act2',
                dialogueIndex: 5,
                visited: ['act1', 'act2'],
            });
            render(ReaderShell, {
                props: { getCurrentStoryProgressSnapshot: () => progress },
            });
            await settleNotes();

            await fireEvent.click(
                document.getElementById('reader-notes-trigger')!
            );
            await tick();
            await Promise.resolve();
            await tick();
            const dialog = screen.getByRole('dialog', { name: 'Notes' });
            const liJie = within(dialog).getByRole('button', {
                name: /Li Jie/,
            });
            const kenta = within(dialog).getByRole('button', {
                name: /Loudmouth Student/,
            });
            // The desktop auto-selected detail (first met character) opened;
            // everything else stays New.
            expect(liJie).not.toHaveTextContent('New');
            expect(kenta).toHaveTextContent('New');

            const saved = JSON.parse(
                localStorage.getItem(NOTE_NOTIFICATIONS_KEY) ?? '{}'
            ) as { opened?: string[] };
            expect(
                saved.opened?.some(key =>
                    key.startsWith('train_adventure/c/li_jie/')
                )
            ).toBe(true);
            expect(
                saved.opened?.some(key =>
                    key.startsWith('train_adventure/c/tanaka_kenta/')
                )
            ).toBe(false);
        });

        it('derives the persistent unread dot for the phone reader', async () => {
            stubMatchMedia(true);
            resetNoteNotifications();
            const progress = seedReader({ dialogueIndex: 4 });
            render(ReaderShell, {
                props: { getCurrentStoryProgressSnapshot: () => progress },
            });
            await settleNotes();
            // Reached but never opened: the collapsed phone chrome shows the dot.
            const trigger = document.getElementById(
                'mobile-reader-menu-trigger'
            );
            expect(trigger).not.toBeNull();
            expect(
                trigger!.querySelector('[data-testid="mobile-notes-dot"]')
            ).not.toBeNull();
            expect(trigger).toHaveAttribute(
                'aria-describedby',
                'mobile-notes-unread'
            );
        });

        it('tracks the expanded toolbar from the phone toast, clamps to the menu line, and cleans up its observers', async () => {
            stubMatchMedia(true);
            resetNoteNotifications();
            const progress = seedReader({ dialogueIndex: 4 });
            const ro = installResizeObserver();
            // Capture resize registrations from before mount: the shell and
            // the mobile reader each register their own window listener, so
            // the cleanup check below can demand the shell's own callback
            // back, not just any resize listener.
            const addSpy = vi.spyOn(window, 'addEventListener');
            const removeSpy = vi.spyOn(window, 'removeEventListener');
            try {
                const view = render(ReaderShell, {
                    props: {
                        getCurrentStoryProgressSnapshot: () => progress,
                    },
                });
                await settleNotes();
                readerState.dialogueIndex = 5;
                await tick();
                expect(screen.getByTestId('note-toast')).toBeInTheDocument();

                // Expanding the phone chrome mounts the toolbar and reports
                // chrome visibility upward, so the toast must sit below the
                // toolbar's real bottom (0 + 8 at jsdom's zero geometry).
                await fireEvent.click(
                    document.getElementById('mobile-reader-menu-trigger')!
                );
                await tick();
                const anchor = document.getElementById('reader-toast-anchor')!;
                const toolbar = document.getElementById(
                    'mobile-reader-toolbar'
                )!;
                expect(anchor).toHaveStyle({ top: '8px' });

                // The shell re-measures while the toolbar's box changes (the
                // reader's own clearance observer watches the toolbar too).
                const toolbarWatchers = ro.instances.filter(instance =>
                    instance.observe.mock.calls.some(
                        ([observed]) => observed === toolbar
                    )
                );
                expect(toolbarWatchers.length).toBeGreaterThan(0);

                // A viewport resize re-anchors in the resize task itself.
                stubRect(toolbar, { bottom: 120, height: 120 });
                window.dispatchEvent(new Event('resize'));
                await tick();
                expect(anchor).toHaveStyle({ top: '128px' });

                // The observer notification re-anchors too.
                stubRect(toolbar, { bottom: 200, height: 200 });
                toolbarWatchers.forEach(instance => instance.callback());
                await tick();
                expect(anchor).toHaveStyle({ top: '208px' });

                // A toast whose span reaches the persistent menu trigger clamps
                // to the trigger's bottom line even when the toolbar ends above
                // it — the trigger must stay unobstructed.
                stubRect(toolbar, { bottom: 20, height: 20 });
                stubRect(
                    document.getElementById('mobile-reader-menu-trigger')!,
                    {
                        right: 100,
                        bottom: 300,
                    }
                );
                stubRect(screen.getByTestId('note-toast'), {
                    left: 0,
                    top: 300,
                });
                window.dispatchEvent(new Event('resize'));
                await tick();
                expect(anchor).toHaveStyle({ top: '300px' });

                // A wide-landscape toast beside the trigger (no horizontal
                // overlap) is never clamped into the dialogue for no reason.
                stubRect(screen.getByTestId('note-toast'), { left: 500 });
                window.dispatchEvent(new Event('resize'));
                await tick();
                expect(anchor).toHaveStyle({ top: '28px' });

                // Unmount releases the observers and every resize listener the
                // components registered — including the shell's own, which the
                // mobile reader's cleanup cannot remove on its behalf.
                view.unmount();
                toolbarWatchers.forEach(instance =>
                    expect(instance.disconnect).toHaveBeenCalled()
                );
                const removed = new Set(
                    removeSpy.mock.calls
                        .filter(([type]) => type === 'resize')
                        .map(([, listener]) => listener)
                );
                for (const listener of addSpy.mock.calls
                    .filter(([type]) => type === 'resize')
                    .map(([, listener]) => listener)) {
                    expect(removed.has(listener)).toBe(true);
                }
            } finally {
                // Restore even when any assertion above fails: a spy left on
                // the window would sit under the remaining tests.
                addSpy.mockRestore();
                removeSpy.mockRestore();
                ro.restore();
            }
        });

        it('re-anchors a replacement phone toast from the replacement geometry', async () => {
            stubMatchMedia(true);
            resetNoteNotifications();
            const progress = seedReader({ dialogueIndex: 4 });
            let firstToast: Element | null = null;
            const rectSpy = vi
                .spyOn(Element.prototype, 'getBoundingClientRect')
                .mockImplementation(function (this: Element) {
                    const base = {
                        x: 0,
                        y: 0,
                        width: 0,
                        height: 0,
                        top: 0,
                        right: 0,
                        bottom: 0,
                        left: 0,
                        toJSON: () => ({}),
                    } as DOMRect;
                    if (this.id === 'mobile-reader-toolbar') {
                        return { ...base, bottom: 20, height: 20 };
                    }
                    if (this.id === 'mobile-reader-menu-trigger') {
                        return { ...base, right: 100, bottom: 300 };
                    }
                    if (
                        this instanceof HTMLElement &&
                        this.dataset.testid === 'note-toast'
                    ) {
                        return { ...base, left: this === firstToast ? 0 : 500 };
                    }
                    return base;
                });
            try {
                render(ReaderShell, {
                    props: {
                        getCurrentStoryProgressSnapshot: () => progress,
                    },
                });
                await settleNotes();
                readerState.dialogueIndex = 5;
                await tick();
                firstToast = screen.getByTestId('note-toast');
                await fireEvent.click(
                    document.getElementById('mobile-reader-menu-trigger')!
                );
                await tick();
                const anchor = document.getElementById('reader-toast-anchor')!;
                expect(anchor).toHaveStyle({ top: '300px' });

                // The next reveal replaces the toast. Its fresh geometry no
                // longer reaches the menu trigger, so the anchor must leave
                // the clamped line without waiting for a toolbar/window resize.
                readerState.dialogueIndex = 6;
                await tick();
                await tick();
                expect(screen.getByTestId('note-toast')).not.toBe(firstToast);
                expect(anchor).toHaveStyle({ top: '28px' });
            } finally {
                rectSpy.mockRestore();
            }
        });

        it('keeps the toast when View is rejected while a leaf overlay is open', async () => {
            stubMatchMedia(true);
            resetNoteNotifications();
            const progress = seedReader({ dialogueIndex: 4 });
            render(ReaderShell, {
                props: { getCurrentStoryProgressSnapshot: () => progress },
            });
            await settleNotes();
            readerState.dialogueIndex = 5;
            await tick();
            expect(screen.getByTestId('note-toast')).toBeInTheDocument();

            // Expand the chrome and open the acts drawer: a leaf overlay.
            await fireEvent.click(
                document.getElementById('mobile-reader-menu-trigger')!
            );
            await tick();
            await fireEvent.click(
                screen.getByRole('button', { name: 'Open acts panel' })
            );
            await tick();
            // The stack stays mounted but must not render above the drawer.
            const anchor = document.getElementById('reader-toast-anchor')!;
            expect(anchor).toHaveStyle({ visibility: 'hidden' });

            // The hidden toast's View is unreachable by pointer/keyboard,
            // but a programmatic click must hit the same guard: rejected.
            await fireEvent.click(
                anchor.querySelector<HTMLButtonElement>('.toast-view')!
            );
            await tick();
            // A rejected View must neither dismiss the toast nor open Notes:
            // dismissal is part of the accepted open only.
            expect(screen.getByTestId('note-toast')).toBeInTheDocument();
            expect(
                screen.queryByRole('dialog', { name: 'Notes' })
            ).not.toBeInTheDocument();
        });

        it('retries a failed notes load when Notes is opened explicitly', async () => {
            stubMatchMedia(false);
            resetNoteNotifications();
            readerState.storyId = 'train_adventure';
            readerState.dialogue = Array.from({ length: 12 }, () => ({
                dialogue: 'Line',
            }));
            readerState.dialogueIndex = 8;
            const payload = await loadStoryNotes('train_adventure');
            vi.mocked(loadStoryNotes).mockRejectedValueOnce(
                new StoryLoadError('load-failed', 'boom')
            );
            render(ReaderShell);
            await tick();
            await Promise.resolve();
            await tick();
            const callsBefore = vi.mocked(loadStoryNotes).mock.calls.length;
            vi.mocked(loadStoryNotes).mockResolvedValueOnce(payload);
            await fireEvent.click(
                document.getElementById('reader-notes-trigger')!
            );
            // The open must retry the failed load, not replay the error.
            expect(vi.mocked(loadStoryNotes).mock.calls.length).toBe(
                callsBefore + 1
            );
            await tick();
            await Promise.resolve();
            await tick();
            const sheet = screen.getByRole('dialog', { name: 'Notes' });
            expect(
                within(sheet).getByText('Loudmouth Student')
            ).toBeInTheDocument();
            expect(
                screen.queryByText('Notes could not be loaded.')
            ).not.toBeInTheDocument();
        });

        it('presents a single mystery toast by its discovered title and View opens that mystery', async () => {
            stubMatchMedia(false);
            resetNoteNotifications();
            const progress = seedReader({
                sceneId: 'act2',
                dialogueIndex: 20,
                visited: ['act1', 'act2'],
            });
            render(ReaderShell, {
                props: { getCurrentStoryProgressSnapshot: () => progress },
            });
            await settleNotes();
            readerState.dialogueIndex = 21; // second tunnel clue: one mystery key
            await tick();
            const toast = screen.getByTestId('note-toast');
            // A single key of kind mysteries presents the discovered title,
            // never a hidden canonical name and not the generic count.
            expect(toast).toHaveTextContent('The Endless Tunnel');
            expect(toast).not.toHaveTextContent('new note');

            await fireEvent.click(screen.getByRole('button', { name: 'View' }));
            await tick();
            await tick();
            const dialog = screen.getByRole('dialog', { name: 'Notes' });
            expect(
                within(dialog).getByRole('tab', { name: 'Mysteries' })
            ).toHaveAttribute('aria-selected', 'true');
            expect(
                within(dialog).getByRole('heading', {
                    name: 'The Endless Tunnel',
                })
            ).toBeInTheDocument();
        });

        it('absorbs notifications opened by another document on a pageshow restore', async () => {
            stubMatchMedia(true);
            resetNoteNotifications();
            const progress = seedReader({ dialogueIndex: 4 });
            render(ReaderShell, {
                props: { getCurrentStoryProgressSnapshot: () => progress },
            });
            await settleNotes();
            const trigger = document.getElementById(
                'mobile-reader-menu-trigger'
            )!;
            // Reached but never opened: the dot is up.
            expect(
                trigger.querySelector('[data-testid="mobile-notes-dot"]')
            ).not.toBeNull();

            // Another document (the standalone Notes page) opened every
            // reached note meanwhile and persisted the record: at the
            // seeded destination every reached key is announced, so
            // opening exactly those keys covers all reached notes.
            const store = getNoteNotifications();
            localStorage.setItem(
                NOTE_NOTIFICATIONS_KEY,
                JSON.stringify({
                    version: 1,
                    announced: [...store.announced],
                    opened: [...store.announced],
                })
            );

            const pageshow = new Event('pageshow');
            Object.defineProperty(pageshow, 'persisted', { value: true });
            window.dispatchEvent(pageshow);
            await tick();
            // The absorbed record marks the notes opened: the dot clears.
            expect(
                trigger.querySelector('[data-testid="mobile-notes-dot"]')
            ).toBeNull();
        });

        it('keeps the unread dot on an ordinary pageshow even when storage holds newer opened keys', async () => {
            stubMatchMedia(true);
            resetNoteNotifications();
            const progress = seedReader({ dialogueIndex: 4 });
            render(ReaderShell, {
                props: { getCurrentStoryProgressSnapshot: () => progress },
            });
            await settleNotes();
            const trigger = document.getElementById(
                'mobile-reader-menu-trigger'
            )!;
            // Reached but never opened: the dot is up.
            expect(
                trigger.querySelector('[data-testid="mobile-notes-dot"]')
            ).not.toBeNull();

            // Another document opened every reached note and persisted the
            // record, but this is an ORDINARY pageshow (no page restore):
            // the shell's non-persisted arm must not merge the on-disk
            // record into this document's in-memory sets.
            const store = getNoteNotifications();
            localStorage.setItem(
                NOTE_NOTIFICATIONS_KEY,
                JSON.stringify({
                    version: 1,
                    announced: [...store.announced],
                    opened: [...store.announced],
                })
            );

            const pageshow = new Event('pageshow');
            Object.defineProperty(pageshow, 'persisted', { value: false });
            window.dispatchEvent(pageshow);
            await tick();
            // No absorb: the reached keys stay unopened in memory, so the
            // dot stays up and nothing is marked opened.
            expect(
                trigger.querySelector('[data-testid="mobile-notes-dot"]')
            ).not.toBeNull();
            expect(getNoteNotifications().opened.size).toBe(0);
        });
    });

    it('defaults to instant for reduced motion and persists explicit speed over that default', async () => {
        const mm = stubMatchMedia(false, true);
        const view = render(ReaderShell);
        await fireEvent.click(
            screen.getByRole('button', { name: 'Open reader settings' })
        );
        expect(screen.getByRole('button', { name: 'Instant' })).toHaveAttribute(
            'aria-pressed',
            'true'
        );
        await fireEvent.click(screen.getByRole('button', { name: 'Normal' }));
        expect(localStorage.getItem(READER_TYPING_SPEED_KEY)).toBe('normal');
        mm.setReducedMotion(false);
        await tick();
        expect(screen.getByRole('button', { name: 'Normal' })).toHaveAttribute(
            'aria-pressed',
            'true'
        );
        view.unmount();
        expect(mm.motionListenerCount()).toBe(0);
    });

    it.each(['desktop', 'mobile', 'visual'])(
        'opens an ending panel from Complete in %s mode',
        async mode => {
            stubMatchMedia(mode === 'mobile');
            if (mode === 'visual')
                localStorage.setItem(READER_MODE_KEY, 'visual');
            readerState.storyId = 'elevator_game';
            readerState.activeFlow = branchFlow;
            readerState.activeChoices = branchChoices;
            readerState.currentSceneId = 'b1a_act3';
            readerState.dialogue = [{ dialogue: 'The end.' }];
            readerState.canGoNext = false;
            const navigate = vi.fn();
            render(ReaderShell, {
                props: {
                    onNavigate: navigate,
                    createVisualRuntime: () => createRuntimeHarness().runtime,
                    getCurrentStoryProgressSnapshot: () =>
                        mapProgress(['act1', 'act2', 'b1a_act3'], ['b1a_act3']),
                },
            });
            await tick();
            await vi.advanceTimersByTimeAsync(1000);
            expect(screen.getByText('Complete')).toBeVisible();
            if (mode === 'mobile')
                await fireEvent.click(
                    screen.getByRole('button', { name: 'Tap to continue' })
                );
            else
                await fireEvent.click(
                    screen.getByRole('button', { name: 'Complete' })
                );
            const panel = screen.getByRole('dialog', { name: 'Ending Act 3' });
            expect(within(panel).getByText('The Elevator Game')).toBeVisible();
            expect(
                within(panel).getByRole('link', { name: 'Back to stories' })
            ).toHaveAttribute('href', '/en/stories');
            // Unlisted terminal scenes keep the plain dialog: no gallery
            // link and no avatar.
            expect(
                within(panel).queryByRole('link', { name: 'View all endings' })
            ).not.toBeInTheDocument();
            expect(
                within(panel).queryByTestId('ending-avatar-fallback')
            ).not.toBeInTheDocument();
            expect(
                within(panel).queryByTestId('ending-avatar-img')
            ).not.toBeInTheDocument();
            expect(screen.getByTestId('reader-ready')).toHaveAttribute('inert');
            await fireEvent.click(
                within(panel).getByRole('button', {
                    name: 'Read this ending again',
                })
            );
            expect(
                screen.queryByRole('dialog', { name: 'Ending Act 3' })
            ).not.toBeInTheDocument();
            expect(navigate).toHaveBeenCalledWith('b1a_act3', 'start');
        }
    );

    describe('listed ending dialog', () => {
        beforeEach(() => {
            // A local apps/web/.env may point PUBLIC_ASSET_BASE_URL at the
            // CDN; keep the avatar on its fallback tile unless a test stubs
            // a host itself.
            vi.stubEnv('PUBLIC_ASSET_BASE_URL', '');
        });

        async function openListedEnding(
            mode: string,
            newEnding: { storyId: string; sceneId: string } | null,
            progress = mapProgress(['act1', 'act2', 'b1a_act4'], ['b1a_act4'])
        ) {
            stubMatchMedia(mode === 'mobile');
            if (mode === 'visual')
                localStorage.setItem(READER_MODE_KEY, 'visual');
            readerState.storyId = 'elevator_game';
            readerState.activeFlow = listedEndingFlow;
            readerState.activeChoices = listedEndingChoices;
            readerState.currentSceneId = 'b1a_act4';
            readerState.dialogue = [{ dialogue: 'The end.' }];
            readerState.canGoNext = false;
            readerState.endingOpen = false;
            readerState.newEnding = newEnding;
            const navigate = vi.fn();
            const view = render(ReaderShell, {
                props: {
                    onNavigate: navigate,
                    createVisualRuntime: () => createRuntimeHarness().runtime,
                    getCurrentStoryProgressSnapshot: () => progress,
                },
            });
            await tick();
            await vi.advanceTimersByTimeAsync(1000);
            if (mode === 'mobile')
                await fireEvent.click(
                    screen.getByRole('button', { name: 'Tap to continue' })
                );
            else
                await fireEvent.click(
                    screen.getByRole('button', { name: 'Complete' })
                );
            return {
                panel: screen.getByRole('dialog', { name: 'Ground Floor' }),
                navigate,
                view,
            };
        }

        it.each(['desktop', 'mobile', 'visual'])(
            'shows the ending name, avatar, count, NEW pill and gallery link in %s mode',
            async mode => {
                const { panel, navigate } = await openListedEnding(mode, {
                    storyId: 'elevator_game',
                    sceneId: 'b1a_act4',
                });

                expect(
                    within(panel).getByRole('heading', {
                        level: 1,
                        name: 'Ground Floor',
                    })
                ).toBeInTheDocument();
                expect(
                    within(panel).getByText('The Elevator Game')
                ).toBeVisible();
                expect(within(panel).getByText('Act 4')).toBeVisible();
                expect(
                    within(panel).getByTestId('ending-avatar-fallback')
                ).toBeInTheDocument();
                expect(
                    within(panel).getByTestId('reader-ending-new')
                ).toHaveTextContent('New');
                expect(
                    within(panel).getByTestId('reader-ending-count')
                ).toHaveTextContent('Ending 1 of 2 found');
                expect(within(panel).getByText('End of story!')).toBeVisible();
                expect(
                    within(panel).getByRole('link', {
                        name: 'View all endings',
                    })
                ).toHaveAttribute('href', '/en/endings?story=elevator_game');
                expect(
                    within(panel).getByRole('button', { name: 'Story map' })
                ).toBeInTheDocument();
                expect(
                    within(panel).getByRole('link', {
                        name: 'Back to stories',
                    })
                ).toHaveAttribute('href', '/en/stories');

                await fireEvent.click(
                    within(panel).getByRole('button', {
                        name: 'Read this ending again',
                    })
                );
                expect(navigate).toHaveBeenCalledWith('b1a_act4', 'start');
                expect(
                    screen.queryByRole('dialog', { name: 'Ground Floor' })
                ).not.toBeInTheDocument();
            }
        );

        it.each(['desktop', 'mobile', 'visual'])(
            'shows the avatar image on a configured asset host and falls back on error in %s mode',
            async mode => {
                vi.stubEnv('PUBLIC_ASSET_BASE_URL', 'https://assets.example/');
                const { panel } = await openListedEnding(mode, {
                    storyId: 'elevator_game',
                    sceneId: 'b1a_act4',
                });

                const img = within(panel).getByTestId('ending-avatar-img');
                expect(img).toHaveAttribute(
                    'src',
                    'https://assets.example/vn/endings/elevator_game/b1a_act4.webp'
                );
                await fireEvent.error(img);
                expect(
                    within(panel).getByTestId('ending-avatar-fallback')
                ).toBeInTheDocument();
                expect(
                    within(panel).queryByTestId('ending-avatar-img')
                ).not.toBeInTheDocument();
            }
        );

        it.each(['desktop', 'mobile', 'visual'])(
            'omits the NEW pill without a first-reach marker in %s mode',
            async mode => {
                const { panel } = await openListedEnding(mode, null);

                expect(
                    within(panel).queryByTestId('reader-ending-new')
                ).not.toBeInTheDocument();
                expect(
                    within(panel).getByTestId('reader-ending-count')
                ).toHaveTextContent('Ending 1 of 2 found');
            }
        );

        it.each(['desktop', 'mobile', 'visual'])(
            'omits the NEW pill when the marker is for another scene or story in %s mode',
            async mode => {
                for (const newEnding of [
                    { storyId: 'elevator_game', sceneId: 'b1b_act4' },
                    { storyId: 'train_adventure', sceneId: 'b1a_act4' },
                ]) {
                    const { panel, view } = await openListedEnding(
                        mode,
                        newEnding
                    );
                    expect(
                        within(panel).queryByTestId('reader-ending-new')
                    ).not.toBeInTheDocument();
                    view.unmount();
                    await tick();
                }
            }
        );

        it('omits the found count when the current ending was not recorded', async () => {
            const { panel } = await openListedEnding(
                'desktop',
                null,
                mapProgress(['act1', 'act2', 'b1a_act4'], ['b1b_act4'])
            );

            expect(
                within(panel).queryByTestId('reader-ending-count')
            ).not.toBeInTheDocument();
        });

        it('refreshes the open found count when ending progress is invalidated', async () => {
            const progress = mapProgress(
                ['act1', 'act2', 'b1a_act4'],
                ['b1a_act4']
            );
            const { panel } = await openListedEnding('desktop', null, progress);
            expect(
                within(panel).getByTestId('reader-ending-count')
            ).toHaveTextContent('Ending 1 of 2 found');

            progress.endings.push('b1b_act4');
            readerState.endingProgressSeq++;
            await tick();

            expect(
                within(panel).getByTestId('reader-ending-count')
            ).toHaveTextContent('Ending 2 of 2 found');
        });

        it('opens the story map directly from a listed ending', async () => {
            const { panel } = await openListedEnding('desktop', null);

            await fireEvent.click(
                within(panel).getByRole('button', { name: 'Story map' })
            );
            await tick();
            await tick();

            expect(
                screen.queryByRole('dialog', { name: 'Ground Floor' })
            ).not.toBeInTheDocument();
            expect(
                screen.getByRole('dialog', { name: 'Story map' })
            ).toBeVisible();
        });

        it('uses the progress snapshot taken when a listed ending opens', async () => {
            stubMatchMedia(false);
            readerState.storyId = 'elevator_game';
            readerState.activeFlow = listedEndingFlow;
            readerState.activeChoices = listedEndingChoices;
            readerState.currentSceneId = 'b1a_act4';
            readerState.dialogue = [{ dialogue: 'The end.' }];
            readerState.canGoNext = false;
            readerState.endingOpen = false;
            let progress = mapProgress(
                ['act1', 'act2', 'b1a_act4'],
                ['b1b_act4']
            );
            render(ReaderShell, {
                props: {
                    createVisualRuntime: () => createRuntimeHarness().runtime,
                    getCurrentStoryProgressSnapshot: () => progress,
                },
            });
            await tick();
            await vi.advanceTimersByTimeAsync(1000);

            progress = mapProgress(
                ['act1', 'act2', 'b1a_act4'],
                ['b1a_act4', 'b1b_act4']
            );
            await fireEvent.click(
                screen.getByRole('button', { name: 'Complete' })
            );
            await tick();

            expect(screen.getByTestId('reader-ending-count')).toHaveTextContent(
                'Ending 2 of 2 found'
            );
        });
    });

    it('opens story map from ending panel', async () => {
        stubMatchMedia(false);
        readerState.storyId = 'elevator_game';
        readerState.activeFlow = branchFlow;
        readerState.activeChoices = branchChoices;
        readerState.currentSceneId = 'b1a_act3';
        readerState.dialogue = [{ dialogue: 'The end.' }];
        readerState.canGoNext = false;
        render(ReaderShell, {
            props: {
                getCurrentStoryProgressSnapshot: () =>
                    mapProgress(['act1', 'act2', 'b1a_act3'], ['b1a_act3']),
            },
        });
        await tick();
        await vi.advanceTimersByTimeAsync(1000);
        await fireEvent.click(screen.getByRole('button', { name: 'Complete' }));
        const panel = screen.getByRole('dialog', { name: 'Ending Act 3' });
        await fireEvent.click(
            within(panel).getByRole('button', { name: /story map/i })
        );
        expect(
            screen.queryByRole('dialog', { name: 'Ending Act 3' })
        ).not.toBeInTheDocument();
        expect(
            screen.getByRole('dialog', { name: /story map/i })
        ).toBeVisible();
    });

    it('closes ending panel on Escape key', async () => {
        stubMatchMedia(false);
        readerState.storyId = 'elevator_game';
        readerState.activeFlow = branchFlow;
        readerState.activeChoices = branchChoices;
        readerState.currentSceneId = 'b1a_act3';
        readerState.dialogue = [{ dialogue: 'The end.' }];
        readerState.canGoNext = false;
        render(ReaderShell, {
            props: {
                getCurrentStoryProgressSnapshot: () =>
                    mapProgress(['act1', 'act2', 'b1a_act3'], ['b1a_act3']),
            },
        });
        await tick();
        await vi.advanceTimersByTimeAsync(1000);
        await fireEvent.click(screen.getByRole('button', { name: 'Complete' }));
        const panel = screen.getByRole('dialog', { name: 'Ending Act 3' });
        await fireEvent.keyDown(panel, { key: 'Tab' });
        expect(panel).toBeVisible();
        await fireEvent.keyDown(panel, { key: 'Escape' });
        expect(
            screen.queryByRole('dialog', { name: 'Ending Act 3' })
        ).not.toBeInTheDocument();
    });

    it('renders ending panel without story map button for linear stories', async () => {
        stubMatchMedia(false);
        readerState.storyId = 'elevator_game';
        readerState.activeFlow = bgmFlow;
        readerState.activeChoices = null;
        readerState.currentSceneId = 'act3';
        readerState.dialogue = [{ dialogue: 'Linear end.' }];
        readerState.canGoNext = false;
        render(ReaderShell);
        await tick();
        await vi.advanceTimersByTimeAsync(1000);
        await fireEvent.click(screen.getByRole('button', { name: 'Complete' }));
        const panel = screen.getByRole('dialog', { name: 'Ending Act 3' });
        expect(
            within(panel).queryByRole('button', { name: /story map/i })
        ).not.toBeInTheDocument();
    });

    it('clears ending panel when position changes and does not reopen on return without Complete', async () => {
        stubMatchMedia(false);
        readerState.storyId = 'elevator_game';
        readerState.activeFlow = branchFlow;
        readerState.activeChoices = branchChoices;
        readerState.currentSceneId = 'b1a_act3';
        readerState.dialogue = [
            { dialogue: 'Line 1.' },
            { dialogue: 'The end.' },
        ];
        readerState.dialogueIndex = 1;
        readerState.canGoNext = false;
        render(ReaderShell, {
            props: {
                getCurrentStoryProgressSnapshot: () =>
                    mapProgress(['act1', 'act2', 'b1a_act3'], ['b1a_act3']),
            },
        });
        await tick();
        await vi.advanceTimersByTimeAsync(1000);
        await fireEvent.click(screen.getByRole('button', { name: 'Complete' }));
        const panel = screen.getByRole('dialog', { name: 'Ending Act 3' });
        expect(panel).toBeVisible();

        // Simulate navigating to previous dialogue line (e.g. browser back)
        readerState.dialogueIndex = 0;
        await tick();
        expect(
            screen.queryByRole('dialog', { name: 'Ending Act 3' })
        ).not.toBeInTheDocument();

        // Simulate navigating forward again to ending line
        readerState.dialogueIndex = 1;
        await tick();
        expect(
            screen.queryByRole('dialog', { name: 'Ending Act 3' })
        ).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Complete' })).toBeVisible();
    });

    it('focuses the dialog heading rather than back link when ending panel opens', async () => {
        stubMatchMedia(false);
        readerState.storyId = 'elevator_game';
        readerState.activeFlow = branchFlow;
        readerState.activeChoices = branchChoices;
        readerState.currentSceneId = 'b1a_act3';
        readerState.dialogue = [{ dialogue: 'The end.' }];
        readerState.dialogueIndex = 0;
        readerState.canGoNext = false;
        render(ReaderShell, {
            props: {
                getCurrentStoryProgressSnapshot: () =>
                    mapProgress(['act1', 'act2', 'b1a_act3'], ['b1a_act3']),
            },
        });
        await tick();
        await vi.advanceTimersByTimeAsync(1000);
        await fireEvent.click(screen.getByRole('button', { name: 'Complete' }));
        const heading = screen.getByRole('heading', {
            level: 1,
            name: 'Ending Act 3',
        });
        expect(document.activeElement).toBe(heading);
        const backLink = screen.getByRole('link', { name: 'Back to stories' });
        expect(document.activeElement).not.toBe(backLink);
    });

    it('closes ending panel via close button and backdrop click', async () => {
        stubMatchMedia(false);
        readerState.storyId = 'elevator_game';
        readerState.activeFlow = branchFlow;
        readerState.activeChoices = branchChoices;
        readerState.currentSceneId = 'b1a_act3';
        readerState.dialogue = [{ dialogue: 'The end.' }];
        readerState.dialogueIndex = 0;
        readerState.canGoNext = false;
        render(ReaderShell, {
            props: {
                getCurrentStoryProgressSnapshot: () =>
                    mapProgress(['act1', 'act2', 'b1a_act3'], ['b1a_act3']),
            },
        });
        await tick();
        await vi.advanceTimersByTimeAsync(1000);
        await fireEvent.click(screen.getByRole('button', { name: 'Complete' }));
        const panel = screen.getByRole('dialog', { name: 'Ending Act 3' });
        expect(panel).toBeVisible();

        // Close via close button (X button) inside dialog
        const closeBtn = within(panel).getByRole('button', {
            name: 'Close ending',
        });
        await fireEvent.click(closeBtn);
        expect(
            screen.queryByRole('dialog', { name: 'Ending Act 3' })
        ).not.toBeInTheDocument();

        // Reopen via Complete
        await fireEvent.click(screen.getByRole('button', { name: 'Complete' }));
        expect(
            screen.getByRole('dialog', { name: 'Ending Act 3' })
        ).toBeVisible();

        // Close via backdrop click
        const backdrop = screen.getByTestId('reader-ending-backdrop');
        await fireEvent.click(backdrop);
        expect(
            screen.queryByRole('dialog', { name: 'Ending Act 3' })
        ).not.toBeInTheDocument();
    });

    it('treats scenes with missing next field as endings and falls back when act name is empty', async () => {
        stubMatchMedia(false);
        const customFlow = {
            start: 'custom_ending',
            nodes: [
                {
                    kind: 'scene',
                    id: 'custom_ending',
                    sceneId: 'custom_ending',
                },
            ],
        } as unknown as StoryFlowConfig;
        readerState.storyId = 'elevator_game';
        readerState.activeFlow = customFlow;
        readerState.activeChoices = null;
        readerState.currentSceneId = 'custom_ending';
        readerState.dialogue = [{ dialogue: 'Custom end.' }];
        readerState.dialogueIndex = 0;
        readerState.canGoNext = false;
        render(ReaderShell);
        await tick();
        await vi.advanceTimersByTimeAsync(1000);
        await fireEvent.click(screen.getByRole('button', { name: 'Complete' }));
        expect(
            screen.getByRole('dialog', { name: 'Ending custom_ending' })
        ).toBeVisible();
    });

    it('does not open ending panel when scene is not terminal', async () => {
        stubMatchMedia(false);
        readerState.storyId = 'elevator_game';
        readerState.activeFlow = bgmFlow;
        readerState.activeChoices = null;
        readerState.currentSceneId = 'act1';
        readerState.dialogue = [{ dialogue: 'Not ending.' }];
        readerState.canGoNext = false;
        const next = vi.fn();
        render(ReaderShell, { props: { onNext: next } });
        await tick();
        await vi.advanceTimersByTimeAsync(1000);
        await fireEvent.click(screen.getByRole('button', { name: 'Complete' }));
        expect(next).not.toHaveBeenCalled();
        expect(
            screen.queryByRole('dialog', { name: /ending/i })
        ).not.toBeInTheDocument();
    });

    it('calls onNext when canGoNext is true', async () => {
        stubMatchMedia(false);
        readerState.storyId = 'elevator_game';
        readerState.activeFlow = branchFlow;
        readerState.activeChoices = branchChoices;
        readerState.currentSceneId = 'act1';
        readerState.dialogue = [{ dialogue: 'First line.' }];
        readerState.canGoNext = true;
        const next = vi.fn();
        render(ReaderShell, {
            props: {
                onNext: next,
            },
        });
        await tick();
        await vi.advanceTimersByTimeAsync(1000);
        await fireEvent.click(
            screen.getByRole('button', { name: 'Next Scene' })
        );
        expect(next).toHaveBeenCalledTimes(1);
    });

    it.each([
        'elevator_game',
        'demon_lord_is_hiring',
        'three_am_laundromat',
        'day_4012',
        'one_pot_before_dawn',
    ])('opens %s in the saved Visual Novel mode', async storyId => {
        stubMatchMedia(false);
        localStorage.setItem(READER_MODE_KEY, 'visual');
        readerState.storyId = storyId;
        render(ReaderShell, {
            props: {
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });
        await tick();
        expect(screen.getByTestId('visual-novel-reader')).toBeInTheDocument();
        expect(localStorage.getItem(READER_MODE_KEY)).toBe('visual');
    });

    it('opens a text-only story as text while keeping the saved Visual Novel choice', async () => {
        // TEXT_ONLY_STORY_IDS is currently empty, so supportsVisualMode is
        // mocked rather than relying on catalog data: the lock is what
        // ReaderShell guarantees when a story declares no visual support.
        mockSupportsVisualMode.mockReturnValue(false);
        stubMatchMedia(false);
        localStorage.setItem(READER_MODE_KEY, 'visual');
        readerState.storyId = 'elevator_game';
        const factory = vi.fn(() => createRuntimeHarness().runtime);
        render(ReaderShell, { props: { createVisualRuntime: factory } });
        await tick();

        expect(
            screen.queryByTestId('visual-novel-reader')
        ).not.toBeInTheDocument();
        expect(screen.queryByTestId('visual-status')).not.toBeInTheDocument();
        expect(factory).not.toHaveBeenCalled();

        await fireEvent.click(
            screen.getByRole('button', { name: 'Open reader settings' })
        );
        expect(
            screen.queryByRole('button', { name: 'Visual Novel' })
        ).not.toBeInTheDocument();
        expect(localStorage.getItem(READER_MODE_KEY)).toBe('visual');
        mockSupportsVisualMode.mockReturnValue(true);
    });

    it('owns a settings modal outside the reader-ready subtree while it is open', async () => {
        stubMatchMedia(false);
        const onIndexChange = vi.fn();
        render(ReaderShell, { props: { onIndexChange } });

        await fireEvent.click(
            screen.getByRole('button', { name: 'Open reader settings' })
        );

        expect(screen.getByTestId('reader-ready')).toHaveAttribute('inert');
        expect(screen.getByTestId('reader-ready')).toHaveAttribute(
            'aria-hidden',
            'true'
        );
        await fireEvent.keyDown(window, { key: 'Enter' });
        expect(onIndexChange).not.toHaveBeenCalled();
    });

    it('keeps shell Settings as the mobile Text escape hatch while the reader is blocking', async () => {
        stubMatchMedia(true);
        render(ReaderShell, { props: { backUrl: '/en/' } });
        await vi.runAllTimersAsync();

        readerState.loadStatus = 'loading';
        await tick();

        const ready = screen.getByTestId('reader-ready');
        expect(ready).toHaveAttribute('inert');
        expect(ready).toHaveAttribute('aria-hidden', 'true');
        expect(
            ready.querySelector('#mobile-reader-menu-trigger')
        ).toBeInTheDocument();
        expect(
            screen.queryByRole('button', { name: 'Open menu' })
        ).not.toBeInTheDocument();

        const settingsTrigger = screen.getByRole('button', {
            name: 'Open reader settings',
        });
        expect(settingsTrigger).toBeEnabled();
        await fireEvent.click(settingsTrigger);

        expect(
            screen.getByRole('link', { name: '← Back to Home' })
        ).toHaveAttribute('href', '/en/');
        expect(
            screen.getByRole('button', { name: 'Visual Novel' })
        ).toBeEnabled();
        expect(screen.getByRole('button', { name: 'Bookmark' })).toBeDisabled();

        await fireEvent.click(
            screen.getByRole('button', { name: 'Close reader settings' })
        );
        await tick();
        expect(settingsTrigger).toHaveFocus();

        readerState.loadStatus = 'ready';
        await tick();
        await tick();

        expect(
            screen.queryByRole('dialog', { name: 'Reader settings' })
        ).not.toBeInTheDocument();
        expect(
            screen.queryByRole('button', { name: 'Open reader settings' })
        ).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Open menu' })).toHaveFocus();
    });

    it('hands Settings focus to the mobile hamburger before responsive removal', async () => {
        const mm = stubMatchMedia(false);
        render(ReaderShell);

        await fireEvent.click(
            screen.getByRole('button', { name: 'Open reader settings' })
        );
        expect(
            screen.getByRole('button', { name: 'Close reader settings' })
        ).toHaveFocus();

        mm.setMatches(true);
        await tick();
        await tick();

        expect(
            screen.queryByRole('dialog', { name: 'Reader settings' })
        ).not.toBeInTheDocument();
        expect(
            screen.queryByRole('button', { name: 'Open reader settings' })
        ).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Open menu' })).toHaveFocus();
    });

    it('forwards the localized backUrl to the desktop Text rail Home link', () => {
        stubMatchMedia(false);
        render(ReaderShell, { props: { backUrl: '/zh/' } });

        expect(
            screen.getByRole('link', { name: 'Back to Home' })
        ).toHaveAttribute('href', '/zh/');
    });

    it('forwards the localized backUrl to the Visual rail Home link', async () => {
        stubMatchMedia(false);
        localStorage.setItem(READER_MODE_KEY, 'visual');
        render(ReaderShell, {
            props: {
                backUrl: '/ja/',
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });

        await waitFor(() =>
            expect(
                screen.getByRole('link', { name: 'Back to Home' })
            ).toHaveAttribute('href', '/ja/')
        );
    });

    it('defaults to Text and restores Visual synchronously without a Text leaf flash', () => {
        stubMatchMedia(false);
        const defaultFactory = vi.fn(() => createRuntimeHarness().runtime);
        const first = render(ReaderShell, {
            props: { createVisualRuntime: defaultFactory },
        });

        expect(
            screen.getByRole('button', { name: 'Open reader settings' })
        ).toBeInTheDocument();
        expect(
            screen.queryByTestId('visual-novel-reader')
        ).not.toBeInTheDocument();
        expect(defaultFactory).not.toHaveBeenCalled();
        first.unmount();

        localStorage.setItem(READER_MODE_KEY, 'visual');
        const persistedHarness = createRuntimeHarness();
        const persistedFactory = vi.fn(() => persistedHarness.runtime);
        render(ReaderShell, {
            props: { createVisualRuntime: persistedFactory },
        });

        expect(
            screen.getByRole('button', { name: 'Open reader settings' })
        ).toBeInTheDocument();
        expect(screen.getByTestId('visual-novel-reader')).toBeInTheDocument();
        // The shell subscribes to hold release identity across leaf unmounts,
        // and the mounted visual leaf subscribes for its layers.
        expect(persistedHarness.subscribe).toHaveBeenCalledTimes(2);
    });

    it.each([
        ['payload', 'ready', true],
        ['initial loading', 'loading', false],
        ['replacement error', 'error', true],
    ] as const)(
        'keeps the mode control interactive during %s',
        async (_label, status, hasPayload) => {
            stubMatchMedia(false);
            readerState.hasActivePayload = hasPayload;
            readerState.activeFlow = hasPayload ? flow : null;
            readerState.loadStatus = status;
            if (status === 'error') {
                readerState.loadError = new StoryLoadError(
                    'load-failed',
                    'failed'
                );
            }

            render(ReaderShell);

            const trigger = screen.getByRole('button', {
                name: 'Open reader settings',
            });
            expect(trigger).toBeEnabled();
            await fireEvent.click(trigger);
            expect(screen.getByRole('button', { name: 'Text' })).toBeEnabled();
            expect(
                screen.getByRole('button', { name: 'Visual Novel' })
            ).toBeEnabled();
        }
    );

    it('preserves the exact nonzero line across mode toggles and breakpoint changes', async () => {
        const mm = stubMatchMedia(false);
        readerState.dialogueIndex = 1;
        const harness = createRuntimeHarness();
        const createRuntime = vi.fn(() => harness.runtime);
        render(ReaderShell, { props: { createVisualRuntime: createRuntime } });
        await vi.runAllTimersAsync();
        expect(screen.getByText('Second dialogue line.')).toBeInTheDocument();

        await chooseReaderMode('Visual Novel');
        await tick();
        expect(screen.getByTestId('visual-novel-reader')).toBeInTheDocument();
        expect(screen.getByText('Second dialogue line.')).toBeInTheDocument();

        mm.setMatches(true);
        await tick();
        expect(screen.getByTestId('visual-novel-reader')).toBeInTheDocument();
        expect(screen.getByText('Second dialogue line.')).toBeInTheDocument();

        await chooseReaderMode('Text');
        await vi.runAllTimersAsync();
        expect(screen.getByLabelText('Tap to continue')).toBeInTheDocument();
        expect(screen.getByText('Second dialogue line.')).toBeInTheDocument();

        mm.setMatches(false);
        await vi.runAllTimersAsync();
        expect(
            screen.queryByLabelText('Tap to continue')
        ).not.toBeInTheDocument();
        expect(screen.getByText('Second dialogue line.')).toBeInTheDocument();
    });

    it('preserves complete visit boundaries and refreshes both backlog languages across preferences and revisits', async () => {
        stubMatchMedia(true);
        localStorage.setItem(READER_SECOND_LANGUAGE_KEY, 'ja');
        localStorage.setItem(READER_TYPING_SPEED_KEY, 'instant');
        readerState.storyId = 'elevator_game';
        readerState.activeFlow = jumpFlow;
        const en = {
            act1: [
                { dialogue: 'EN A1' },
                { dialogue: 'EN A2' },
                { dialogue: 'EN A3 unread' },
            ],
            act2: [
                { dialogue: 'EN B1' },
                { dialogue: 'EN B2' },
                { dialogue: 'EN B3 unread' },
            ],
        };
        const zh = {
            act1: [
                { dialogue: 'ZH A1' },
                { dialogue: 'ZH A2' },
                { dialogue: 'ZH A3 unread' },
            ],
            act2: [
                { dialogue: 'ZH B1' },
                { dialogue: 'ZH B2' },
                { dialogue: 'ZH B3 unread' },
            ],
        };
        const ja = {
            act1: [
                { dialogue: 'JA A1' },
                { dialogue: 'JA A2' },
                { dialogue: 'JA A3 unread' },
            ],
            act2: [
                { dialogue: 'JA B1' },
                { dialogue: 'JA B2' },
                { dialogue: 'JA B3 unread' },
            ],
        };
        let primary = en;
        readerState.dialogue = en.act1;
        readerState.dialogueIndex = 1;
        render(ReaderShell, {
            props: {
                getSceneDialogue: (_story: string, scene: string) =>
                    primary[scene as keyof typeof primary] ?? null,
                loadSecondLanguageContent: async (_story, locale) => ({
                    dialogue: locale === 'ja' ? ja : en,
                    choices: {},
                    flow: jumpFlow,
                    locale,
                    textLocale: locale,
                }),
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });
        await tick();
        readerState.currentSceneId = 'act2';
        readerState.dialogue = en.act2;
        readerState.dialogueIndex = 1;
        await tick();
        await tick();
        await fireEvent.click(
            screen.getByRole('button', { name: 'Open menu' })
        );
        await fireEvent.click(
            screen.getByRole('button', { name: 'Open history' })
        );
        const initialHistory = screen.getByRole('dialog', { name: 'History' });
        expect(
            Array.from(initialHistory.querySelectorAll('li')).map(line =>
                Array.from(line.querySelectorAll('p[lang]')).map(
                    p => p.textContent
                )
            )
        ).toEqual([
            ['EN A1', 'JA A1'],
            ['EN A2', 'JA A2'],
            ['EN B1', 'JA B1'],
            ['EN B2', 'JA B2'],
        ]);
        await fireEvent.click(
            within(initialHistory).getByRole('button', {
                name: 'Close history',
            })
        );

        // Change the primary story payload and the secondary-language preference.
        primary = zh;
        readerState.locale = 'zh';
        readerState.dialogue = zh.act2;
        await tick();
        await fireEvent.click(
            screen.getByRole('button', { name: 'Open menu' })
        );
        await fireEvent.click(
            screen.getByRole('button', { name: 'Reading settings' })
        );
        await fireEvent.click(screen.getByRole('button', { name: 'English' }));
        await tick();
        await tick();

        readerState.currentSceneId = 'act1';
        readerState.dialogue = zh.act1;
        readerState.dialogueIndex = 0;
        await tick();

        const assertHistory = (dialog: HTMLElement) => {
            const lines = Array.from(dialog.querySelectorAll('li'));
            expect(
                lines.map(line => line.querySelector('h3')?.textContent ?? '')
            ).toEqual(['Act 1', '', 'Act 2', '', 'Act 1']);
            expect(
                lines.map(line =>
                    Array.from(line.querySelectorAll('p[lang]')).map(
                        p => p.textContent
                    )
                )
            ).toEqual([
                ['ZH A1', 'EN A1'],
                ['ZH A2', 'EN A2'],
                ['ZH B1', 'EN B1'],
                ['ZH B2', 'EN B2'],
                ['ZH A1', 'EN A1'],
            ]);
        };

        await fireEvent.click(
            screen.getByRole('button', { name: 'Open history' })
        );
        assertHistory(screen.getByRole('dialog', { name: 'History' }));
        await fireEvent.click(
            within(screen.getByRole('dialog', { name: 'History' })).getByRole(
                'button',
                { name: 'Close history' }
            )
        );
        await fireEvent.click(
            screen.getByRole('button', { name: 'Open menu' })
        );
        await fireEvent.click(
            screen.getByRole('button', { name: 'Visual Novel' })
        );
        await tick();
        await fireEvent.click(
            screen.getByRole('button', { name: 'Open history' })
        );
        assertHistory(screen.getByRole('dialog', { name: 'History' }));
    });

    it('plays a forward visual line cue once while the initial line stays silent', async () => {
        stubMatchMedia(false);
        readerState.dialogue = sfxDialogue;
        const sfx = createSfxHarness();
        render(ReaderShell, {
            props: {
                createSfxPlayer: () => sfx.player,
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });

        expect(sfx.player.play).not.toHaveBeenCalled();
        await chooseReaderMode('Visual Novel');
        readerState.dialogueIndex = 1;
        await tick();

        expect(sfx.player.play).toHaveBeenCalledOnce();
        expect(sfx.player.play).toHaveBeenCalledWith('door-open');
    });

    it('does not replay visual voice or SFX when changing speed or revealing a line', async () => {
        stubMatchMedia(false);
        localStorage.setItem(READER_MODE_KEY, 'visual');
        localStorage.setItem(READER_TYPING_SPEED_KEY, 'normal');
        const text = 'A long spoken line. '.repeat(20).trim();
        readerState.dialogue = [
            { dialogue: 'First line.' },
            { dialogue: text, sfx: 'door-open' },
            { dialogue: 'Next line.', sfx: 'next-cue' },
        ];
        const sfx = createSfxHarness();
        const voice = {
            load: vi.fn(() => Promise.resolve(true)),
            play: vi.fn(),
            has: vi.fn(() => false),
            resume: vi.fn(),
            stop: vi.fn(),
            dispose: vi.fn(),
        };
        const onIndexChange = vi.fn((index: number) => {
            readerState.dialogueIndex = index;
        });
        const onNext = vi.fn();
        render(ReaderShell, {
            props: {
                createSfxPlayer: () => sfx.player,
                createVoicePlayer: () => voice,
                createVisualRuntime: () => createRuntimeHarness().runtime,
                createAudioRuntime: () => null,
                onIndexChange,
                onNext,
            },
        });
        await tick();
        await fireEvent.click(
            screen.getByRole('button', { name: 'Reveal text' })
        );
        await vi.advanceTimersByTimeAsync(30);
        await fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
        await tick();
        expect(readerState.dialogueIndex).toBe(1);
        expect(sfx.player.play).toHaveBeenCalledTimes(1);
        expect(sfx.player.play).toHaveBeenLastCalledWith('door-open');
        expect(voice.play).toHaveBeenLastCalledWith('act1', 1);
        expect(
            voice.play.mock.calls.filter(
                ([scene, index]) => scene === 'act1' && index === 1
            )
        ).toHaveLength(1);
        const voiceCalls = voice.play.mock.calls.length;

        await fireEvent.click(
            screen.getByRole('button', { name: 'Open reader settings' })
        );
        await fireEvent.click(screen.getByRole('button', { name: 'Fast' }));
        await fireEvent.click(
            screen.getByRole('button', { name: 'Close reader settings' })
        );
        expect(voice.play).toHaveBeenCalledTimes(voiceCalls);
        expect(sfx.player.play).toHaveBeenCalledTimes(1);
        await fireEvent.click(
            screen.getByRole('button', { name: 'Reveal text' })
        );
        await vi.advanceTimersByTimeAsync(30);
        expect(screen.getByText(text)).toBeInTheDocument();
        expect(readerState.dialogueIndex).toBe(1);
        expect(onIndexChange).toHaveBeenCalledTimes(1);
        expect(onIndexChange).toHaveBeenLastCalledWith(1);
        expect(onNext).not.toHaveBeenCalled();
        expect(voice.play).toHaveBeenCalledTimes(voiceCalls);
        expect(sfx.player.play).toHaveBeenCalledTimes(1);

        await fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
        await tick();
        expect(readerState.dialogueIndex).toBe(2);
        expect(onIndexChange).toHaveBeenCalledTimes(2);
        expect(onIndexChange).toHaveBeenLastCalledWith(2);
        expect(voice.play).toHaveBeenCalledTimes(voiceCalls + 1);
        expect(voice.play).toHaveBeenLastCalledWith('act1', 2);
        expect(
            voice.play.mock.calls.filter(
                ([scene, index]) => scene === 'act1' && index === 2
            )
        ).toHaveLength(1);
        expect(sfx.player.play).toHaveBeenCalledTimes(2);
        expect(sfx.player.play).toHaveBeenLastCalledWith('next-cue');
        expect(onNext).not.toHaveBeenCalled();
    });

    it('keeps one SFX player across responsive remounts without replaying the current position', async () => {
        const mm = stubMatchMedia(false);
        readerState.dialogue = sfxDialogue;
        readerState.dialogueIndex = 1;
        localStorage.setItem(READER_MODE_KEY, 'visual');
        const sfx = createSfxHarness();
        const createSfxPlayer = vi.fn(() => sfx.player);
        render(ReaderShell, {
            props: {
                createSfxPlayer,
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });

        expect(createSfxPlayer).toHaveBeenCalledOnce();
        expect(sfx.player.play).not.toHaveBeenCalled();
        mm.setMatches(true);
        await tick();
        mm.setMatches(false);
        await tick();

        expect(createSfxPlayer).toHaveBeenCalledOnce();
        expect(sfx.player.play).not.toHaveBeenCalled();
    });

    it('does not play a cue for a non-adjacent scene jump', async () => {
        stubMatchMedia(false);
        readerState.dialogue = sfxDialogue;
        readerState.activeFlow = jumpFlow;
        localStorage.setItem(READER_MODE_KEY, 'visual');
        const sfx = createSfxHarness();
        render(ReaderShell, {
            props: {
                createSfxPlayer: () => sfx.player,
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });

        readerState.currentSceneId = 'act3';
        readerState.dialogue = [sfxDialogue[1]];
        await tick();

        expect(sfx.player.play).not.toHaveBeenCalled();
    });

    it('speaks each new visual line by position and stays quiet in Text mode', async () => {
        stubMatchMedia(false);
        readerState.dialogue = mockDialogue;
        const voice = {
            load: vi.fn(() => Promise.resolve(true)),
            play: vi.fn(),
            has: vi.fn(() => false),
            resume: vi.fn(),
            stop: vi.fn(),
            dispose: vi.fn(),
        };
        render(ReaderShell, {
            props: {
                createVoicePlayer: () => voice,
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });

        readerState.dialogueIndex = 1;
        await tick();
        expect(voice.play).not.toHaveBeenCalled();

        await chooseReaderMode('Visual Novel');
        expect(voice.load).toHaveBeenCalledWith('the_seventh_mirror');
        await tick();
        // The line already on screen speaks once its index has loaded.
        expect(voice.play).toHaveBeenLastCalledWith(
            readerState.currentSceneId,
            1
        );
        readerState.dialogueIndex = 2;
        await tick();
        expect(voice.play).toHaveBeenCalledWith(readerState.currentSceneId, 2);

        await chooseReaderMode('Text');
        expect(voice.stop).toHaveBeenCalled();
    });

    it('turns Voice off and back on from reader settings', async () => {
        stubMatchMedia(false);
        readerState.dialogue = mockDialogue;
        localStorage.setItem(READER_MODE_KEY, 'visual');
        const voice = {
            load: vi.fn(() => Promise.resolve(true)),
            play: vi.fn(),
            has: vi.fn(() => false),
            resume: vi.fn(),
            stop: vi.fn(),
            dispose: vi.fn(),
        };
        render(ReaderShell, {
            props: {
                createVoicePlayer: () => voice,
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });

        await fireEvent.click(
            screen.getByRole('button', { name: 'Open reader settings' })
        );
        const toggle = screen.getByRole('button', { name: 'Voice' });
        voice.stop.mockClear();
        await fireEvent.click(toggle);
        expect(toggle).toHaveAttribute('aria-pressed', 'false');
        expect(toggle).toHaveTextContent('Off');
        expect(voice.stop).toHaveBeenCalled();
        expect(localStorage.getItem('aquila:voice-enabled:v1')).toBe('false');

        voice.play.mockClear();
        await fireEvent.click(toggle);
        expect(toggle).toHaveAttribute('aria-pressed', 'true');
        expect(localStorage.getItem('aquila:voice-enabled:v1')).toBe('true');
        await tick();
        // Turning Voice back on speaks the line still on screen.
        expect(voice.play).toHaveBeenCalledWith(
            readerState.currentSceneId,
            readerState.dialogueIndex
        );
    });

    it('replays a voiced line from History while Voice is on', async () => {
        stubMatchMedia(false);
        readerState.dialogue = mockDialogue;
        readerState.dialogueIndex = 2;
        localStorage.setItem(READER_MODE_KEY, 'visual');
        const voice = {
            load: vi.fn(() => Promise.resolve(true)),
            play: vi.fn(),
            has: vi.fn(
                (sceneId: string, index: number) =>
                    sceneId === 'act1' && index === 1
            ),
            resume: vi.fn(),
            stop: vi.fn(),
            dispose: vi.fn(),
        };
        render(ReaderShell, {
            props: {
                createVoicePlayer: () => voice,
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });
        await tick();
        await tick();

        await fireEvent.click(
            screen.getByRole('button', { name: 'Open history' })
        );
        const history = screen.getByRole('dialog', { name: 'History' });
        const replay = within(history).getByRole('button', {
            name: 'Play voice',
        });
        expect(replay.closest('li')).toHaveTextContent('Second dialogue line.');
        voice.play.mockClear();
        await fireEvent.click(replay);
        expect(voice.play).toHaveBeenCalledOnce();
        expect(voice.play).toHaveBeenCalledWith('act1', 1);

        // Voice off: History still lists the lines but offers no replay.
        await fireEvent.click(
            within(history).getByRole('button', { name: 'Close history' })
        );
        await fireEvent.click(
            screen.getByRole('button', { name: 'Open reader settings' })
        );
        await fireEvent.click(screen.getByRole('button', { name: 'Voice' }));
        await fireEvent.click(
            screen.getByRole('button', { name: 'Close reader settings' })
        );
        await fireEvent.click(
            screen.getByRole('button', { name: 'Open history' })
        );
        expect(
            screen.getByRole('dialog', { name: 'History' })
        ).toHaveTextContent('Second dialogue line.');
        expect(
            screen.queryByRole('button', { name: 'Play voice' })
        ).not.toBeInTheDocument();
    });

    it('replays History lines through the real voice player', async () => {
        stubMatchMedia(false);
        readerState.dialogue = mockDialogue;
        readerState.dialogueIndex = 2;
        localStorage.setItem(READER_MODE_KEY, 'visual');
        const audio = { play: vi.fn(() => Promise.resolve()), pause: vi.fn() };
        const createAudio = vi.fn(() => audio);
        const fetchImpl = vi.fn(
            async () =>
                new Response(
                    JSON.stringify({
                        schemaVersion: 2,
                        language: 'ja',
                        scenes: {
                            act1: ['01fa4da79b470a', '1607a6b16ad510', null],
                        },
                    })
                )
        );
        render(ReaderShell, {
            props: {
                createVoicePlayer: () =>
                    createRealVoicePlayer({
                        baseUrl: 'https://assets.example/vn/voice',
                        fetchImpl,
                        createAudio,
                    }),
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });
        await waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce());

        await fireEvent.click(
            screen.getByRole('button', { name: 'Open history' })
        );
        const history = screen.getByRole('dialog', { name: 'History' });
        // Two lines have a take; the third has none.
        const buttons = await within(history).findAllByRole('button', {
            name: 'Play voice',
        });
        expect(buttons).toHaveLength(2);
        expect(createAudio).not.toHaveBeenCalled();

        await fireEvent.click(buttons[1]);
        expect(createAudio).toHaveBeenCalledOnce();
        expect(createAudio).toHaveBeenCalledWith(
            'https://assets.example/vn/voice/the_seventh_mirror/1607a6b16ad510.mp3'
        );
        expect(audio.play).toHaveBeenCalledOnce();
    });

    it('waits for the voice index again when returning to a story', async () => {
        stubMatchMedia(false);
        readerState.dialogue = mockDialogue;
        readerState.dialogueIndex = 2;
        localStorage.setItem(READER_MODE_KEY, 'visual');
        let finishReturn: (ready: boolean) => void = () => {};
        const voice = {
            load: vi
                .fn()
                .mockResolvedValueOnce(true)
                .mockResolvedValueOnce(false)
                .mockImplementationOnce(
                    () => new Promise<boolean>(done => (finishReturn = done))
                ),
            play: vi.fn(),
            has: vi.fn(
                (sceneId: string, index: number) =>
                    sceneId === 'act1' && index === 1
            ),
            resume: vi.fn(),
            stop: vi.fn(),
            dispose: vi.fn(),
        };
        render(ReaderShell, {
            props: {
                createVoicePlayer: () => voice,
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });
        await tick();
        await tick();

        readerState.storyId = 'train_adventure';
        await tick();
        await tick();
        readerState.storyId = 'the_seventh_mirror';
        await tick();
        expect(voice.load).toHaveBeenCalledTimes(3);

        // The player dropped this story's index when the other one loaded,
        // so History must not offer a replay until it is back.
        await fireEvent.click(
            screen.getByRole('button', { name: 'Open history' })
        );
        const history = screen.getByRole('dialog', { name: 'History' });
        expect(
            within(history).queryByRole('button', { name: 'Play voice' })
        ).not.toBeInTheDocument();

        finishReturn(true);
        expect(
            await within(history).findByRole('button', { name: 'Play voice' })
        ).toBeInTheDocument();
    });

    it('retries a blocked voice line on the first reader gesture', async () => {
        stubMatchMedia(false);
        readerState.dialogue = mockDialogue;
        localStorage.setItem(READER_MODE_KEY, 'visual');
        const voice = {
            load: vi.fn(() => Promise.resolve(true)),
            play: vi.fn(),
            has: vi.fn(() => false),
            resume: vi.fn(),
            stop: vi.fn(),
            dispose: vi.fn(),
        };
        render(ReaderShell, {
            props: {
                createVoicePlayer: () => voice,
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });

        await fireEvent.pointerDown(screen.getByTestId('reader-ready'));
        expect(voice.resume).toHaveBeenCalledOnce();
    });

    it('stops SFX when switching from Visual to Text', async () => {
        stubMatchMedia(false);
        localStorage.setItem(READER_MODE_KEY, 'visual');
        const sfx = createSfxHarness();
        render(ReaderShell, {
            props: {
                createSfxPlayer: () => sfx.player,
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });

        await chooseReaderMode('Text');

        expect(sfx.player.stop).toHaveBeenCalledOnce();
    });

    it('stops on disable and does not replay the current line when re-enabled', async () => {
        stubMatchMedia(false);
        readerState.dialogue = sfxDialogue;
        readerState.dialogueIndex = 1;
        localStorage.setItem(READER_MODE_KEY, 'visual');
        const sfx = createSfxHarness();
        render(ReaderShell, {
            props: {
                createSfxPlayer: () => sfx.player,
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });

        await fireEvent.click(
            screen.getByRole('button', { name: 'Open reader settings' })
        );
        const toggle = screen.getByRole('button', { name: 'Sound effects' });
        await fireEvent.click(toggle);
        expect(sfx.player.stop).toHaveBeenCalledOnce();
        expect(toggle).toHaveAttribute('aria-pressed', 'false');

        await fireEvent.click(toggle);
        expect(toggle).toHaveAttribute('aria-pressed', 'true');
        expect(sfx.player.play).not.toHaveBeenCalled();
    });

    it('stops on story replacement without playing the replacement line', async () => {
        stubMatchMedia(false);
        readerState.dialogue = sfxDialogue;
        localStorage.setItem(READER_MODE_KEY, 'visual');
        const sfx = createSfxHarness();
        render(ReaderShell, {
            props: {
                createSfxPlayer: () => sfx.player,
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });

        readerState.storyId = 'replacement_story';
        readerState.currentSceneId = 'replacement';
        readerState.dialogue = [sfxDialogue[1]];
        await tick();

        expect(sfx.player.stop).toHaveBeenCalledOnce();
        expect(sfx.player.play).not.toHaveBeenCalled();
    });

    it('disposes the SFX player once on unmount', () => {
        stubMatchMedia(false);
        const sfx = createSfxHarness();
        const view = render(ReaderShell, {
            props: { createSfxPlayer: () => sfx.player },
        });

        view.unmount();

        expect(sfx.player.dispose).toHaveBeenCalledOnce();
    });

    it('does not attempt an audio runtime when both channels are disabled', async () => {
        stubMatchMedia(false);
        localStorage.setItem(READER_MODE_KEY, 'visual');
        localStorage.setItem('aquila:sfx-enabled:v1', 'false');
        localStorage.setItem('aquila:bgm-enabled:v1', 'false');
        const audio = createAudioRuntimeHarness();
        const createAudioRuntime = vi.fn(() => audio.runtime);

        render(ReaderShell, {
            props: {
                createAudioRuntime,
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });
        await tick();

        expect(createAudioRuntime).not.toHaveBeenCalled();
        expect(audio.loadActiveRelease).not.toHaveBeenCalled();
    });

    it('creates the local audio runtime before a user-driven playback transition', async () => {
        stubMatchMedia(false);
        localStorage.setItem(READER_MODE_KEY, 'visual');
        readerState.dialogue = sfxDialogue;
        const release = deferred<RuntimeReleaseIdentity | null>();
        const audio = createAudioRuntimeHarness(release.promise);
        const createAudioRuntime = vi.fn(() => audio.runtime);
        const sfx = createSfxHarness();

        render(ReaderShell, {
            props: {
                createAudioRuntime,
                createSfxPlayer: () => sfx.player,
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });
        await tick();

        expect(createAudioRuntime).toHaveBeenCalledOnce();
        expect(audio.loadActiveRelease).toHaveBeenCalledOnce();

        readerState.dialogueIndex = 1;
        await tick();
        expect(sfx.player.play).not.toHaveBeenCalled();

        release.resolve(AUDIO_RELEASE_IDENTITY);
        await Promise.resolve();
        await tick();
        // The delayed SFX is dropped, not replayed from release completion —
        // replaying would call play() outside the user gesture (P1 Safari fix).
        expect(sfx.player.play).not.toHaveBeenCalled();
    });

    it('passes distinct resolved SFX and BGM URLs to the real players', async () => {
        stubMatchMedia(false);
        localStorage.setItem(READER_MODE_KEY, 'visual');
        readerState.dialogue = [
            {
                characterId: 'narrator',
                dialogue: 'Start',
                bgm: 'dawn-apartment',
            },
            { characterId: 'narrator', dialogue: 'Cue', sfx: 'door-open' },
        ];
        const audio = createAudioRuntimeHarness();
        const createAudio = vi.fn((src: string) => fakeAudio(src));

        render(ReaderShell, {
            props: {
                createAudioRuntime: () => audio.runtime,
                createSfxPlayer: (_create, resolve) =>
                    createDefaultSfxPlayer(createAudio, resolve),
                createBgmPlayer: (_create, resolve) =>
                    createDefaultBgmPlayer(createAudio, resolve),
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });
        await waitFor(() => expect(audio.loadActiveRelease).toHaveBeenCalled());
        await Promise.resolve();
        await tick();

        await fireEvent.pointerDown(screen.getByTestId('reader-ready'));
        readerState.dialogueIndex = 1;
        await tick();

        expect(createAudio).toHaveBeenCalledWith(
            'https://audio.example/bgm/dawn-apartment.mp3'
        );
        expect(createAudio).toHaveBeenCalledWith(
            'https://audio.example/sfx/door-open.mp3'
        );
    });

    it('renders the first accepted audio release identity on reader-ready', async () => {
        stubMatchMedia(false);
        localStorage.setItem(READER_MODE_KEY, 'visual');
        const audio = createAudioRuntimeHarness();

        render(ReaderShell, {
            props: {
                createAudioRuntime: () => audio.runtime,
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });

        const host = screen.getByTestId('reader-ready');
        await waitFor(() =>
            expect(host).toHaveAttribute(
                'data-audio-release-id',
                AUDIO_RELEASE_IDENTITY.releaseId
            )
        );
        expect(host).toHaveAttribute(
            'data-audio-environment',
            AUDIO_RELEASE_IDENTITY.assetEnvironment
        );
        expect(host).toHaveAttribute(
            'data-audio-preview-id',
            AUDIO_RELEASE_IDENTITY.previewId as string
        );
        expect(host).toHaveAttribute(
            'data-audio-manifest-sha256',
            AUDIO_RELEASE_IDENTITY.manifestSha256
        );
    });

    it('retains a forward SFX during first load and drops it after leaving the destination', async () => {
        stubMatchMedia(false);
        localStorage.setItem(READER_MODE_KEY, 'visual');
        readerState.dialogue = sfxDialogue;
        const release = deferred<RuntimeReleaseIdentity | null>();
        const audio = createAudioRuntimeHarness(release.promise);
        const sfx = createSfxHarness();
        render(ReaderShell, {
            props: {
                createAudioRuntime: () => audio.runtime,
                createSfxPlayer: () => sfx.player,
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });
        await tick();

        readerState.dialogueIndex = 1;
        await tick();
        expect(sfx.player.play).not.toHaveBeenCalled();

        readerState.dialogueIndex = 0;
        await tick();
        release.resolve(AUDIO_RELEASE_IDENTITY);
        await Promise.resolve();
        await tick();
        expect(sfx.player.play).not.toHaveBeenCalled();
    });

    it('drops a delayed SFX after leaving and returning to its destination', async () => {
        stubMatchMedia(false);
        localStorage.setItem(READER_MODE_KEY, 'visual');
        readerState.dialogue = sfxDialogueWithReturn;
        const release = deferred<RuntimeReleaseIdentity | null>();
        const audio = createAudioRuntimeHarness(release.promise);
        const sfx = createSfxHarness();
        render(ReaderShell, {
            props: {
                createAudioRuntime: () => audio.runtime,
                createSfxPlayer: () => sfx.player,
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });
        await tick();

        readerState.dialogueIndex = 1;
        await tick();
        expect(sfx.player.play).not.toHaveBeenCalled();

        readerState.dialogueIndex = 2;
        await tick();
        expect(sfx.player.play).not.toHaveBeenCalled();

        readerState.dialogueIndex = 1;
        await tick();
        release.resolve(AUDIO_RELEASE_IDENTITY);
        await Promise.resolve();
        await tick();
        expect(sfx.player.play).not.toHaveBeenCalled();
    });

    it('completes an activated BGM gesture after first load without autoplaying otherwise', async () => {
        stubMatchMedia(false);
        localStorage.setItem(READER_MODE_KEY, 'visual');
        readerState.dialogue = bgmDialogue;
        const release = deferred<RuntimeReleaseIdentity | null>();
        const audio = createAudioRuntimeHarness(release.promise);
        const bgm = createBgmHarness();
        const firstView = render(ReaderShell, {
            props: {
                createAudioRuntime: () => audio.runtime,
                createBgmPlayer: () => bgm.player,
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });
        await tick();

        await fireEvent.pointerDown(screen.getByTestId('reader-ready'));
        expect(bgm.player.play).not.toHaveBeenCalled();
        release.resolve(AUDIO_RELEASE_IDENTITY);
        await Promise.resolve();
        await tick();
        // BGM is not replayed from release completion — that would call play()
        // outside the user gesture (P1 Safari fix). The next eligible reader
        // interaction starts armed BGM now that the runtime is ready.
        expect(bgm.player.play).not.toHaveBeenCalled();
        await fireEvent.pointerDown(screen.getByTestId('reader-ready'));
        expect(bgm.player.play).toHaveBeenCalledWith('dawn-apartment');

        firstView.unmount();
        bgm.player.play.mockClear();
        const noGestureRelease = deferred<RuntimeReleaseIdentity | null>();
        const noGestureAudio = createAudioRuntimeHarness(
            noGestureRelease.promise
        );
        const noGestureBgm = createBgmHarness();
        const view = render(ReaderShell, {
            props: {
                createAudioRuntime: () => noGestureAudio.runtime,
                createBgmPlayer: () => noGestureBgm.player,
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });
        await tick();
        noGestureRelease.resolve(AUDIO_RELEASE_IDENTITY);
        await Promise.resolve();
        await tick();
        expect(noGestureBgm.player.play).not.toHaveBeenCalled();
        view.unmount();
    });

    it('soft-revalidates audio without replaying and leaves dialogue progression silent', async () => {
        stubMatchMedia(false);
        localStorage.setItem(READER_MODE_KEY, 'visual');
        readerState.dialogue = bgmDialogue;
        const audio = createAudioRuntimeHarness();
        const bgm = createBgmHarness();
        render(ReaderShell, {
            props: {
                createAudioRuntime: () => audio.runtime,
                createBgmPlayer: () => bgm.player,
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });
        await waitFor(() => expect(audio.loadActiveRelease).toHaveBeenCalled());
        await Promise.resolve();
        await tick();
        audio.softRevalidate.mockClear();
        bgm.player.play.mockClear();

        document.dispatchEvent(new Event('visibilitychange'));
        await tick();
        expect(audio.softRevalidate).toHaveBeenCalledOnce();
        expect(bgm.player.play).not.toHaveBeenCalled();

        readerState.dialogueIndex = 1;
        await tick();
        expect(audio.softRevalidate).toHaveBeenCalledOnce();
        expect(bgm.player.play).not.toHaveBeenCalled();
    });

    it('does not soft-revalidate audio on visibility change during initial load and drops the queued SFX', async () => {
        stubMatchMedia(false);
        localStorage.setItem(READER_MODE_KEY, 'visual');
        readerState.dialogue = sfxDialogue;
        const release = deferred<RuntimeReleaseIdentity | null>();
        const audio = createAudioRuntimeHarness(release.promise);
        const sfx = createSfxHarness();

        render(ReaderShell, {
            props: {
                createAudioRuntime: () => audio.runtime,
                createSfxPlayer: () => sfx.player,
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });
        await tick();
        readerState.dialogueIndex = 1;
        await tick();
        expect(sfx.player.play).not.toHaveBeenCalled();

        document.dispatchEvent(new Event('visibilitychange'));
        await Promise.resolve();
        await tick();

        release.resolve(AUDIO_RELEASE_IDENTITY);
        await Promise.resolve();
        await tick();

        // The !audioInitialLoadPending guard prevents softRevalidate during
        // initial load. The queued SFX is dropped on release completion, not
        // replayed (P1 Safari fix — play() must stay within the user gesture).
        expect(audio.softRevalidate).not.toHaveBeenCalled();
        expect(sfx.player.play).not.toHaveBeenCalled();
    });

    it('defers a newly selected BGM cue until the initial load completes', async () => {
        stubMatchMedia(false);
        localStorage.setItem(READER_MODE_KEY, 'visual');
        readerState.dialogue = [
            { characterId: 'narrator', dialogue: 'Cue-less start.' },
            {
                characterId: 'narrator',
                dialogue: 'BGM begins here.',
                bgm: 'dawn-apartment',
            },
        ];
        const release = deferred<RuntimeReleaseIdentity | null>();
        const audio = createAudioRuntimeHarness(release.promise);
        const bgm = createBgmHarness();

        render(ReaderShell, {
            props: {
                createAudioRuntime: () => audio.runtime,
                createBgmPlayer: () => bgm.player,
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });
        await tick();

        await fireEvent.pointerDown(screen.getByTestId('reader-ready'));
        readerState.dialogueIndex = 1;
        await tick();
        expect(bgm.player.play).not.toHaveBeenCalled();

        release.resolve(AUDIO_RELEASE_IDENTITY);
        await Promise.resolve();
        await tick();
        // BGM is not replayed from release completion (P1 Safari fix). The
        // next pointerdown starts armed BGM now that the runtime is ready.
        expect(bgm.player.play).not.toHaveBeenCalled();
        await fireEvent.pointerDown(screen.getByTestId('reader-ready'));
        expect(bgm.player.play).toHaveBeenCalledWith('dawn-apartment');
    });

    it('detaches and disposes both runtimes together during story replacement', async () => {
        stubMatchMedia(false);
        localStorage.setItem(READER_MODE_KEY, 'visual');
        const visual = createRuntimeHarness();
        const audio = createAudioRuntimeHarness();
        const events: string[] = [];
        visual.dispose.mockImplementation(async () => {
            events.push('visual-dispose');
        });
        audio.dispose.mockImplementation(() => {
            events.push('audio-dispose');
        });
        const nextVisual = createRuntimeHarness();
        const nextAudio = createAudioRuntimeHarness();
        const createVisualRuntime = vi
            .fn()
            .mockReturnValueOnce(visual.runtime)
            .mockReturnValueOnce(nextVisual.runtime);
        const createAudioRuntime = vi
            .fn()
            .mockReturnValueOnce(audio.runtime)
            .mockReturnValueOnce(nextAudio.runtime);

        render(ReaderShell, {
            props: {
                createVisualRuntime,
                createAudioRuntime,
            },
        });
        await tick();
        readerState.storyId = 'replacement_story';
        await tick();
        await Promise.resolve();
        await tick();

        expect(audio.dispose).toHaveBeenCalledOnce();
        expect(visual.dispose).toHaveBeenCalledOnce();
        expect(events).toEqual(['audio-dispose', 'visual-dispose']);
        expect(createVisualRuntime).toHaveBeenCalledTimes(2);
        expect(createAudioRuntime).toHaveBeenCalledTimes(2);
    });

    it('keeps audio players and runtime across responsive remounts', async () => {
        const mm = stubMatchMedia(false);
        localStorage.setItem(READER_MODE_KEY, 'visual');
        const audio = createAudioRuntimeHarness();
        const createAudioRuntime = vi.fn(() => audio.runtime);
        const sfx = createSfxHarness();
        const bgm = createBgmHarness();
        const createSfxPlayer = vi.fn(() => sfx.player);
        const createBgmPlayer = vi.fn(() => bgm.player);

        render(ReaderShell, {
            props: {
                createAudioRuntime,
                createSfxPlayer,
                createBgmPlayer,
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });
        await tick();
        mm.setMatches(true);
        await tick();
        mm.setMatches(false);
        await tick();

        expect(createAudioRuntime).toHaveBeenCalledOnce();
        expect(createSfxPlayer).toHaveBeenCalledOnce();
        expect(createBgmPlayer).toHaveBeenCalledOnce();
        expect(audio.loadActiveRelease).toHaveBeenCalledOnce();
        expect(sfx.player.play).not.toHaveBeenCalled();
        expect(bgm.player.play).not.toHaveBeenCalled();
    });

    it('does not autoplay the restored BGM until the reader-ready host is activated', async () => {
        stubMatchMedia(false);
        readerState.dialogue = bgmDialogue;
        readerState.dialogueIndex = 1;
        const bgm = createBgmHarness();
        renderVisualWithBgm(bgm, {
            createAudioRuntime: () => createAudioRuntimeHarness().runtime,
        });
        await tick();
        await Promise.resolve();
        await tick();

        expect(bgm.player.play).not.toHaveBeenCalled();
        await fireEvent.pointerDown(screen.getByTestId('reader-ready'));
        expect(bgm.player.play).toHaveBeenCalledWith('dawn-apartment');
    });

    it.each(['Enter', ' '] as const)(
        'activates restored BGM from an unmodified %s body key',
        async key => {
            stubMatchMedia(false);
            readerState.dialogue = bgmDialogue;
            readerState.dialogueIndex = 1;
            const bgm = createBgmHarness();
            renderVisualWithBgm(bgm, {
                createAudioRuntime: () => createAudioRuntimeHarness().runtime,
            });
            await tick();
            await Promise.resolve();
            await tick();

            await fireEvent.keyDown(document.body, { key });
            expect(bgm.player.play).toHaveBeenCalledWith('dawn-apartment');
        }
    );

    it('filters non-activation keys, modified keys, and interactive targets', async () => {
        stubMatchMedia(false);
        readerState.dialogue = bgmDialogue;
        const bgm = createBgmHarness();
        renderVisualWithBgm(bgm);

        await fireEvent.keyDown(document.body, { key: 'ArrowDown' });
        await fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true });
        await fireEvent.click(
            screen.getByRole('button', { name: 'Open reader settings' })
        );
        await fireEvent.keyDown(screen.getByRole('button', { name: 'Text' }), {
            key: 'Enter',
        });

        expect(bgm.player.play).not.toHaveBeenCalled();
    });

    it('does not activate BGM when an unmodified Enter lands on an interactive target while settings are closed', async () => {
        stubMatchMedia(false);
        readerState.dialogue = bgmDialogue;
        readerState.dialogueIndex = 0;
        const bgm = createBgmHarness();
        renderVisualWithBgm(bgm);

        // Settings are closed (leafDisabled is false) and the reader is in
        // visual mode, so handleBgmActivationKey reaches the interactive-
        // target guard. The settings trigger is a button, so the keydown
        // must be filtered out before activateBgm runs.
        await fireEvent.keyDown(
            screen.getByRole('button', { name: 'Open reader settings' }),
            { key: 'Enter' }
        );

        expect(bgm.player.play).not.toHaveBeenCalled();
    });

    it('activates BGM when the Continue button is clicked', async () => {
        stubMatchMedia(false);
        readerState.dialogue = bgmDialogue;
        readerState.dialogueIndex = 0;
        const bgm = createBgmHarness();
        renderVisualWithBgm(bgm);
        await vi.runAllTimersAsync();

        const continueButton = screen.getByRole('button', {
            name: 'Continue',
        });
        await fireEvent.pointerDown(continueButton);
        expect(bgm.player.play).toHaveBeenCalledWith('dawn-apartment');
    });

    it('activates BGM when Enter lands on a focused Continue button', async () => {
        stubMatchMedia(false);
        readerState.dialogue = bgmDialogue;
        readerState.dialogueIndex = 0;
        const bgm = createBgmHarness();
        renderVisualWithBgm(bgm);
        await vi.runAllTimersAsync();

        const continueButton = screen.getByRole('button', {
            name: 'Continue',
        });
        continueButton.focus();
        await fireEvent.keyDown(continueButton, { key: 'Enter' });
        expect(bgm.player.play).toHaveBeenCalledWith('dawn-apartment');
    });

    it('activates BGM when the Choose button is clicked', async () => {
        stubMatchMedia(false);
        readerState.dialogue = [
            {
                characterId: 'narrator',
                dialogue: 'Dawn starts here.',
                bgm: 'dawn-apartment',
            },
            { characterId: 'narrator', dialogue: 'Choose your path.' },
        ];
        readerState.dialogueIndex = 1;
        readerState.choice = {
            prompt: 'Which way?',
            options: [
                { id: 'left', label: 'Go left', nextScene: 'act2' },
                { id: 'right', label: 'Go right', nextScene: 'act3' },
            ],
        };
        const bgm = createBgmHarness();
        renderVisualWithBgm(bgm);
        await vi.runAllTimersAsync();

        const chooseButton = screen.getByRole('button', { name: 'Choose' });
        await fireEvent.pointerDown(chooseButton);
        expect(bgm.player.play).toHaveBeenCalledWith('dawn-apartment');
    });

    it('retains a cue-less forward line without restarting or stopping BGM', async () => {
        stubMatchMedia(false);
        readerState.dialogue = bgmDialogue;
        readerState.dialogueIndex = 0;
        const bgm = createBgmHarness();
        renderVisualWithBgm(bgm);
        await fireEvent.pointerDown(screen.getByTestId('reader-ready'));
        bgm.player.play.mockClear();
        bgm.player.stop.mockClear();

        readerState.dialogueIndex = 1;
        await tick();

        expect(bgm.player.play).not.toHaveBeenCalled();
        expect(bgm.player.stop).not.toHaveBeenCalled();
    });

    it('does not restart a local command when the selected key is unchanged', async () => {
        stubMatchMedia(false);
        readerState.dialogue = bgmDialogue;
        readerState.dialogueIndex = 0;
        const bgm = createBgmHarness();
        renderVisualWithBgm(bgm);
        await fireEvent.pointerDown(screen.getByTestId('reader-ready'));
        bgm.player.play.mockClear();
        bgm.player.stop.mockClear();

        readerState.dialogue = [
            { dialogue: 'Same cue', bgm: 'dawn-apartment' },
        ];
        readerState.dialogueIndex = 0;
        await tick();

        expect(bgm.player.play).not.toHaveBeenCalled();
        expect(bgm.player.stop).not.toHaveBeenCalled();
    });

    it('plays a changed local cue exactly once after activation', async () => {
        stubMatchMedia(false);
        readerState.dialogue = bgmDialogue;
        readerState.dialogueIndex = 0;
        const bgm = createBgmHarness();
        renderVisualWithBgm(bgm);
        await fireEvent.pointerDown(screen.getByTestId('reader-ready'));
        bgm.player.play.mockClear();

        readerState.dialogueIndex = 2;
        await tick();

        expect(bgm.player.play).toHaveBeenCalledOnce();
        expect(bgm.player.play).toHaveBeenCalledWith('tension-pulse');
    });

    it('stops when a local null command clears the active cue', async () => {
        stubMatchMedia(false);
        readerState.dialogue = bgmDialogue;
        readerState.dialogueIndex = 0;
        const bgm = createBgmHarness();
        renderVisualWithBgm(bgm);
        await fireEvent.pointerDown(screen.getByTestId('reader-ready'));
        bgm.player.stop.mockClear();

        readerState.dialogueIndex = 3;
        await tick();

        expect(bgm.player.stop).toHaveBeenCalledOnce();
    });

    it('clears a stale cue on a non-adjacent jump and does not replay it later', async () => {
        stubMatchMedia(false);
        readerState.dialogue = bgmDialogue;
        readerState.dialogueIndex = 0;
        readerState.activeFlow = bgmFlow;
        const bgm = createBgmHarness();
        renderVisualWithBgm(bgm);
        await fireEvent.pointerDown(screen.getByTestId('reader-ready'));
        bgm.player.play.mockClear();
        bgm.player.stop.mockClear();

        readerState.currentSceneId = 'act3';
        readerState.dialogue = [{ dialogue: 'Non-adjacent silence.' }];
        readerState.dialogueIndex = 0;
        await tick();

        expect(bgm.player.stop).toHaveBeenCalledOnce();
        expect(bgm.player.play).not.toHaveBeenCalled();

        await fireEvent.pointerDown(screen.getByTestId('reader-ready'));
        expect(bgm.player.play).not.toHaveBeenCalled();
    });

    it('plays a local cue on a non-forward destination', async () => {
        stubMatchMedia(false);
        readerState.dialogue = bgmDialogue;
        readerState.dialogueIndex = 0;
        readerState.activeFlow = bgmFlow;
        const bgm = createBgmHarness();
        renderVisualWithBgm(bgm);
        await fireEvent.pointerDown(screen.getByTestId('reader-ready'));
        bgm.player.play.mockClear();

        readerState.currentSceneId = 'act3';
        readerState.dialogue = [
            { dialogue: 'Local tension.', bgm: 'tension-pulse' },
        ];
        readerState.dialogueIndex = 0;
        await tick();

        expect(bgm.player.play).toHaveBeenCalledOnce();
        expect(bgm.player.play).toHaveBeenCalledWith('tension-pulse');
    });

    it('stops and resets activation on Visual to Text while retaining selection', async () => {
        stubMatchMedia(false);
        readerState.dialogue = bgmDialogue;
        readerState.dialogueIndex = 0;
        const bgm = createBgmHarness();
        renderVisualWithBgm(bgm);
        await fireEvent.pointerDown(screen.getByTestId('reader-ready'));
        bgm.player.play.mockClear();
        bgm.player.stop.mockClear();

        await chooseReaderMode('Text');
        expect(bgm.player.stop).toHaveBeenCalledOnce();
        await chooseReaderMode('Visual Novel');
        expect(bgm.player.play).not.toHaveBeenCalled();

        await fireEvent.pointerDown(screen.getByTestId('reader-ready'));
        expect(bgm.player.play).toHaveBeenCalledWith('dawn-apartment');
    });

    it('resumes retained selection only after a Text to Visual activation', async () => {
        stubMatchMedia(false);
        readerState.dialogue = bgmDialogue;
        readerState.dialogueIndex = 0;
        localStorage.setItem(READER_MODE_KEY, 'text');
        const bgm = createBgmHarness();
        const view = render(ReaderShell, {
            props: {
                createBgmPlayer: () => bgm.player,
                createAudioRuntime: () => createAudioRuntimeHarness().runtime,
                createVisualRuntime: () => createRuntimeHarness().runtime,
            },
        });

        await chooseReaderMode('Visual Novel');
        await tick();
        await Promise.resolve();
        await tick();
        expect(bgm.player.play).not.toHaveBeenCalled();
        await fireEvent.pointerDown(screen.getByTestId('reader-ready'));
        expect(bgm.player.play).toHaveBeenCalledWith('dawn-apartment');
        view.unmount();
    });

    it('stops on disable and resumes the selected cue from Settings', async () => {
        stubMatchMedia(false);
        readerState.dialogue = bgmDialogue;
        readerState.dialogueIndex = 0;
        const bgm = createBgmHarness();
        renderVisualWithBgm(bgm);
        await fireEvent.pointerDown(screen.getByTestId('reader-ready'));
        bgm.player.play.mockClear();
        bgm.player.stop.mockClear();

        await fireEvent.click(
            screen.getByRole('button', { name: 'Open reader settings' })
        );
        const toggle = screen.getByRole('button', {
            name: 'Background Music',
        });
        await fireEvent.click(toggle);
        expect(bgm.player.stop).toHaveBeenCalledOnce();
        expect(toggle).toHaveAttribute('aria-pressed', 'false');

        await fireEvent.click(toggle);
        expect(toggle).toHaveAttribute('aria-pressed', 'true');
        expect(bgm.player.play).toHaveBeenCalledOnce();
        expect(bgm.player.play).toHaveBeenCalledWith('dawn-apartment');
    });

    it('does not play a later local cue after a gesture while BGM is disabled', async () => {
        stubMatchMedia(false);
        readerState.dialogue = bgmDialogue;
        readerState.dialogueIndex = 0;
        const bgm = createBgmHarness();
        renderVisualWithBgm(bgm);
        await fireEvent.pointerDown(screen.getByTestId('reader-ready'));

        await fireEvent.click(
            screen.getByRole('button', { name: 'Open reader settings' })
        );
        await fireEvent.click(
            screen.getByRole('button', { name: 'Background Music' })
        );
        await fireEvent.click(
            screen.getByRole('button', { name: 'Close reader settings' })
        );
        bgm.player.play.mockClear();

        // A gesture while disabled still records autoplay eligibility, but it
        // must not permit a later cue change to start playback.
        await fireEvent.pointerDown(screen.getByTestId('reader-ready'));
        readerState.dialogueIndex = 2;
        await tick();

        expect(bgm.player.play).not.toHaveBeenCalled();
    });

    it('does not restart BGM across responsive reader remounts', async () => {
        const mm = stubMatchMedia(false);
        readerState.dialogue = bgmDialogue;
        readerState.dialogueIndex = 1;
        const bgm = createBgmHarness();
        renderVisualWithBgm(bgm);
        await fireEvent.pointerDown(screen.getByTestId('reader-ready'));
        bgm.player.play.mockClear();

        mm.setMatches(true);
        await tick();
        mm.setMatches(false);
        await tick();

        expect(bgm.player.play).not.toHaveBeenCalled();
    });

    it('stops old BGM on story replacement and arms a local replacement cue without autoplay', async () => {
        stubMatchMedia(false);
        readerState.dialogue = bgmDialogue;
        readerState.dialogueIndex = 0;
        const bgm = createBgmHarness();
        renderVisualWithBgm(bgm);
        await fireEvent.pointerDown(screen.getByTestId('reader-ready'));
        bgm.player.play.mockClear();
        bgm.player.stop.mockClear();

        readerState.storyId = 'replacement_story';
        readerState.currentSceneId = 'replacement';
        readerState.dialogue = [
            { dialogue: 'Replacement tension.', bgm: 'tension-pulse' },
        ];
        readerState.dialogueIndex = 0;
        await tick();

        expect(bgm.player.stop).toHaveBeenCalledOnce();
        expect(bgm.player.play).not.toHaveBeenCalled();
        await fireEvent.pointerDown(screen.getByTestId('reader-ready'));
        expect(bgm.player.play).toHaveBeenCalledWith('tension-pulse');
    });

    it('keeps SFX playback independent while BGM is active', async () => {
        stubMatchMedia(false);
        readerState.dialogue = [
            { dialogue: 'Start', bgm: 'dawn-apartment' },
            { dialogue: 'Cue', sfx: 'door-open' },
        ];
        readerState.dialogueIndex = 0;
        const bgm = createBgmHarness();
        const sfx = createSfxHarness();
        renderVisualWithBgm(bgm, {
            createSfxPlayer: () => sfx.player,
            createAudioRuntime: () => createAudioRuntimeHarness().runtime,
        });
        await tick();
        await Promise.resolve();
        await tick();
        await fireEvent.pointerDown(screen.getByTestId('reader-ready'));

        readerState.dialogueIndex = 1;
        await tick();

        expect(bgm.player.play).toHaveBeenCalledWith('dawn-apartment');
        expect(sfx.player.play).toHaveBeenCalledWith('door-open');
    });

    it('disposes the BGM player once on unmount', () => {
        stubMatchMedia(false);
        const bgm = createBgmHarness();
        const view = renderVisualWithBgm(bgm);

        view.unmount();

        expect(bgm.player.dispose).toHaveBeenCalledOnce();
    });

    it('creates one retained runtime and disposes it before replacement and on destroy', async () => {
        stubMatchMedia(false);
        const events: string[] = [];
        const harnesses = [createRuntimeHarness(), createRuntimeHarness()];
        harnesses.forEach((harness, index) => {
            harness.dispose.mockImplementation(async () => {
                events.push(`dispose:${index}:start`);
                await Promise.resolve();
                events.push(`dispose:${index}:end`);
                harness.runtime.controller.dispose();
            });
        });
        const createRuntime = vi.fn((storyId: string) => {
            const index = createRuntime.mock.calls.length - 1;
            events.push(`create:${storyId}`);
            return harnesses[index]?.runtime ?? null;
        });
        const view = render(ReaderShell, {
            props: { createVisualRuntime: createRuntime },
        });

        await chooseReaderMode('Visual Novel');
        await tick();
        await chooseReaderMode('Text');
        await chooseReaderMode('Visual Novel');
        await tick();
        expect(createRuntime).toHaveBeenCalledTimes(1);
        expect(harnesses[0].dispose).not.toHaveBeenCalled();

        readerState.storyId = 'replacement_story';
        await tick();
        await Promise.resolve();
        await tick();
        expect(createRuntime).toHaveBeenCalledTimes(2);
        expect(events).toEqual([
            'create:the_seventh_mirror',
            'dispose:0:start',
            'dispose:0:end',
            'create:replacement_story',
        ]);
        // Shell subscription (release identity) + leaf subscription.
        expect(harnesses[1].subscribe).toHaveBeenCalledTimes(2);

        view.unmount();
        await Promise.resolve();
        expect(harnesses[1].dispose).toHaveBeenCalledOnce();
    });

    it('swallows a disposing runtime error during story replacement and still creates the next runtime', async () => {
        stubMatchMedia(false);
        const failingHarness = createRuntimeHarness();
        failingHarness.dispose.mockImplementation(async () => {
            throw new Error('dispose blew up');
        });
        const nextHarness = createRuntimeHarness();
        const createRuntime = vi.fn((storyId: string) => {
            // First call serves the failing runtime; subsequent calls serve
            // the replacement. The storyId argument is received but not
            // needed to select the harness — the call index suffices.
            void storyId;
            return createRuntime.mock.calls.length === 1
                ? failingHarness.runtime
                : nextHarness.runtime;
        });
        render(ReaderShell, {
            props: { createVisualRuntime: createRuntime },
        });

        await chooseReaderMode('Visual Novel');
        await tick();
        expect(createRuntime).toHaveBeenCalledTimes(1);

        readerState.storyId = 'replacement_story';
        await tick();
        await Promise.resolve();
        await tick();

        // The failing dispose was called, the error was swallowed, and the
        // replacement runtime was still created.
        expect(failingHarness.dispose).toHaveBeenCalledOnce();
        expect(createRuntime).toHaveBeenCalledTimes(2);
        expect(nextHarness.subscribe).toHaveBeenCalledTimes(2);
    });

    it('requests revalidation only on aged visual lifecycle events and never from a timer', async () => {
        stubMatchMedia(false);
        const harness = createRuntimeHarness();
        render(ReaderShell, {
            props: { createVisualRuntime: () => harness.runtime },
        });

        await chooseReaderMode('Visual Novel');
        await tick();
        expect(harness.softRevalidate).not.toHaveBeenCalled();

        await chooseReaderMode('Text');
        await vi.advanceTimersByTimeAsync(60_001);
        expect(harness.softRevalidate).not.toHaveBeenCalled();
        await chooseReaderMode('Visual Novel');
        expect(harness.softRevalidate).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(60_001);
        expect(harness.softRevalidate).toHaveBeenCalledTimes(1);
        readerState.dialogueIndex = 1;
        await tick();
        expect(harness.softRevalidate).toHaveBeenCalledTimes(2);

        await vi.advanceTimersByTimeAsync(60_001);
        document.dispatchEvent(new Event('visibilitychange'));
        expect(harness.softRevalidate).toHaveBeenCalledTimes(3);
    });

    it('marks keyed source-less visuals unavailable and keeps omitted lines neutral without requests', async () => {
        stubMatchMedia(false);
        // No asset host, so even an allowlisted story has no visual source.
        vi.stubEnv('PUBLIC_ASSET_BASE_URL', '');
        readerState.storyId = 'train_adventure';
        readerState.dialogue = [
            {
                characterId: 'narrator',
                dialogue: 'Keyed without a source.',
                background: 'train/platform',
            },
        ];
        localStorage.setItem(READER_MODE_KEY, 'visual');
        const fetchSpy = vi.spyOn(globalThis, 'fetch');

        render(ReaderShell);
        await waitFor(() => {
            expect(screen.getByTestId('visual-novel-reader')).toHaveAttribute(
                'data-visual-release-state',
                'unavailable'
            );
        });

        expect(screen.getByTestId('visual-status')).toHaveTextContent(
            'Visuals are unavailable'
        );
        expect(fetchSpy).not.toHaveBeenCalled();

        readerState.dialogue = [{ dialogue: 'Intentionally omitted.' }];
        await tick();
        await waitFor(() => {
            expect(screen.getByTestId('visual-novel-reader')).toHaveAttribute(
                'data-visual-release-state',
                'idle'
            );
        });
        expect(screen.queryByTestId('visual-status')).not.toBeInTheDocument();
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('keeps visual status above and outside the inert reader during replacement loading', async () => {
        stubMatchMedia(false);
        readerState.dialogue = [
            {
                characterId: 'narrator',
                dialogue: 'A keyed visual line.',
                background: 'room',
            },
        ];
        localStorage.setItem(READER_MODE_KEY, 'visual');
        const harness = createRuntimeHarness();
        render(ReaderShell, {
            props: { createVisualRuntime: () => harness.runtime },
        });

        const visualStatus = await screen.findByTestId('visual-status');
        const ready = screen.getByTestId('reader-ready');
        expect(visualStatus).toHaveTextContent('Visuals are unavailable');
        expect(ready).not.toContainElement(visualStatus);

        readerState.loadStatus = 'loading';
        await tick();

        expect(ready).toHaveAttribute('inert');
        expect(visualStatus).toBeVisible();
        expect(ready).not.toContainElement(visualStatus);
    });

    it('measures the visual status stack for the dialogue reserve and releases it when the stack clears', async () => {
        stubMatchMedia(false);
        const ro = installResizeObserver();
        // No asset host, so even an allowlisted story has no visual source:
        // the keyed line fails synchronously and an omitted line goes idle.
        vi.stubEnv('PUBLIC_ASSET_BASE_URL', '');
        readerState.storyId = 'train_adventure';
        readerState.dialogue = [
            {
                characterId: 'narrator',
                dialogue: 'A keyed visual line.',
                background: 'train/platform',
            },
        ];
        localStorage.setItem(READER_MODE_KEY, 'visual');
        // The shell's own runtime (no harness): with no asset host its
        // resolver is null, so a keyed line fails synchronously and an
        // omitted line goes idle.
        render(ReaderShell);

        // The status stack lives inside the shell's toast anchor.
        await screen.findByTestId('visual-status');
        const anchor = document.getElementById('reader-toast-anchor')!;
        stubRect(anchor, { height: 60, top: 100 });
        const anchorObserver = ro.observing(anchor);
        expect(anchorObserver).toBeDefined();
        // The stack height (plus gap) becomes the VN dialogue reserve, and
        // its viewport top is exported too.
        anchorObserver!.callback();
        await tick();
        const vnRoot = screen.getByTestId('visual-novel-reader');
        expect(vnRoot.style.getPropertyValue('--vn-anchor-reserve')).toBe(
            '64px'
        );
        expect(vnRoot.style.getPropertyValue('--vn-anchor-top')).toBe('100px');

        // A taller stack updates the reservation instead of sticking to the
        // first measurement.
        stubRect(anchor, { height: 80, top: 120 });
        anchorObserver!.callback();
        await tick();
        expect(vnRoot.style.getPropertyValue('--vn-anchor-reserve')).toBe(
            '84px'
        );
        expect(vnRoot.style.getPropertyValue('--vn-anchor-top')).toBe('120px');

        // An omitted line clears the keyed status: the anchor unmounts
        // and the reservation releases to zero.
        readerState.dialogue = [{ dialogue: 'Intentionally omitted.' }];
        await waitFor(() =>
            expect(document.getElementById('reader-toast-anchor')).toBeNull()
        );
        expect(vnRoot.style.getPropertyValue('--vn-anchor-reserve')).toBe(
            '0px'
        );
        expect(anchorObserver!.disconnect).toHaveBeenCalled();
        ro.restore();
    });

    it('hosts release identity on reader-ready across mode changes and breakpoint swaps', async () => {
        const mm = stubMatchMedia(false);
        const harness = createRuntimeHarness({
            source: previewAssetSource,
            loadRelease: async () => readyRelease(),
        });
        render(ReaderShell, {
            props: { createVisualRuntime: () => harness.runtime },
        });
        const host = screen.getByTestId('reader-ready');

        // Absent before the release validates.
        expect(host).not.toHaveAttribute('data-asset-release-id');
        expect(host).not.toHaveAttribute('data-asset-environment');
        expect(host).not.toHaveAttribute('data-asset-preview-id');
        expect(host).not.toHaveAttribute('data-asset-manifest-sha256');

        await chooseReaderMode('Visual Novel');
        await waitFor(() =>
            expect(host).toHaveAttribute(
                'data-asset-release-id',
                FIXTURE_RELEASE_ID
            )
        );
        expect(host).toHaveAttribute('data-asset-environment', 'preview');
        expect(host).toHaveAttribute('data-asset-preview-id', 'hpa-233');
        expect(host).toHaveAttribute(
            'data-asset-manifest-sha256',
            FIXTURE_MANIFEST_SHA256
        );

        // The visual leaf itself never hosts the identity.
        expect(screen.getByTestId('visual-novel-reader')).not.toHaveAttribute(
            'data-asset-release-id'
        );

        // Survives the visual -> text mode switch (the visual leaf unmounts).
        await chooseReaderMode('Text');
        await tick();
        expect(
            screen.queryByTestId('visual-novel-reader')
        ).not.toBeInTheDocument();
        expect(host).toHaveAttribute(
            'data-asset-release-id',
            FIXTURE_RELEASE_ID
        );

        // Survives responsive breakpoint swaps of the text leaf.
        mm.setMatches(true);
        await waitFor(() =>
            expect(screen.getByLabelText('Tap to continue')).toBeInTheDocument()
        );
        expect(host).toHaveAttribute(
            'data-asset-release-id',
            FIXTURE_RELEASE_ID
        );
        mm.setMatches(false);
        await waitFor(() =>
            expect(
                screen.getByRole('button', { name: 'Open reader settings' })
            ).toBeInTheDocument()
        );
        expect(host).toHaveAttribute(
            'data-asset-release-id',
            FIXTURE_RELEASE_ID
        );
    });

    it('keeps asset identity off the host when the release cannot validate', async () => {
        stubMatchMedia(false);
        localStorage.setItem(READER_MODE_KEY, 'visual');
        const harness = createRuntimeHarness();
        render(ReaderShell, {
            props: { createVisualRuntime: () => harness.runtime },
        });

        const host = screen.getByTestId('reader-ready');
        await waitFor(() =>
            expect(screen.getByTestId('visual-novel-reader')).toHaveAttribute(
                'data-visual-release-state',
                'unavailable'
            )
        );
        expect(host).not.toHaveAttribute('data-asset-release-id');
        expect(host).not.toHaveAttribute('data-asset-environment');
        expect(host).not.toHaveAttribute('data-asset-preview-id');
        expect(host).not.toHaveAttribute('data-asset-manifest-sha256');
    });

    it('omits data-asset-preview-id for a production release', async () => {
        stubMatchMedia(false);
        localStorage.setItem(READER_MODE_KEY, 'visual');
        const harness = createRuntimeHarness({
            source: {
                environment: 'production',
                storyId: 'the_seventh_mirror',
                baseUrl: 'https://assets.example/',
                target: { kind: 'production' },
            },
            loadRelease: async () => readyRelease(),
        });
        render(ReaderShell, {
            props: { createVisualRuntime: () => harness.runtime },
        });

        const host = screen.getByTestId('reader-ready');
        await waitFor(() =>
            expect(host).toHaveAttribute(
                'data-asset-release-id',
                FIXTURE_RELEASE_ID
            )
        );
        expect(host).toHaveAttribute('data-asset-environment', 'production');
        expect(host).not.toHaveAttribute('data-asset-preview-id');
        expect(host).toHaveAttribute(
            'data-asset-manifest-sha256',
            FIXTURE_MANIFEST_SHA256
        );
    });

    it('keeps the dialogue bridge deferred for the visual reader runtime', () => {
        stubMatchMedia(false);
        const getSceneDialogue = vi.fn(() => null);

        render(ReaderShell, { props: { getSceneDialogue } });

        expect(getSceneDialogue).not.toHaveBeenCalled();
    });

    it('renders only a standalone status while the initial payload is loading', () => {
        stubMatchMedia(false);
        readerState.activeFlow = null;
        readerState.hasActivePayload = false;
        readerState.loadStatus = 'loading';

        render(ReaderShell, { props: { onIndexChange: () => {} } });

        expect(screen.getByText('Loading story')).toBeInTheDocument();
        expect(screen.queryByTestId('reader-ready')).not.toBeInTheDocument();
        expect(screen.queryByText('Back to Home')).not.toBeInTheDocument();
    });

    it('treats the first leaf mounted after initial loading as a fresh scene', async () => {
        stubMatchMedia(false);
        readerState.activeFlow = null;
        readerState.hasActivePayload = false;
        readerState.loadStatus = 'loading';
        render(ReaderShell);
        await tick();

        readerState.activeFlow = flow;
        readerState.hasActivePayload = true;
        readerState.loadStatus = 'ready';
        await tick();

        expect(screen.getByTestId('reader-ready')).toBeInTheDocument();
        expect(
            document.querySelectorAll('.animate-pulse').length
        ).toBeGreaterThan(0);
    });

    it('keeps the same reader leaf mounted and inert under replacement loading', async () => {
        stubMatchMedia(false);
        const onIndexChange = vi.fn();
        render(ReaderShell, { props: { onIndexChange } });
        await vi.runAllTimersAsync();
        const ready = screen.getByTestId('reader-ready');

        readerState.loadStatus = 'loading';
        await tick();

        expect(screen.getByTestId('reader-ready')).toBe(ready);
        expect(ready).toHaveAttribute('inert');
        expect(ready).toHaveAttribute('aria-hidden', 'true');
        expect(screen.getByText('Loading story')).toBeInTheDocument();
        await fireEvent.keyDown(window, { key: 'Enter' });
        expect(onIndexChange).not.toHaveBeenCalled();
        expect(readerState.dialogueIndex).toBe(0);

        readerState.loadStatus = 'ready';
        await tick();
        expect(screen.getByTestId('reader-ready')).toBe(ready);
        expect(ready).not.toHaveAttribute('inert');
        expect(ready).not.toHaveAttribute('aria-hidden');
        expect(screen.queryByText('Loading story')).not.toBeInTheDocument();
    });

    it('renders a retryable alert without unmounting the active reader', async () => {
        const onRetry = vi.fn();
        stubMatchMedia(false);
        render(ReaderShell, { props: { onRetry } });
        const ready = screen.getByTestId('reader-ready');

        readerState.loadError = new StoryLoadError('load-failed', 'failed');
        readerState.loadStatus = 'error';
        await tick();

        expect(screen.getByTestId('reader-ready')).toBe(ready);
        expect(ready).toHaveAttribute('inert');
        expect(screen.getByRole('alert')).toHaveTextContent(
            'Story failed to load'
        );
        await fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
        expect(onRetry).toHaveBeenCalledOnce();
    });

    it('blocks the mobile window keyboard path under a replacement error', async () => {
        const onIndexChange = vi.fn();
        stubMatchMedia(true);
        render(ReaderShell, { props: { onIndexChange } });
        await vi.runAllTimersAsync();

        readerState.loadError = new StoryLoadError('load-failed', 'failed');
        readerState.loadStatus = 'error';
        await tick();
        await fireEvent.keyDown(window, { key: ' ' });

        expect(screen.getByRole('alert')).toBeInTheDocument();
        expect(onIndexChange).not.toHaveBeenCalled();
        expect(readerState.dialogueIndex).toBe(0);
        expect(screen.getByText('First dialogue line.')).toBeInTheDocument();
    });

    it.each([
        ['unknown-story', 'Unknown story'],
        ['unsupported-locale', 'Unsupported locale'],
    ] as const)(
        'renders %s as a terminal error with a locale story-list link',
        (code, message) => {
            stubMatchMedia(false);
            readerState.activeFlow = null;
            readerState.hasActivePayload = false;
            readerState.loadError = new StoryLoadError(code, 'failed');
            readerState.loadStatus = 'error';

            render(ReaderShell);

            expect(screen.getByRole('alert')).toHaveTextContent(message);
            expect(
                screen.getByRole('link', { name: 'Back to stories' })
            ).toHaveAttribute('href', '/en/stories');
            expect(
                screen.queryByRole('button', { name: 'Retry' })
            ).not.toBeInTheDocument();
        }
    );

    it('renders the desktop reader at >= lg', async () => {
        stubMatchMedia(false);
        render(ReaderShell, { props: { onIndexChange: () => {} } });
        expect(
            screen.getByRole('button', { name: 'Open reader settings' })
        ).toBeInTheDocument();
        expect(
            screen.queryByLabelText('Tap to continue')
        ).not.toBeInTheDocument();
    });

    it('renders the mobile reader below lg', async () => {
        stubMatchMedia(true);
        render(ReaderShell, { props: { onIndexChange: () => {} } });
        expect(screen.getByLabelText('Tap to continue')).toBeInTheDocument();
    });

    it('switches readers when the media query changes', async () => {
        const mm = stubMatchMedia(false);
        render(ReaderShell, { props: { onIndexChange: () => {} } });
        expect(
            screen.getByRole('button', { name: 'Open reader settings' })
        ).toBeInTheDocument();
        mm.setMatches(true);
        await waitFor(() => {
            expect(
                screen.getByLabelText('Tap to continue')
            ).toBeInTheDocument();
        });
    });

    it('forwards store-derived dialogueIndex to whichever reader is mounted', async () => {
        stubMatchMedia(false);
        readerState.dialogueIndex = 1;
        render(ReaderShell, { props: { onIndexChange: () => {} } });
        await vi.runAllTimersAsync();
        expect(screen.getByText('Second dialogue line.')).toBeInTheDocument();
    });

    it('preserves the store-derived index when switching layouts', async () => {
        const mm = stubMatchMedia(false);
        readerState.dialogueIndex = 1;
        render(ReaderShell, { props: { onIndexChange: () => {} } });
        await vi.runAllTimersAsync();
        expect(screen.getByText('Second dialogue line.')).toBeInTheDocument();

        // Rotate/resize across the 1023px breakpoint -> mobile reader mounts.
        mm.setMatches(true);
        await waitFor(() => {
            expect(
                screen.getByLabelText('Tap to continue')
            ).toBeInTheDocument();
        });
        await vi.runAllTimersAsync();

        // The mobile reader should resume at the store-derived index (1).
        // The backlog sheet is closed by default, so only the current line's
        // text is in the DOM.
        expect(screen.getByText('Second dialogue line.')).toBeInTheDocument();
        expect(
            screen.queryByText('First dialogue line.')
        ).not.toBeInTheDocument();
    });

    it('uses the latest readerState.dialogueIndex on layout swap, not a stale value', async () => {
        const mm = stubMatchMedia(false);
        readerState.dialogueIndex = 1;
        render(ReaderShell, { props: { onIndexChange: () => {} } });
        await vi.runAllTimersAsync();
        expect(screen.getByText('Second dialogue line.')).toBeInTheDocument();

        // Advance the store index after the desktop reader has mounted.
        readerState.dialogueIndex = 2;

        // Swap to mobile: must pick up the latest store value (2), not the
        // value that was current at desktop mount time (1).
        mm.setMatches(true);
        await waitFor(() => {
            expect(
                screen.getByLabelText('Tap to continue')
            ).toBeInTheDocument();
        });
        await vi.runAllTimersAsync();
        expect(screen.getByText('Third dialogue line.')).toBeInTheDocument();
        expect(
            screen.queryByText('Second dialogue line.')
        ).not.toBeInTheDocument();
    });

    // End-to-end regression: drive the full loop through the canonical store —
    // keyboard advance on desktop fires onIndexChange, which writes
    // readerState.dialogueIndex; flipping the media query mounts the mobile
    // reader, which must resume at that store-owned index. Proves the store
    // survives the layout swap with no liveIndex/hasSwapped machinery.
    it('preserves the exact line across a desktop->mobile swap via the store', async () => {
        const mm = stubMatchMedia(false);
        const onIndexChange = (i: number) => {
            readerState.dialogueIndex = i;
        };
        render(ReaderShell, { props: { onIndexChange } });
        // Let mount effects flush so the typewriter is in-flight (isTyping
        // === true) before the first Enter — do NOT runAllTimers here, or
        // typing would already be complete and the first Enter would advance.
        await tick();

        // First Enter only skips the typewriter (parent owns the index).
        await fireEvent.keyDown(window, { key: 'Enter' });
        await vi.runAllTimersAsync(); // typewriter breaks out, isTyping = false
        // Second Enter advances via onIndexChange -> readerState.dialogueIndex.
        await fireEvent.keyDown(window, { key: 'Enter' });
        await vi.runAllTimersAsync();
        expect(readerState.dialogueIndex).toBe(1);

        // Swap layouts across the breakpoint. The mobile reader mounts fresh
        // and must read the store-owned index (1), not a mount-time snapshot.
        mm.setMatches(true);
        await waitFor(() =>
            expect(screen.getByLabelText('Tap to continue')).toBeInTheDocument()
        );
        await vi.runAllTimersAsync();
        expect(screen.getByText('Second dialogue line.')).toBeInTheDocument();
    });

    // Regression guard for the breakpoint-remount-at-index-0 case. When the
    // user resizes across the 1023px breakpoint while the current scene is at
    // index 0, the new leaf mounts with `lastDialogueRef === undefined` and
    // `dialogueIndex === 0`. Without the `isInitialMount` signal from
    // ReaderShell, the leaf cannot tell this apart from a genuine fresh scene
    // start at index 0 and would re-type the already-completed line 0. The
    // signal (`isInitialMount=false` on a swap) makes Signal 1 snap instead.
    it('snaps (does not re-type) line 0 across a desktop->mobile breakpoint swap', async () => {
        const mm = stubMatchMedia(false);
        readerState.dialogueIndex = 0;
        render(ReaderShell, { props: { onIndexChange: () => {} } });
        // Let the desktop leaf finish typing line 0.
        await vi.runAllTimersAsync();
        expect(screen.getByText('First dialogue line.')).toBeInTheDocument();

        // Swap across the breakpoint -> mobile leaf mounts at index 0.
        mm.setMatches(true);
        await waitFor(() =>
            expect(screen.getByLabelText('Tap to continue')).toBeInTheDocument()
        );
        // The mobile leaf must NOT re-animate line 0 (no typewriter cursor).
        // Do NOT settle timers — observe the snap state immediately after swap.
        expect(
            document.querySelectorAll('[class*="animate-pulse"]').length
        ).toBe(0);
        // Line 0 is fully visible immediately (snap reveals it).
        expect(screen.getByText('First dialogue line.')).toBeInTheDocument();
    });

    it('snaps (does not re-type) line 0 across a mobile->desktop breakpoint swap', async () => {
        const mm = stubMatchMedia(true);
        readerState.dialogueIndex = 0;
        render(ReaderShell, { props: { onIndexChange: () => {} } });
        // Let the mobile leaf finish typing line 0.
        await vi.runAllTimersAsync();
        expect(screen.getByText('First dialogue line.')).toBeInTheDocument();

        // Swap across the breakpoint -> desktop leaf mounts at index 0.
        mm.setMatches(false);
        await waitFor(() =>
            expect(
                screen.getByRole('button', { name: 'Open reader settings' })
            ).toBeInTheDocument()
        );
        // The desktop leaf must NOT re-animate line 0 (no typewriter cursor).
        expect(document.querySelectorAll('.animate-pulse').length).toBe(0);
        expect(screen.getByText('First dialogue line.')).toBeInTheDocument();
    });

    // The very first leaf mount at index 0 (genuine fresh scene start) must
    // STILL animate — the breakpoint-remount snap must not regress this. The
    // `isInitialMount=true` signal (everMounted is false on the first render)
    // distinguishes a fresh start from a swap.
    it('animates line 0 on the very first desktop mount (fresh scene start)', async () => {
        stubMatchMedia(false);
        readerState.dialogueIndex = 0;
        render(ReaderShell, { props: { onIndexChange: () => {} } });
        // Do NOT settle timers — observe the in-flight typewriter immediately.
        expect(
            document.querySelectorAll('.animate-pulse').length
        ).toBeGreaterThan(0);
    });
    it('animates line 0 on the very first mobile mount (fresh scene start)', async () => {
        stubMatchMedia(true);
        readerState.dialogueIndex = 0;
        render(ReaderShell, { props: { onIndexChange: () => {} } });
        expect(
            document.querySelectorAll('[class*="animate-pulse"]').length
        ).toBeGreaterThan(0);
    });

    it('defaults to desktop and skips the media-query listener when matchMedia is unavailable', () => {
        // Remove matchMedia to cover the SSR/no-matchMedia guard branches
        // (readMatch returns false, onMount returns early).
        const original = window.matchMedia;
        Object.defineProperty(window, 'matchMedia', {
            value: undefined,
            writable: true,
            configurable: true,
        });
        try {
            const view = render(ReaderShell);
            // readMatch returns false → desktop reader renders.
            expect(
                screen.getByRole('button', { name: 'Open reader settings' })
            ).toBeInTheDocument();
            expect(
                screen.queryByLabelText('Tap to continue')
            ).not.toBeInTheDocument();
            // Unmount to trigger onDestroy → removeVisibilityListener().
            view.unmount();
        } finally {
            Object.defineProperty(window, 'matchMedia', {
                value: original,
                writable: true,
                configurable: true,
            });
        }
    });

    it('returns early when setReaderMode is called with the current mode', async () => {
        stubMatchMedia(false);
        const defaultFactory = vi.fn(() => createRuntimeHarness().runtime);
        render(ReaderShell, { props: { createVisualRuntime: defaultFactory } });

        // Default mode is 'text'. Clicking Text again should be a no-op:
        // setReaderMode returns early (readerMode === mode).
        await chooseReaderMode('Text');
        expect(
            screen.getByRole('button', { name: 'Open reader settings' })
        ).toBeInTheDocument();
        // The visual runtime factory must not have been called.
        expect(defaultFactory).not.toHaveBeenCalled();
    });

    describe('Crossroads', () => {
        function seedChoiceLine(): void {
            readerState.storyId = 'elevator_game';
            readerState.activeFlow = branchFlow;
            readerState.activeChoices = branchChoices;
            readerState.currentSceneId = 'act2';
            readerState.dialogue = [
                { dialogue: 'Line before the fork.' },
                { dialogue: 'Final line at the fork.' },
            ];
            readerState.dialogueIndex = 1;
            readerState.choice = branchChoices.c1;
            readerState.canGoNext = false;
        }

        it.each(['desktop', 'mobile', 'visual'])(
            'opens the shared Crossroads dialog from Choose in %s mode',
            async mode => {
                stubMatchMedia(mode === 'mobile');
                if (mode === 'visual')
                    localStorage.setItem(READER_MODE_KEY, 'visual');
                seedChoiceLine();
                render(ReaderShell, {
                    props: {
                        createVisualRuntime: () =>
                            createRuntimeHarness().runtime,
                    },
                });
                await tick();
                await vi.advanceTimersByTimeAsync(1000);

                expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
                const choose = screen.getByRole('button', { name: 'Choose' });
                await fireEvent.click(choose);

                const dialog = screen.getByRole('dialog', {
                    name: /Decision · Act 2/,
                });
                expect(dialog).toBeVisible();
                expect(within(dialog).getByText('Which fork?')).toBeVisible();
                expect(screen.getAllByTestId('crossroads-route')).toHaveLength(
                    2
                );
                expect(
                    screen.getByText('Final line at the fork.')
                ).toBeInTheDocument();
                expect(screen.getByTestId('reader-ready')).toHaveAttribute(
                    'inert'
                );
                expect(screen.getByTestId('reader-ready')).toHaveAttribute(
                    'aria-hidden',
                    'true'
                );
                if (mode !== 'mobile') {
                    const trigger = screen.getByRole('button', {
                        name: 'Open reader settings',
                    });
                    expect(trigger).toBeDisabled();
                    expect(trigger).toHaveAttribute('tabindex', '-1');
                }
            }
        );

        it('delegates the selected route to onChoice exactly once and closes', async () => {
            stubMatchMedia(false);
            seedChoiceLine();
            const onChoice = vi.fn();
            render(ReaderShell, { props: { onChoice } });
            await tick();
            await vi.advanceTimersByTimeAsync(1000);
            await fireEvent.click(
                screen.getByRole('button', { name: 'Choose' })
            );
            const dialog = screen.getByRole('dialog', {
                name: /Decision · Act 2/,
            });

            await fireEvent.click(
                within(dialog).getAllByTestId('crossroads-route')[0]
            );

            expect(onChoice).toHaveBeenCalledTimes(1);
            expect(onChoice).toHaveBeenCalledWith('b1a_act3');
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
            expect(screen.getByTestId('reader-ready')).not.toHaveAttribute(
                'inert'
            );
        });

        it('selects a route with a digit key while open', async () => {
            stubMatchMedia(false);
            seedChoiceLine();
            const onChoice = vi.fn();
            render(ReaderShell, { props: { onChoice } });
            await tick();
            await vi.advanceTimersByTimeAsync(1000);
            await fireEvent.click(
                screen.getByRole('button', { name: 'Choose' })
            );
            expect(
                screen.getByRole('dialog', { name: /Decision · Act 2/ })
            ).toBeVisible();

            await fireEvent.keyDown(window, { key: '2' });
            expect(onChoice).toHaveBeenCalledTimes(1);
            expect(onChoice).toHaveBeenCalledWith('b1b_act3');
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        });

        it('closes on Escape and restores focus to the Choose button', async () => {
            stubMatchMedia(false);
            seedChoiceLine();
            const onChoice = vi.fn();
            render(ReaderShell, { props: { onChoice } });
            await tick();
            await vi.advanceTimersByTimeAsync(1000);
            const choose = screen.getByRole('button', { name: 'Choose' });
            choose.focus();
            await fireEvent.click(choose);
            expect(
                screen.getByRole('dialog', { name: /Decision · Act 2/ })
            ).toBeVisible();
            const heading = screen.getByRole('heading', {
                name: 'Which fork?',
            });
            expect(document.activeElement).toBe(heading);

            await fireEvent.keyDown(window, { key: 'Escape' });
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
            expect(onChoice).not.toHaveBeenCalled();
            await waitFor(() => expect(choose).toHaveFocus());
        });

        it('clears the dialog on line, scene, or locale change and does not reopen on return', async () => {
            stubMatchMedia(false);
            seedChoiceLine();
            render(ReaderShell);
            await tick();
            await vi.advanceTimersByTimeAsync(1000);
            await fireEvent.click(
                screen.getByRole('button', { name: 'Choose' })
            );
            expect(
                screen.getByRole('dialog', { name: /Decision · Act 2/ })
            ).toBeVisible();

            readerState.dialogueIndex = 0;
            await tick();
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

            readerState.dialogueIndex = 1;
            await tick();
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
            expect(
                screen.getByRole('button', { name: 'Choose' })
            ).toBeVisible();

            await fireEvent.click(
                screen.getByRole('button', { name: 'Choose' })
            );
            expect(
                screen.getByRole('dialog', { name: /Decision · Act 2/ })
            ).toBeVisible();
            readerState.currentSceneId = 'b1a_act3';
            await tick();
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        });

        it('clears the dialog when the locale changes', async () => {
            stubMatchMedia(false);
            seedChoiceLine();
            render(ReaderShell);
            await tick();
            await vi.advanceTimersByTimeAsync(1000);
            await fireEvent.click(
                screen.getByRole('button', { name: 'Choose' })
            );
            expect(
                screen.getByRole('dialog', { name: /Decision · Act 2/ })
            ).toBeVisible();

            readerState.locale = 'zh';
            await tick();
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        });

        it('keeps the reader advance path inert while the dialog is open', async () => {
            stubMatchMedia(false);
            seedChoiceLine();
            const onIndexChange = vi.fn();
            render(ReaderShell, { props: { onIndexChange } });
            await tick();
            await vi.advanceTimersByTimeAsync(1000);
            await fireEvent.click(
                screen.getByRole('button', { name: 'Choose' })
            );
            expect(
                screen.getByRole('dialog', { name: /Decision · Act 2/ })
            ).toBeVisible();

            await fireEvent.keyDown(window, { key: 'Enter' });
            expect(onIndexChange).not.toHaveBeenCalled();
            expect(readerState.dialogueIndex).toBe(1);
        });

        it('clears the key on a blocking load instead of resurrecting over Settings', async () => {
            stubMatchMedia(false);
            seedChoiceLine();
            render(ReaderShell);
            await tick();
            await vi.advanceTimersByTimeAsync(1000);
            await fireEvent.click(
                screen.getByRole('button', { name: 'Choose' })
            );
            expect(
                screen.getByRole('dialog', { name: /Decision · Act 2/ })
            ).toBeVisible();

            readerState.loadStatus = 'loading';
            await tick();
            expect(
                screen.queryByRole('dialog', { name: /Decision/ })
            ).not.toBeInTheDocument();

            await fireEvent.click(
                screen.getByRole('button', { name: 'Open reader settings' })
            );
            expect(
                screen.getByRole('dialog', { name: 'Reader settings' })
            ).toBeVisible();

            readerState.loadStatus = 'ready';
            await tick();
            expect(
                screen.queryByRole('dialog', { name: /Decision/ })
            ).not.toBeInTheDocument();
            expect(
                screen.getByRole('dialog', { name: 'Reader settings' })
            ).toBeVisible();
        });

        it('clears the key when the choice position is lost and regained', async () => {
            stubMatchMedia(false);
            seedChoiceLine();
            render(ReaderShell);
            await tick();
            await vi.advanceTimersByTimeAsync(1000);
            await fireEvent.click(
                screen.getByRole('button', { name: 'Choose' })
            );
            expect(
                screen.getByRole('dialog', { name: /Decision · Act 2/ })
            ).toBeVisible();

            readerState.choice = null;
            await tick();
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

            readerState.choice = branchChoices.c1;
            await tick();
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
            expect(
                screen.getByRole('button', { name: 'Choose' })
            ).toBeVisible();

            await fireEvent.click(
                screen.getByRole('button', { name: 'Choose' })
            );
            expect(
                screen.getByRole('dialog', { name: /Decision · Act 2/ })
            ).toBeVisible();
        });

        it('starts a release-delayed BGM cue on route selection without waiting for another reader gesture', async () => {
            stubMatchMedia(false);
            localStorage.setItem(READER_MODE_KEY, 'visual');
            seedChoiceLine();
            readerState.dialogue = [
                {
                    characterId: 'narrator',
                    dialogue: 'Dawn at the fork.',
                    bgm: 'dawn-apartment',
                },
                { dialogue: 'Final line at the fork.' },
            ];
            const release = deferred<RuntimeReleaseIdentity | null>();
            const audio = createAudioRuntimeHarness(release.promise);
            const bgm = createBgmHarness();
            const onChoice = vi.fn((nextScene: string) => {
                readerState.currentSceneId = nextScene;
                readerState.dialogue = [
                    { dialogue: 'The chosen branch begins.' },
                ];
                readerState.choice = null;
                readerState.dialogueIndex = 0;
                readerState.canGoNext = false;
            });
            render(ReaderShell, {
                props: {
                    onChoice,
                    createAudioRuntime: () => audio.runtime,
                    createBgmPlayer: () => bgm.player,
                    createVisualRuntime: () => createRuntimeHarness().runtime,
                },
            });
            await tick();
            await vi.advanceTimersByTimeAsync(1000);

            const choose = screen.getByRole('button', { name: 'Choose' });
            await fireEvent.pointerDown(choose);
            await fireEvent.click(choose);
            const dialog = screen.getByRole('dialog', {
                name: /Decision · Act 2/,
            });
            expect(dialog).toBeVisible();
            expect(bgm.player.play).not.toHaveBeenCalled();

            release.resolve(AUDIO_RELEASE_IDENTITY);
            await Promise.resolve();
            await tick();
            expect(bgm.player.play).not.toHaveBeenCalled();

            await fireEvent.click(
                within(dialog).getAllByTestId('crossroads-route')[0]
            );
            expect(onChoice).toHaveBeenCalledWith('b1a_act3');
            await tick();
            expect(bgm.player.play).toHaveBeenCalledTimes(1);
            expect(bgm.player.play).toHaveBeenCalledWith('dawn-apartment');
        });

        it('ignores a second open request while the dialog is already open', async () => {
            stubMatchMedia(false);
            seedChoiceLine();
            render(ReaderShell);
            await tick();
            await vi.advanceTimersByTimeAsync(1000);
            const choose = screen.getByRole('button', { name: 'Choose' });
            await fireEvent.click(choose);
            const dialog = screen.getByRole('dialog', {
                name: /Decision · Act 2/,
            });
            expect(dialog).toBeVisible();

            const cards = within(dialog).getAllByTestId('crossroads-route');
            await fireEvent.focus(cards[1]);
            const lines = dialog.querySelectorAll('.route-line');
            expect(lines[1]).toHaveClass('on');

            // The disabled leaf swallows the second click inside handleNext
            // before it can reach openCrossroads, so assert on what a reopen
            // would disturb: the same dialog element stays mounted and the
            // lit route line stays lit.
            await fireEvent.click(choose);
            expect(screen.getAllByRole('dialog')).toHaveLength(1);
            expect(screen.getByRole('dialog')).toBe(dialog);
            expect(lines[1]).toHaveClass('on');
        });

        it('restores focus to the mobile menu trigger when the opener unmounts at the breakpoint', async () => {
            const mq = stubMatchMedia(false);
            seedChoiceLine();
            render(ReaderShell);
            await tick();
            await vi.advanceTimersByTimeAsync(1000);
            const choose = screen.getByRole('button', { name: 'Choose' });
            choose.focus();
            await fireEvent.click(choose);
            expect(
                screen.getByRole('dialog', { name: /Decision · Act 2/ })
            ).toBeVisible();

            // Crossing the breakpoint swaps NovelReader for MobileNovelReader,
            // so the recorded opener is unmounted while the dialog stays open.
            mq.setMatches(true);
            await tick();
            expect(choose.isConnected).toBe(false);

            await fireEvent.keyDown(window, { key: 'Escape' });
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
            await waitFor(() =>
                expect(
                    document.getElementById('mobile-reader-menu-trigger')
                ).toHaveFocus()
            );
        });

        it('restores focus to the settings trigger when opened by a page-level key without a focused opener', async () => {
            stubMatchMedia(false);
            seedChoiceLine();
            render(ReaderShell);
            await tick();
            await vi.advanceTimersByTimeAsync(1000);
            expect(document.activeElement).toBe(document.body);

            await fireEvent.keyDown(window, { key: 'Enter' });
            expect(
                screen.getByRole('dialog', { name: /Decision · Act 2/ })
            ).toBeVisible();

            await fireEvent.keyDown(window, { key: 'Escape' });
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
            await waitFor(() =>
                expect(
                    document.getElementById('reader-settings-trigger')
                ).toHaveFocus()
            );
        });

        it('opens the dialog without an act caption when the scene id has no act marker', async () => {
            stubMatchMedia(false);
            seedChoiceLine();
            readerState.currentSceneId = 'custom_ending';
            render(ReaderShell);
            await tick();
            await vi.advanceTimersByTimeAsync(1000);

            await fireEvent.click(
                screen.getByRole('button', { name: 'Choose' })
            );
            const dialog = screen.getByRole('dialog', { name: /Decision/ });
            expect(dialog).toBeVisible();
            expect(
                document.getElementById('crossroads-eyebrow')
            ).toHaveTextContent(/^Decision$/);
            expect(screen.getAllByTestId('crossroads-route')).toHaveLength(2);
        });

        it('marks the settings trigger unavailable while a visual overlay is open', async () => {
            stubMatchMedia(false);
            localStorage.setItem(READER_MODE_KEY, 'visual');
            seedChoiceLine();
            render(ReaderShell, {
                props: {
                    createVisualRuntime: () => createRuntimeHarness().runtime,
                },
            });
            await tick();
            await vi.advanceTimersByTimeAsync(1000);

            const trigger = screen.getByRole('button', {
                name: 'Open reader settings',
            });
            expect(trigger).not.toBeDisabled();

            await fireEvent.click(
                screen.getByRole('button', { name: 'Open history' })
            );
            await tick();
            expect(trigger).toBeDisabled();
            expect(trigger).toHaveAttribute('tabindex', '-1');
        });
    });
});

describe('ReaderShell second language', () => {
    const jaDialogue: DialogueEntry[] = [
        { characterId: 'narrator', dialogue: '一行目。' },
        { characterId: 'narrator', dialogue: '二行目。' },
        { characterId: 'narrator', dialogue: '三行目。' },
    ];
    const choiceFlow = {
        start: 'act1',
        nodes: [
            {
                kind: 'scene',
                id: 'act1',
                sceneId: 'act1',
                next: 'choice:choice_act1',
            },
        ],
    } as unknown as StoryFlowConfig;

    function secondPayload(dialogue: DialogueEntry[] = jaDialogue) {
        return {
            dialogue: { act1: dialogue },
            choices: {
                choice_act1: {
                    prompt: 'どうする？',
                    options: [
                        { id: 'b1a', nextScene: 'b1a_act2', label: '進む' },
                        { id: 'b1b', nextScene: 'b1b_act2', label: '戻る' },
                    ],
                },
            },
            flow: choiceFlow,
            locale: 'ja' as const,
            textLocale: 'ja' as const,
        };
    }

    beforeEach(() => {
        localStorage.clear();
        stubMatchMedia(false);
        readerState.dialogue = mockDialogue;
        readerState.storyId = 'elevator_game';
        readerState.currentSceneId = 'act1';
        readerState.locale = 'en';
        readerState.dialogueIndex = 1;
        readerState.activeFlow = flow;
        readerState.hasActivePayload = true;
        readerState.loadStatus = 'ready';
    });

    afterEach(() => {
        vi.clearAllMocks();
        vi.unstubAllEnvs();
    });

    async function openSettings(): Promise<void> {
        await fireEvent.click(
            screen.getByRole('button', { name: 'Open reader settings' })
        );
    }

    it('offers every other language the story has, with Off first', async () => {
        render(ReaderShell, {
            props: { loadSecondLanguageContent: vi.fn() },
        });
        await openSettings();

        const picker = screen.getByRole('group', { name: 'Second language' });
        const buttons = Array.from(picker.querySelectorAll('button'));
        expect(buttons.map(b => b.textContent?.trim())).toEqual([
            'Off',
            '中文',
            '日本語',
        ]);
        expect(buttons[0]).toHaveAttribute('aria-pressed', 'true');
        expect(buttons[2]).toHaveAttribute('lang', 'ja');
        expect(buttons[1]).toHaveAttribute('lang', 'zh-Hant');
    });

    it('hides the picker for a story with no other language', async () => {
        readerState.storyId = 'the_seventh_mirror';
        render(ReaderShell, {
            props: { loadSecondLanguageContent: vi.fn() },
        });
        await openSettings();

        expect(
            screen.queryByRole('group', { name: 'Second language' })
        ).not.toBeInTheDocument();
    });

    it('loads the chosen language, saves it and shows each translated line under its line', async () => {
        const load = vi.fn(async () => secondPayload());
        render(ReaderShell, { props: { loadSecondLanguageContent: load } });
        await openSettings();

        await fireEvent.click(screen.getByRole('button', { name: '日本語' }));

        expect(load).toHaveBeenCalledWith('elevator_game', 'ja');
        expect(localStorage.getItem(READER_SECOND_LANGUAGE_KEY)).toBe('ja');
        await waitFor(() =>
            expect(screen.getByText('一行目。')).toBeInTheDocument()
        );
        const line = screen.getByText('一行目。');
        expect(line).toHaveAttribute('lang', 'ja');
        expect(line).toHaveAttribute('data-testid', 'second-line');
        expect(screen.getByText('First dialogue line.')).toHaveAttribute(
            'lang',
            'en'
        );
    });

    it('restores the saved language and turns it off again', async () => {
        localStorage.setItem(READER_SECOND_LANGUAGE_KEY, 'ja');
        const load = vi.fn(async () => secondPayload());
        render(ReaderShell, { props: { loadSecondLanguageContent: load } });

        await waitFor(() =>
            expect(screen.getByText('一行目。')).toBeInTheDocument()
        );

        await openSettings();
        await fireEvent.click(screen.getByRole('button', { name: 'Off' }));
        await tick();

        expect(screen.queryByText('一行目。')).not.toBeInTheDocument();
        expect(localStorage.getItem(READER_SECOND_LANGUAGE_KEY)).toBeNull();
    });

    it('shows no translation when the scene does not line up', async () => {
        localStorage.setItem(READER_SECOND_LANGUAGE_KEY, 'ja');
        const load = vi.fn(async () => secondPayload(jaDialogue.slice(0, 2)));
        render(ReaderShell, { props: { loadSecondLanguageContent: load } });
        await waitFor(() => expect(load).toHaveBeenCalled());
        await tick();

        expect(screen.queryAllByTestId('second-line')).toHaveLength(0);
    });

    it('ignores a saved language the story lacks', async () => {
        localStorage.setItem(READER_SECOND_LANGUAGE_KEY, 'ja');
        readerState.storyId = 'the_seventh_mirror';
        const load = vi.fn();
        render(ReaderShell, { props: { loadSecondLanguageContent: load } });
        await tick();

        expect(load).not.toHaveBeenCalled();
    });

    it('keeps reading when the translation fails to load', async () => {
        localStorage.setItem(READER_SECOND_LANGUAGE_KEY, 'ja');
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const load = vi.fn(async () => {
            throw new Error('offline');
        });
        render(ReaderShell, { props: { loadSecondLanguageContent: load } });
        await waitFor(() => expect(load).toHaveBeenCalled());
        await tick();

        expect(screen.getByText('First dialogue line.')).toBeInTheDocument();
        expect(screen.queryAllByTestId('second-line')).toHaveLength(0);
        warn.mockRestore();
    });

    it('shows the translated choice prompt and labels inside Crossroads', async () => {
        localStorage.setItem(READER_SECOND_LANGUAGE_KEY, 'ja');
        readerState.activeFlow = choiceFlow;
        readerState.dialogueIndex = 2;
        readerState.choice = {
            prompt: 'What now?',
            options: [
                { id: 'b1a', nextScene: 'b1a_act2', label: 'Go on' },
                { id: 'b1b', nextScene: 'b1b_act2', label: 'Go back' },
            ],
        };
        const load = vi.fn(async () => secondPayload());
        render(ReaderShell, { props: { loadSecondLanguageContent: load } });
        await vi.runAllTimersAsync();

        await fireEvent.click(screen.getByRole('button', { name: 'Choose' }));
        const dialog = await screen.findByRole('dialog', {
            name: /Decision/,
        });
        await waitFor(() =>
            expect(within(dialog).getByText('どうする？')).toHaveAttribute(
                'lang',
                'ja'
            )
        );
        expect(within(dialog).getByText('進む')).toHaveAttribute('lang', 'ja');
        expect(within(dialog).getByText('戻る')).toBeInTheDocument();
    });
});

describe('ReaderShell furigana', () => {
    const rubyPayload = {
        dialogue: {
            act1: [
                {
                    characterId: 'narrator',
                    dialogue: '一行目。',
                    ruby: [{ start: 0, end: 3, reading: 'いちぎょうめ' }],
                },
                { characterId: 'narrator', dialogue: '二行目。' },
                { characterId: 'narrator', dialogue: '三行目。' },
            ],
        },
        choices: {},
        flow,
        locale: 'ja' as const,
        textLocale: 'ja' as const,
    };

    beforeEach(() => {
        localStorage.clear();
        stubMatchMedia(false);
        readerState.dialogue = mockDialogue;
        readerState.storyId = 'elevator_game';
        readerState.currentSceneId = 'act1';
        readerState.locale = 'en';
        readerState.dialogueIndex = 1;
        readerState.activeFlow = flow;
        readerState.choice = null;
        readerState.hasActivePayload = true;
        readerState.loadStatus = 'ready';
    });

    afterEach(() => {
        vi.clearAllMocks();
        vi.unstubAllEnvs();
    });

    it('shows furigana over Japanese text and turns it off from settings', async () => {
        localStorage.setItem(READER_SECOND_LANGUAGE_KEY, 'ja');
        const load = vi.fn(async () => rubyPayload);
        render(ReaderShell, { props: { loadSecondLanguageContent: load } });

        await waitFor(() =>
            expect(document.querySelector('rt')).toHaveTextContent(
                'いちぎょうめ'
            )
        );
        expect(document.querySelector('ruby')).toHaveTextContent('一行目');

        await fireEvent.click(
            screen.getByRole('button', { name: 'Open reader settings' })
        );
        const toggle = screen.getByRole('button', { name: 'Furigana' });
        expect(toggle).toHaveAttribute('aria-pressed', 'true');
        await fireEvent.click(toggle);

        expect(toggle).toHaveAttribute('aria-pressed', 'false');
        expect(document.querySelector('rt')).toBeNull();
        expect(screen.getByText('一行目。')).toBeInTheDocument();
        expect(localStorage.getItem(READER_FURIGANA_KEY)).toBe('off');
    });

    it('remembers furigana turned off', async () => {
        localStorage.setItem(READER_SECOND_LANGUAGE_KEY, 'ja');
        localStorage.setItem(READER_FURIGANA_KEY, 'off');
        const load = vi.fn(async () => rubyPayload);
        render(ReaderShell, { props: { loadSecondLanguageContent: load } });

        await waitFor(() =>
            expect(screen.getByText('一行目。')).toBeInTheDocument()
        );
        expect(document.querySelector('rt')).toBeNull();
    });

    it('offers no furigana switch when no Japanese is on screen', async () => {
        render(ReaderShell, {
            props: { loadSecondLanguageContent: vi.fn() },
        });
        await fireEvent.click(
            screen.getByRole('button', { name: 'Open reader settings' })
        );

        expect(
            screen.queryByRole('button', { name: 'Furigana' })
        ).not.toBeInTheDocument();
    });

    describe('story map', () => {
        beforeEach(() => {
            readerState.activeFlow = branchFlow;
            readerState.activeChoices = branchChoices;
            readerState.currentSceneId = 'b1a_act3';
            readerState.storyId = 'elevator_game';
        });

        async function openSheetFromSettings(): Promise<void> {
            await fireEvent.click(
                screen.getByRole('button', { name: 'Open reader settings' })
            );
            await fireEvent.click(
                screen.getByRole('button', { name: 'Story map' })
            );
        }

        function statusCard(): HTMLElement {
            return screen.getByTestId('story-map-status-card');
        }

        it('offers Story map in Settings only for branching stories', async () => {
            stubMatchMedia(false);
            const first = render(ReaderShell);
            await fireEvent.click(
                screen.getByRole('button', { name: 'Open reader settings' })
            );
            expect(
                screen.getByRole('button', { name: 'Story map' })
            ).toBeInTheDocument();
            first.unmount();

            readerState.activeFlow = flow;
            readerState.activeChoices = null;
            readerState.currentSceneId = 'act1';
            render(ReaderShell);
            await fireEvent.click(
                screen.getByRole('button', { name: 'Open reader settings' })
            );
            expect(
                screen.queryByRole('button', { name: 'Story map' })
            ).not.toBeInTheDocument();
        });

        it('opens the sheet from Settings, locks the reader, and blocks a second dialog', async () => {
            stubMatchMedia(false);
            const snapshot = vi.fn(() =>
                mapProgress(['act1', 'act2', 'b1a_act3'])
            );
            render(ReaderShell, {
                props: { getCurrentStoryProgressSnapshot: snapshot },
            });
            const trigger = screen.getByRole('button', {
                name: 'Open reader settings',
            });
            await fireEvent.click(trigger);
            await fireEvent.click(
                screen.getByRole('button', { name: 'Story map' })
            );

            expect(
                screen.getByRole('dialog', { name: 'Story map' })
            ).toBeInTheDocument();
            expect(screen.getByText('The Elevator Game')).toBeInTheDocument();
            expect(
                screen.queryByRole('dialog', { name: 'Reader settings' })
            ).not.toBeInTheDocument();
            expect(screen.getByTestId('reader-ready')).toHaveAttribute('inert');
            expect(screen.getByTestId('reader-ready')).toHaveAttribute(
                'aria-hidden',
                'true'
            );
            expect(trigger).toBeDisabled();
            expect(trigger).toHaveAttribute('tabindex', '-1');

            trigger.click();
            expect(
                screen.queryByRole('dialog', { name: 'Reader settings' })
            ).not.toBeInTheDocument();
            expect(
                screen.getByRole('dialog', { name: 'Story map' })
            ).toBeInTheDocument();
        });

        it.each([
            [
                'Escape',
                async () => {
                    await fireEvent.keyDown(window, { key: 'Escape' });
                },
            ],
            [
                'scrim',
                async () => {
                    await fireEvent.click(
                        screen.getByTestId('story-map-scrim')
                    );
                },
            ],
        ])(
            'closes through %s and restores focus to the Settings trigger',
            async (_label, closeSheet) => {
                stubMatchMedia(false);
                render(ReaderShell, {
                    props: {
                        getCurrentStoryProgressSnapshot: vi.fn(() =>
                            mapProgress(['act1', 'act2', 'b1a_act3'])
                        ),
                    },
                });
                const trigger = screen.getByRole('button', {
                    name: 'Open reader settings',
                });
                await fireEvent.click(trigger);
                await fireEvent.click(
                    screen.getByRole('button', { name: 'Story map' })
                );

                await closeSheet();

                expect(
                    screen.queryByRole('dialog', { name: 'Story map' })
                ).not.toBeInTheDocument();
                expect(screen.getByTestId('reader-ready')).not.toHaveAttribute(
                    'inert'
                );
                await waitFor(() => expect(trigger).toHaveFocus());
                expect(trigger).toBeEnabled();
                expect(trigger).not.toHaveAttribute('tabindex', '-1');
            }
        );

        it('opens from the phone text chrome and restores focus to the menu toggle', async () => {
            stubMatchMedia(true);
            render(ReaderShell, {
                props: {
                    getCurrentStoryProgressSnapshot: vi.fn(() =>
                        mapProgress(['act1', 'act2', 'b1a_act3'])
                    ),
                },
            });
            const menuTrigger = screen.getByRole('button', {
                name: 'Open menu',
            });
            await fireEvent.click(menuTrigger);
            await fireEvent.click(
                screen.getByRole('button', { name: 'Open story map' })
            );

            expect(
                screen.getByRole('dialog', { name: 'Story map' })
            ).toBeInTheDocument();
            expect(
                screen.queryByRole('button', { name: 'Open reader settings' })
            ).not.toBeInTheDocument();

            await fireEvent.keyDown(window, { key: 'Escape' });

            expect(
                screen.queryByRole('dialog', { name: 'Story map' })
            ).not.toBeInTheDocument();
            await waitFor(() => expect(menuTrigger).toHaveFocus());
        });

        it('opens the sheet from Settings in visual mode', async () => {
            stubMatchMedia(false);
            localStorage.setItem(READER_MODE_KEY, 'visual');
            render(ReaderShell, {
                props: {
                    createVisualRuntime: () => createRuntimeHarness().runtime,
                    getCurrentStoryProgressSnapshot: vi.fn(() =>
                        mapProgress(['act1', 'act2', 'b1a_act3'])
                    ),
                },
            });

            await openSheetFromSettings();

            expect(
                screen.getByRole('dialog', { name: 'Story map' })
            ).toBeInTheDocument();
            expect(screen.getByTestId('reader-ready')).toHaveAttribute('inert');
        });

        it('shows a just-finished ending from the snapshot taken on open', async () => {
            stubMatchMedia(false);
            const snapshot = vi.fn(() =>
                mapProgress(
                    ['act1', 'act2', 'b1a_act3', 'b1b_act3'],
                    ['b1b_act3']
                )
            );
            readerState.currentSceneId = 'b1b_act3';
            render(ReaderShell, {
                props: { getCurrentStoryProgressSnapshot: snapshot },
            });
            const callsBeforeOpen = snapshot.mock.calls.length;

            await openSheetFromSettings();

            expect(snapshot.mock.calls.length).toBeGreaterThan(callsBeforeOpen);
            const dialog = screen.getByRole('dialog', { name: 'Story map' });
            expect(dialog.querySelector('[data-kind="ending"]')).not.toBeNull();
            expect(
                within(statusCard()).getByLabelText('1 ending')
            ).toBeInTheDocument();
        });

        it('jumps to a decision prompt through onNavigate and closes the sheet', async () => {
            stubMatchMedia(false);
            const onNavigate = vi.fn();
            render(ReaderShell, {
                props: {
                    onNavigate,
                    getCurrentStoryProgressSnapshot: vi.fn(() =>
                        mapProgress(['act1', 'act2', 'b1a_act3'])
                    ),
                },
            });

            await openSheetFromSettings();
            await fireEvent.click(
                screen.getByRole('button', { name: 'Decision · 2 options' })
            );
            await fireEvent.click(
                within(statusCard()).getByRole('button', {
                    name: 'Jump to this decision',
                })
            );

            expect(onNavigate).toHaveBeenCalledWith('act2', 'end');
            expect(
                screen.queryByRole('dialog', { name: 'Story map' })
            ).not.toBeInTheDocument();
        });

        it('refreshes the snapshot on scene changes but not line changes', async () => {
            stubMatchMedia(false);
            const snapshot = vi.fn(() =>
                mapProgress(['act1', 'act2', 'b1a_act3'])
            );
            render(ReaderShell, {
                props: { getCurrentStoryProgressSnapshot: snapshot },
            });
            const initial = snapshot.mock.calls.length;

            readerState.currentSceneId = 'act2';
            await tick();
            expect(snapshot.mock.calls.length).toBe(initial + 1);

            readerState.dialogueIndex = 1;
            await tick();
            expect(snapshot.mock.calls.length).toBe(initial + 1);
        });

        it('restricts the Acts panel to visited scenes for branching stories', async () => {
            stubMatchMedia(false);
            const snapshot = vi.fn(() => mapProgress(['act1']));
            readerState.currentSceneId = 'act1';
            render(ReaderShell, {
                props: { getCurrentStoryProgressSnapshot: snapshot },
            });

            await fireEvent.click(
                screen.getByRole('button', { name: 'Open acts panel' })
            );

            expect(
                screen.getByRole('button', { name: 'Act 1' })
            ).toBeInTheDocument();
            expect(
                screen.queryByRole('button', { name: 'Act 2' })
            ).not.toBeInTheDocument();
            expect(
                screen.queryByRole('button', { name: 'Act 3' })
            ).not.toBeInTheDocument();
        });

        it('keeps the Acts panel unrestricted for linear stories', async () => {
            stubMatchMedia(false);
            readerState.activeFlow = bgmFlow;
            readerState.activeChoices = null;
            readerState.currentSceneId = 'act1';
            render(ReaderShell);

            await fireEvent.click(
                screen.getByRole('button', { name: 'Open acts panel' })
            );

            for (const label of ['Act 1', 'Act 2', 'Act 3']) {
                expect(
                    screen.getByRole('button', { name: label })
                ).toBeInTheDocument();
            }
        });

        it('keeps ancestor acts visible to Acts and the sheet with a null snapshot', async () => {
            stubMatchMedia(false);
            readerState.activeFlow = deepBranchFlow;
            render(ReaderShell, {
                props: { getCurrentStoryProgressSnapshot: () => null },
            });

            await fireEvent.click(
                screen.getByRole('button', { name: 'Open acts panel' })
            );
            for (const label of ['Act 1', 'Act 2', 'Act 3']) {
                expect(
                    screen.getByRole('button', { name: label })
                ).toBeInTheDocument();
            }
            expect(
                screen.queryByRole('button', { name: 'Act 4' })
            ).not.toBeInTheDocument();

            await openSheetFromSettings();
            for (const label of [
                'Expand Acts 1–2',
                'Current position: Act 3 — Left path',
            ]) {
                expect(
                    screen.getByRole('button', { name: label })
                ).toBeInTheDocument();
            }
            expect(
                screen.queryByRole('button', { name: 'Acts 3–4 — Right path' })
            ).not.toBeInTheDocument();
        });

        it('keeps ancestor acts visible in the mobile drawer with a null snapshot', async () => {
            stubMatchMedia(true);
            readerState.activeFlow = deepBranchFlow;
            render(ReaderShell, {
                props: { getCurrentStoryProgressSnapshot: () => null },
            });

            await fireEvent.click(
                screen.getByRole('button', { name: 'Open menu' })
            );
            await fireEvent.click(
                screen.getByRole('button', { name: 'Open acts panel' })
            );

            for (const label of ['Act 1', 'Act 2', 'Act 3']) {
                expect(
                    screen.getByRole('button', { name: label })
                ).toBeInTheDocument();
            }
            expect(
                screen.queryByRole('button', { name: 'Act 4' })
            ).not.toBeInTheDocument();
        });

        it('closes the sheet and unlocks Settings when the story becomes ineligible', async () => {
            stubMatchMedia(false);
            render(ReaderShell, {
                props: {
                    getCurrentStoryProgressSnapshot: vi.fn(() =>
                        mapProgress(['act1', 'act2', 'b1a_act3'])
                    ),
                },
            });
            const trigger = screen.getByRole('button', {
                name: 'Open reader settings',
            });
            await fireEvent.click(trigger);
            await fireEvent.click(
                screen.getByRole('button', { name: 'Story map' })
            );
            expect(
                screen.getByRole('dialog', { name: 'Story map' })
            ).toBeInTheDocument();

            readerState.activeFlow = flow;
            readerState.activeChoices = null;
            readerState.currentSceneId = 'act1';
            await tick();

            expect(
                screen.queryByRole('dialog', { name: 'Story map' })
            ).not.toBeInTheDocument();
            expect(trigger).toBeEnabled();
        });
    });
});
