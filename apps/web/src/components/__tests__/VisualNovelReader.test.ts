// @vitest-environment jsdom
// jsdom does not implement PointerEvent; the reader's tap advancement reads
// pointerType/isPrimary/coordinates from real pointer events.
if (
    typeof window !== 'undefined' &&
    typeof window.PointerEvent === 'undefined'
) {
    class TestPointerEvent extends MouseEvent {
        readonly pointerId: number;
        readonly pointerType: string;
        readonly isPrimary: boolean;

        constructor(type: string, init: PointerEventInit = {}) {
            super(type, init);
            this.pointerId = init.pointerId ?? 0;
            this.pointerType = init.pointerType ?? '';
            this.isPrimary = init.isPrimary ?? false;
        }
    }
    Object.defineProperty(window, 'PointerEvent', {
        value: TestPointerEvent,
        configurable: true,
    });
}

// jsdom likewise lacks the inert property reflection Svelte writes.
if (typeof HTMLElement !== 'undefined' && !('inert' in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, 'inert', {
        get(this: HTMLElement) {
            return this.hasAttribute('inert');
        },
        set(this: HTMLElement, value: boolean) {
            this.toggleAttribute('inert', Boolean(value));
        },
        configurable: true,
    });
}
import { afterEach, describe, expect, it, vi } from 'vitest';
import { tick } from 'svelte';
import {
    fireEvent,
    render,
    screen,
    waitFor,
    within,
} from '@testing-library/svelte';
import '@testing-library/jest-dom';
import type {
    ChoiceDefinition,
    DialogueEntry,
    StoryFlowConfig,
} from '@aquila/stories';
import type {
    VisualSnapshot,
    VisualStateController,
} from '@/lib/visual-assets';

vi.mock('@aquila/stories/translations', async importOriginal => ({
    ...(await importOriginal<typeof import('@aquila/stories/translations')>()),
    getTranslations: vi.fn((locale: string) => ({
        reader: {
            unknown: 'Unknown',
            continue: 'Continue',
            revealText: 'Reveal text',
            choose: 'Choose',
            nextScene: 'Next Scene',
            complete: 'Complete',
            bookmark: 'Bookmark',
            pageDisplay: 'Page {current} of {total}',
            actPanel: 'Acts',
            actLabel: 'Act {n}',
            actFinal: 'Final',
            actEpilogue: 'Epilogue',
            chapterLabel: 'Chapter {n}',
            openActsPanel: 'Open acts panel',
            closeActsPanel: 'Close acts panel',
            historyTitle: 'History',
            openHistory: 'Open history',
            closeHistory: 'Close history',
            hideDialogue: 'Hide dialogue box',
            showDialogue: 'Show dialogue box',
            replayVoice: 'Play voice',
            dialogueBodyLabel: 'Dialogue content',
            tapToContinue: 'Tap to continue',
            lineProgress: 'Line {current} of {total}',
            readerMode: 'Reader mode',
            textMode: 'Text',
            visualNovelMode: 'Visual Novel',
            openSettings: 'Open reader settings',
            settingsTitle: 'Reader settings',
            closeSettings: 'Close reader settings',
            visualStaleRelease: 'Using previously validated visuals',
            visualAssetFallback: 'Some visuals are unavailable',
            visualUnavailable: 'Visuals are unavailable',
        },
        characterNames: {
            narrator: 'Narrator',
        },
        common: {
            backToHome: '← Back to Home',
            backToHomeLabel: 'Back to Home',
        },
        locale,
    })),
}));

import VisualNovelReader from '../VisualNovelReader.svelte';

const flow = {
    start: 'b1a_act1',
    nodes: [
        {
            kind: 'scene',
            id: 'b1a_act1',
            sceneId: 'b1a_act1',
            next: 'b1a_act2',
        },
        {
            kind: 'scene',
            id: 'b1a_act2',
            sceneId: 'b1a_act2',
            next: null,
        },
    ],
} as unknown as StoryFlowConfig;

const dialogue: DialogueEntry[] = [
    {
        characterId: 'narrator',
        dialogue: 'First visual line.',
        background: 'room',
        portrait: 'narrator-neutral',
    },
    { characterId: 'narrator', dialogue: 'Second visual line.' },
    { dialogue: 'Third visual line.' },
];

const choice: ChoiceDefinition = {
    prompt: 'Choose a route',
    options: [
        { id: 'left', label: 'Take the left path', nextScene: 'b1a_act2' },
    ],
};

const omittedLayer = {
    state: 'omitted' as const,
    identity: null,
    objectUrl: null,
    width: null,
    height: null,
};

const readySnapshot: VisualSnapshot = {
    release: 'ready',
    activeBackground: {
        state: 'ready',
        identity: 'background:room',
        objectUrl: 'blob:active',
        width: 1600,
        height: 900,
    },
    stagingBackground: {
        state: 'ready',
        identity: 'background:hall',
        objectUrl: 'blob:staging',
        width: 1600,
        height: 900,
    },
    portraits: {
        left: {
            state: 'ready',
            identity: 'portrait:yuma',
            objectUrl: 'blob:portrait-yuma',
            width: 800,
            height: 1200,
        },
        right: {
            state: 'ready',
            identity: 'portrait:mio',
            objectUrl: 'blob:portrait-mio',
            width: 800,
            height: 1200,
        },
    },
    activePortraitSlot: 'right',
    releaseIdentity: null,
    status: null,
};

function makeController(initialSnapshot: VisualSnapshot = readySnapshot) {
    let listener: ((snapshot: VisualSnapshot) => void) | null = null;
    const unsubscribe = vi.fn();
    const controller = {
        subscribe: vi.fn((next: (snapshot: VisualSnapshot) => void) => {
            listener = next;
            next(initialSnapshot);
            return unsubscribe;
        }),
        update: vi.fn(),
        commitBackgroundTransition: vi.fn(),
        dispose: vi.fn(),
    } as unknown as VisualStateController;

    return {
        controller,
        unsubscribe,
        emit(snapshot: VisualSnapshot) {
            listener?.(snapshot);
        },
    };
}

/** Stub one element's scrollport (happy-dom reports 0×0 scrollports), so
 *  the readability scroll decision runs against real numbers. scrollTop
 *  clamps to the scroll range like a browser (happy-dom stores raw
 *  assignments), so a bottom snap lands at scrollHeight − clientHeight. */
function stubScrollport(
    body: HTMLElement,
    clientHeight: number,
    scrollHeight: number
): void {
    Object.defineProperty(body, 'clientHeight', {
        configurable: true,
        value: clientHeight,
    });
    Object.defineProperty(body, 'scrollHeight', {
        configurable: true,
        value: scrollHeight,
    });
    let scrollTop = 0;
    Object.defineProperty(body, 'scrollTop', {
        configurable: true,
        get: () => scrollTop,
        set: (value: number) => {
            scrollTop = Math.max(
                0,
                Math.min(value, scrollHeight - clientHeight)
            );
        },
    });
}

interface RectRule {
    matches: (element: Element) => boolean;
    rect: {
        top?: number;
        bottom?: number;
        height?: number;
        left?: number;
        right?: number;
        width?: number;
    };
}
interface StyleRule {
    matches: (element: Element) => boolean;
    style: Record<string, string>;
}
const emptyRect = () =>
    ({
        top: 0,
        bottom: 0,
        left: 0,
        right: 0,
        width: 0,
        height: 0,
        x: 0,
        y: 0,
        toJSON: () => '',
    }) as DOMRect;

/** Predicates and rules are evaluated at call time, so they can be pinned
 *  before render and still match elements the component creates later. */
const isDialogueBody = (element: Element) =>
    element.getAttribute('data-testid') === 'visual-dialogue-body';
const isTypewriterCursor = (element: Element) =>
    element.getAttribute('data-testid') === 'visual-typewriter-cursor';
const isSpeaker = (element: Element) => element.classList.contains('speaker');
const isDialogueText = (element: Element) =>
    element.classList.contains('dialogue-text');
const isDialogueBox = (element: Element) =>
    element.getAttribute('data-testid') === 'visual-dialogue-box';
const isDialogueFooter = (element: Element) =>
    element.getAttribute('data-testid') === 'visual-dialogue-footer';
const isDocumentRoot = (element: Element) =>
    element === document.documentElement;

/** Pin getBoundingClientRect for matched elements at the browser-API
 *  boundary; unmatched elements report an empty rect at the origin. The
 *  LAST matching rule wins, so a test can re-pin mid-flight. */
function makeRectStubs() {
    const rules: RectRule[] = [];
    const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect');
    spy.mockImplementation(function (this: Element) {
        const rule = [...rules].reverse().find(rule => rule.matches(this));
        return { ...emptyRect(), ...(rule?.rect ?? {}) };
    });
    return {
        pin(matches: (element: Element) => boolean, rect: RectRule['rect']) {
            rules.push({ matches, rect });
        },
        restore() {
            spy.mockRestore();
        },
    };
}

/** Override getComputedStyle for matched elements (the line heights,
 *  margins and font sizes the readability scroll and the compact-controls
 *  measurement consume); other elements keep their real computed values. */
function makeComputedStyleStubs() {
    const rules: StyleRule[] = [];
    const real = window.getComputedStyle.bind(window);
    const spy = vi.spyOn(window, 'getComputedStyle');
    spy.mockImplementation((element: Element) => {
        const rule = [...rules].reverse().find(rule => rule.matches(element));
        if (rule) return rule.style as unknown as CSSStyleDeclaration;
        return real(element);
    });
    return {
        pin(matches: (element: Element) => boolean, style: StyleRule['style']) {
            rules.push({ matches, style });
        },
        restore() {
            spy.mockRestore();
        },
    };
}

/** Capturing ResizeObserver double (happy-dom's never delivers): lets a test
 *  fire real measurement passes at the browser-API boundary. */
function installCapturingResizeObserver() {
    const browser = window as unknown as Record<string, unknown>;
    const original = browser.ResizeObserver;
    const instances: {
        observe: ReturnType<typeof vi.fn>;
        disconnect: ReturnType<typeof vi.fn>;
        callback: VoidFunction;
    }[] = [];
    class TestResizeObserver {
        observe = vi.fn();
        disconnect = vi.fn();
        callback: VoidFunction;
        constructor(callback: VoidFunction) {
            this.callback = callback;
            instances.push(this);
        }
    }
    browser.ResizeObserver = TestResizeObserver;
    return {
        observing(target: Element) {
            return instances.find(instance =>
                instance.observe.mock.calls.some(
                    ([observed]) => observed === target
                )
            );
        },
        restore() {
            if (original === undefined) delete browser.ResizeObserver;
            else browser.ResizeObserver = original;
        },
    };
}

const originalMatchMedia = Object.getOwnPropertyDescriptor(
    window,
    'matchMedia'
);

function setReducedMotion(matches: boolean): void {
    Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        value: vi.fn(() => ({
            matches,
            media: '(prefers-reduced-motion: reduce)',
            onchange: null,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            addListener: vi.fn(),
            removeListener: vi.fn(),
            dispatchEvent: vi.fn(),
        })),
    });
}

/** Undo setReducedMotion even on failure: a replaced window.matchMedia
 *  must not leak into the remaining suites. */
function restoreMatchMedia(): void {
    if (originalMatchMedia) {
        Object.defineProperty(window, 'matchMedia', originalMatchMedia);
    } else {
        delete (window as { matchMedia?: unknown }).matchMedia;
    }
}

function renderReader(overrides: Record<string, unknown> = {}) {
    const runtime = makeController();
    const onIndexChange = vi.fn();
    const props: Record<string, unknown> = {
        controller: runtime.controller,
        flow,
        dialogue,
        dialogueIndex: 0,
        storyId: 'the_seventh_mirror',
        currentSceneId: 'b1a_act1',
        canGoNext: false,
        choice: null,
        locale: 'en',
        onOpenChoice: vi.fn(),
        onBookmark: vi.fn(),
        onNext: vi.fn(),
        onNavigate: vi.fn(),
        onIndexChange,
        showBookmarkButton: true,
        backUrl: '/en/stories',
        isInitialMount: true,
        interactionDisabled: false,
        onOverlayChange: vi.fn(),
        ...overrides,
    };
    const result = render(VisualNovelReader, { props });
    return {
        ...result,
        runtime,
        onIndexChange,
        rerender: (next: Record<string, unknown>) =>
            result.rerender({ ...props, ...next }),
    };
}

describe('VisualNovelReader', () => {
    it('reveals the current line before opening its choice', async () => {
        const text = `${'A long passage. '.repeat(20)}漢`;
        const onOpenChoice = vi.fn();
        const { container, onIndexChange } = renderReader({
            dialogue: [
                {
                    dialogue: text,
                    ruby: [
                        {
                            start: text.length - 1,
                            end: text.length,
                            reading: 'かん',
                        },
                    ],
                },
            ],
            secondDialogue: [{ dialogue: 'Complete translation' }],
            choice,
            onOpenChoice,
        });
        expect(screen.queryByTestId('second-line')).not.toBeInTheDocument();
        expect(
            container.querySelector('rt')?.closest('[aria-hidden="true"]')
        ).not.toBeNull();
        await fireEvent.click(
            screen.getByRole('button', { name: 'Reveal text' })
        );
        await vi.advanceTimersByTimeAsync(30);
        expect(container.querySelector('.ruby-line')?.textContent).toBe(
            `${text}(かん)`
        );
        expect(screen.getByTestId('second-line')).toHaveTextContent(
            'Complete translation'
        );
        expect(onIndexChange).not.toHaveBeenCalled();
        expect(onOpenChoice).not.toHaveBeenCalled();
        await fireEvent.click(screen.getByRole('button', { name: 'Choose' }));
        expect(onOpenChoice).toHaveBeenCalledOnce();
    });

    afterEach(() => {
        vi.clearAllMocks();
    });

    it('reports History overlay ownership to the shell and clears it on close/unmount', async () => {
        setReducedMotion(false);
        const onOverlayChange = vi.fn();
        const { unmount } = renderReader({ onOverlayChange });
        const trigger = screen.getByRole('button', { name: 'Open history' });

        await fireEvent.click(trigger);
        expect(onOverlayChange).toHaveBeenLastCalledWith(true);

        await fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
        expect(onOverlayChange).toHaveBeenLastCalledWith(false);

        unmount();
        expect(onOverlayChange).toHaveBeenLastCalledWith(false);
    });

    it('renders stable verified image layers and the visual release hooks', () => {
        setReducedMotion(false);
        renderReader({ isInitialMount: false });

        expect(screen.getByTestId('visual-novel-reader')).toHaveAttribute(
            'data-visual-release-state',
            'ready'
        );
        expect(screen.getByTestId('visual-novel-reader')).toHaveAttribute(
            'data-reader-mode',
            'visual'
        );
        expect(screen.getByTestId('visual-portrait-left')).toHaveAttribute(
            'data-portrait-state',
            'ready'
        );
        expect(screen.getByTestId('visual-portrait-left')).toHaveAttribute(
            'data-portrait-active',
            'false'
        );
        expect(screen.getByTestId('visual-portrait-left')).toHaveAttribute(
            'src',
            'blob:portrait-yuma'
        );
        expect(screen.getByTestId('visual-portrait-right')).toHaveAttribute(
            'data-portrait-state',
            'ready'
        );
        expect(screen.getByTestId('visual-portrait-right')).toHaveAttribute(
            'data-portrait-active',
            'true'
        );
        expect(screen.getByTestId('visual-portrait-right')).toHaveAttribute(
            'src',
            'blob:portrait-mio'
        );
        expect(
            document.querySelector('[data-bg-layer="active"]')
        ).toHaveAttribute('src', 'blob:active');
        expect(
            document.querySelector('[data-bg-layer="staging"]')
        ).toHaveAttribute('src', 'blob:staging');
    });

    it('pins active portrait attributes without churning portrait sources', async () => {
        setReducedMotion(false);
        const runtime = makeController();
        renderReader({ controller: runtime.controller, isInitialMount: false });

        expect(screen.getByTestId('visual-portrait-left')).toHaveAttribute(
            'data-portrait-active',
            'false'
        );
        expect(screen.getByTestId('visual-portrait-right')).toHaveAttribute(
            'data-portrait-active',
            'true'
        );

        runtime.emit({ ...readySnapshot, activePortraitSlot: null });
        await Promise.resolve();

        expect(screen.getByTestId('visual-portrait-left')).toHaveAttribute(
            'data-portrait-active',
            'false'
        );
        expect(screen.getByTestId('visual-portrait-right')).toHaveAttribute(
            'data-portrait-active',
            'false'
        );
        expect(screen.getByTestId('visual-portrait-left')).toHaveAttribute(
            'src',
            'blob:portrait-yuma'
        );
        expect(screen.getByTestId('visual-portrait-right')).toHaveAttribute(
            'src',
            'blob:portrait-mio'
        );
    });

    it('uses empty portrait snapshots when no controller is supplied', () => {
        setReducedMotion(false);
        renderReader({ controller: null, isInitialMount: false });

        expect(screen.getByTestId('visual-portrait-left')).toHaveAttribute(
            'data-portrait-state',
            'omitted'
        );
        expect(screen.getByTestId('visual-portrait-right')).toHaveAttribute(
            'data-portrait-state',
            'omitted'
        );
        expect(screen.getByTestId('visual-portrait-left')).not.toHaveAttribute(
            'src'
        );
        expect(screen.getByTestId('visual-portrait-right')).not.toHaveAttribute(
            'src'
        );
    });

    it('renders the rail Home link but no Bookmark control in Visual mode', () => {
        setReducedMotion(false);
        renderReader();

        expect(
            screen.getByRole('link', { name: 'Back to Home' })
        ).toHaveAttribute('href', '/en/stories');
        expect(
            screen.queryByRole('button', { name: 'Bookmark' })
        ).not.toBeInTheDocument();
        expect(
            screen.getByRole('button', { name: 'Open history' })
        ).toBeInTheDocument();
    });

    it('keeps History and both dialogue rows mounted inside the panel while typing', async () => {
        setReducedMotion(false);
        renderReader();

        const box = screen.getByTestId('visual-dialogue-box');
        expect(
            within(box).getByRole('button', { name: 'Open history' })
        ).toBeInTheDocument();
        expect(screen.getByTestId('visual-dialogue-body')).toBeInTheDocument();
        expect(
            screen.getByTestId('visual-dialogue-footer')
        ).toBeInTheDocument();
        expect(document.querySelector('.reader-controls')).toBeNull();

        await vi.runAllTimersAsync();

        expect(screen.getByTestId('visual-dialogue-body')).toBeInTheDocument();
        expect(
            screen.getByTestId('visual-dialogue-footer')
        ).toBeInTheDocument();
    });

    it('exposes the dialogue body as a focusable scroll region', async () => {
        setReducedMotion(false);
        const { onIndexChange } = renderReader({ isInitialMount: false });
        const body = screen.getByTestId('visual-dialogue-body');

        expect(body).toHaveAttribute('role', 'region');
        expect(body).toHaveAttribute('aria-label', 'Dialogue content');
        expect(body).toHaveAttribute('tabindex', '0');
        expect(body).not.toHaveAttribute('data-reader-interactive');

        body.focus();
        expect(body).toHaveFocus();
        await fireEvent.keyDown(body, { key: ' ' });
        expect(onIndexChange).not.toHaveBeenCalled();
        await fireEvent.keyDown(body, { key: 'Enter' });
        expect(onIndexChange).toHaveBeenCalledWith(1);
    });

    it('advances on a stationary dialogue-body pointer tap', async () => {
        setReducedMotion(false);
        const { onIndexChange } = renderReader({ isInitialMount: false });
        await vi.runAllTimersAsync();
        const body = screen.getByTestId('visual-dialogue-body');

        await fireEvent.pointerDown(body, {
            button: 0,
            pointerType: 'touch',
            isPrimary: true,
            pointerId: 1,
            clientX: 100,
            clientY: 200,
        });
        await fireEvent.pointerUp(body, {
            button: 0,
            pointerType: 'touch',
            isPrimary: true,
            pointerId: 1,
            clientX: 100,
            clientY: 200,
        });

        expect(onIndexChange).toHaveBeenCalledWith(1);
    });

    it('does not advance after a dialogue-body pointer gesture moves', async () => {
        setReducedMotion(false);
        const { onIndexChange } = renderReader({ isInitialMount: false });
        await vi.runAllTimersAsync();
        const body = screen.getByTestId('visual-dialogue-body');

        await fireEvent.pointerDown(body, {
            button: 0,
            pointerType: 'touch',
            isPrimary: true,
            pointerId: 1,
            clientX: 100,
            clientY: 200,
        });
        await fireEvent.pointerMove(body, {
            pointerType: 'touch',
            isPrimary: true,
            pointerId: 1,
            clientX: 100,
            clientY: 250,
        });
        await fireEvent.pointerUp(body, {
            button: 0,
            pointerType: 'touch',
            isPrimary: true,
            pointerId: 1,
            clientX: 100,
            clientY: 200,
        });

        expect(onIndexChange).not.toHaveBeenCalled();
    });

    it('keeps all three image elements mounted and clears absent sources', () => {
        setReducedMotion(false);
        const runtime = makeController({
            release: 'ready',
            activeBackground: omittedLayer,
            stagingBackground: omittedLayer,
            portraits: { left: omittedLayer, right: omittedLayer },
            activePortraitSlot: null,
            releaseIdentity: null,
            status: null,
        });
        renderReader({
            controller: runtime.controller,
            isInitialMount: false,
        });

        expect(document.querySelectorAll('img')).toHaveLength(4);
        expect(
            document.querySelector('[data-bg-layer="active"]')
        ).not.toHaveAttribute('src');
        expect(
            document.querySelector('[data-bg-layer="staging"]')
        ).not.toHaveAttribute('src');
        expect(screen.getByTestId('visual-portrait-left')).not.toHaveAttribute(
            'src'
        );
        expect(screen.getByTestId('visual-portrait-right')).not.toHaveAttribute(
            'src'
        );
    });

    it('updates and unsubscribes from the retained controller without disposing it', async () => {
        setReducedMotion(false);
        const { runtime, unmount } = renderReader({ dialogueIndex: 1 });
        await Promise.resolve();

        expect(runtime.controller.update).toHaveBeenCalledWith(
            expect.objectContaining({
                storyId: 'the_seventh_mirror',
                sceneId: 'b1a_act1',
                dialogueIndex: 1,
                dialogue,
                flow,
            })
        );

        unmount();
        expect(runtime.unsubscribe).toHaveBeenCalledOnce();
        expect(runtime.controller.dispose).not.toHaveBeenCalled();
    });

    it('uses the first touch action to skip typing and the second to advance', async () => {
        setReducedMotion(false);
        const { onIndexChange } = renderReader();
        const root = screen.getByTestId('visual-novel-reader');
        await vi.advanceTimersByTimeAsync(60);

        await fireEvent.pointerDown(root, {
            button: 0,
            pointerType: 'touch',
            isPrimary: true,
        });
        await fireEvent.pointerUp(root, {
            button: 0,
            pointerType: 'touch',
            isPrimary: true,
        });
        await vi.advanceTimersByTimeAsync(50);
        expect(screen.getByText('First visual line.')).toBeInTheDocument();
        expect(onIndexChange).not.toHaveBeenCalled();

        await fireEvent.pointerDown(root, {
            button: 0,
            pointerType: 'touch',
            isPrimary: true,
        });
        await fireEvent.pointerUp(root, {
            button: 0,
            pointerType: 'touch',
            isPrimary: true,
        });
        expect(onIndexChange).toHaveBeenCalledWith(1);
    });

    it('shows a Choose footer action on the final choice line and calls onOpenChoice', async () => {
        setReducedMotion(false);
        const onNext = vi.fn();
        const onOpenChoice = vi.fn();
        renderReader({
            dialogue: [dialogue[0]],
            dialogueIndex: 0,
            choice,
            onNext,
            onOpenChoice,
        });
        await vi.runAllTimersAsync();

        const choose = screen.getByRole('button', { name: 'Choose' });
        expect(screen.getByText('First visual line.')).toBeInTheDocument();
        expect(screen.queryByText('Choose a route')).not.toBeInTheDocument();
        expect(
            screen.queryByRole('button', { name: 'Take the left path' })
        ).not.toBeInTheDocument();

        await fireEvent.click(choose);
        expect(onOpenChoice).toHaveBeenCalledTimes(1);
        expect(onNext).not.toHaveBeenCalled();
    });

    it('keeps the Continue footer action in a choice scene before the final line', async () => {
        setReducedMotion(false);
        renderReader({ choice, dialogueIndex: 0 });
        await vi.runAllTimersAsync();

        expect(
            screen.getByRole('button', { name: 'Continue' })
        ).toBeInTheDocument();
        expect(screen.queryByText('Choose a route')).not.toBeInTheDocument();
        expect(
            screen.queryByRole('button', { name: 'Take the left path' })
        ).not.toBeInTheDocument();
    });

    it('keeps the Next Scene footer action for an empty scene that can advance', async () => {
        // An empty linear scene is valid input and keyboard advance still
        // works, so the footer progression action must not depend on
        // currentDialogue being present.
        setReducedMotion(false);
        const onNext = vi.fn();
        renderReader({ dialogue: [], canGoNext: true, onNext });
        await vi.runAllTimersAsync();

        await fireEvent.click(
            screen.getByRole('button', { name: 'Next Scene' })
        );
        expect(onNext).toHaveBeenCalledOnce();
    });

    it('makes reader content inert while backlog owns focus and restores the trigger', async () => {
        setReducedMotion(false);
        renderReader({ isInitialMount: false });
        const trigger = screen.getByRole('button', { name: 'Open history' });
        await fireEvent.click(trigger);

        expect(screen.getByTestId('visual-reader-content')).toHaveAttribute(
            'inert'
        );
        expect(screen.getByRole('dialog')).toContainElement(
            document.activeElement
        );

        await fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(trigger).toHaveFocus();
    });

    it('does not advance from interactive controls', async () => {
        setReducedMotion(false);
        const { onIndexChange } = renderReader({ isInitialMount: false });
        const history = screen.getByRole('button', { name: 'Open history' });

        await fireEvent.pointerUp(history, {
            button: 0,
            pointerType: 'mouse',
            isPrimary: true,
        });
        await fireEvent.keyDown(history, { key: 'Enter' });

        expect(onIndexChange).not.toHaveBeenCalled();
    });

    it.each(['altKey', 'ctrlKey', 'metaKey', 'shiftKey'] as const)(
        'does not advance from a primary pointer with %s',
        async modifier => {
            setReducedMotion(false);
            const { onIndexChange } = renderReader({
                isInitialMount: false,
            });
            const root = screen.getByTestId('visual-novel-reader');

            await fireEvent.pointerUp(root, {
                button: 0,
                pointerType: 'mouse',
                isPrimary: true,
                [modifier]: true,
            });

            expect(onIndexChange).not.toHaveBeenCalled();
        }
    );

    it('uses the dynamic viewport height without forcing a taller landscape minimum', () => {
        setReducedMotion(false);
        renderReader({ isInitialMount: false });

        // jsdom's CSSOM drops the unsupported dvh unit when Svelte applies
        // the merged inline style, so the dvh height itself is asserted in
        // the browser E2E suite; here we pin the min-height reset and the
        // toast/status anchor reservation (0 with no stack).
        const style = screen
            .getByTestId('visual-novel-reader')
            .getAttribute('style');
        expect(style).toContain('min-height: 0');
        expect(style).toContain('--vn-anchor-reserve: 0px');
    });

    it('keeps dialogue usable and reports unavailable visuals to the shell', async () => {
        setReducedMotion(false);
        const onVisualStatusChange = vi.fn();
        const failed = makeController({
            release: 'unavailable',
            activeBackground: omittedLayer,
            stagingBackground: {
                ...omittedLayer,
                state: 'failed',
                identity: 'background:room',
            },
            portraits: {
                left: omittedLayer,
                right: {
                    ...omittedLayer,
                    state: 'failed',
                    identity: 'portrait:narrator-neutral',
                },
            },
            activePortraitSlot: 'right',
            releaseIdentity: null,
            status: 'unavailable',
        });
        renderReader({
            controller: failed.controller,
            isInitialMount: false,
            onVisualStatusChange,
        });

        expect(onVisualStatusChange).toHaveBeenLastCalledWith('unavailable');
        expect(screen.queryByRole('status')).not.toBeInTheDocument();
        expect(screen.getByText('First visual line.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
    });

    it('commits staging when the browser skips the transition', async () => {
        setReducedMotion(false);
        const runtime = makeController({
            ...readySnapshot,
            stagingBackground: omittedLayer,
        });
        renderReader({ controller: runtime.controller, isInitialMount: false });
        const stage = document.querySelector('[data-bg-layer="staging"]')!;
        const animations = vi.fn(() => []);
        Object.defineProperty(stage, 'getAnimations', { value: animations });
        runtime.emit(readySnapshot);
        await Promise.resolve();
        expect(animations).toHaveBeenCalled();
        expect(
            runtime.controller.commitBackgroundTransition
        ).toHaveBeenCalledOnce();
    });

    it('commits staging immediately without a crossfade for reduced motion', async () => {
        setReducedMotion(true);
        const { runtime } = renderReader({ isInitialMount: false });
        await Promise.resolve();
        const staging = document.querySelector(
            '[data-bg-layer="staging"]'
        ) as HTMLImageElement;

        expect(staging).not.toHaveClass('background-staging--transition');
        expect(
            runtime.controller.commitBackgroundTransition
        ).toHaveBeenCalledOnce();
    });

    it('commits normal-motion staging only after the transition ends', async () => {
        setReducedMotion(false);
        const { runtime } = renderReader({ isInitialMount: false });
        const staging = document.querySelector(
            '[data-bg-layer="staging"]'
        ) as HTMLImageElement;

        expect(staging).toHaveClass('background-staging--transition');
        expect(
            runtime.controller.commitBackgroundTransition
        ).not.toHaveBeenCalled();

        await fireEvent.transitionEnd(staging);
        expect(
            runtime.controller.commitBackgroundTransition
        ).toHaveBeenCalledOnce();
    });

    it('crossfades the staging layer from loading to ready', async () => {
        setReducedMotion(false);
        const loadingSnapshot: VisualSnapshot = {
            ...readySnapshot,
            stagingBackground: {
                state: 'loading',
                identity: 'background:hall',
                objectUrl: null,
                width: null,
                height: null,
            },
        };
        const runtime = makeController(loadingSnapshot);
        renderReader({
            controller: runtime.controller,
            isInitialMount: false,
        });
        const staging = document.querySelector(
            '[data-bg-layer="staging"]'
        ) as HTMLImageElement;

        expect(getComputedStyle(staging).opacity).toBe('0');

        runtime.emit(readySnapshot);
        await Promise.resolve();
        expect(getComputedStyle(staging).opacity).toBe('1');
    });

    it('snaps external index changes to fully revealed text', async () => {
        setReducedMotion(false);
        const rendered = renderReader({ dialogueIndex: 0 });
        await vi.runAllTimersAsync();

        await rendered.rerender({ dialogueIndex: 1 });

        expect(screen.getByText('Second visual line.')).toBeInTheDocument();
        expect(
            screen.queryByTestId('visual-typewriter-cursor')
        ).not.toBeInTheDocument();
    });

    it('does not show a typewriter cursor when startTyping is called with an out-of-bounds index', async () => {
        setReducedMotion(false);
        // Render with an empty dialogue so Signal 1 does not call startTyping.
        const { rerender } = renderReader({
            dialogue: [],
            dialogueIndex: 0,
        });
        expect(
            screen.queryByTestId('visual-typewriter-cursor')
        ).not.toBeInTheDocument();

        // Rerender with a non-empty dialogue at an out-of-bounds index so
        // Signal 1 calls startTyping with an undefined entry (lines 170-174).
        rerender({ dialogue: [dialogue[0]], dialogueIndex: 5 });
        await Promise.resolve();
        expect(
            screen.queryByTestId('visual-typewriter-cursor')
        ).not.toBeInTheDocument();
    });

    it('starts typing the next line when the parent lifts a self-initiated advance', async () => {
        setReducedMotion(false);
        const { onIndexChange, rerender } = renderReader({
            dialogueIndex: 0,
        });
        await vi.runAllTimersAsync(); // finish typing line 0

        // Click advance → sets selfAdvanceTarget = 1, emits onIndexChange(1).
        await fireEvent.pointerDown(screen.getByTestId('visual-novel-reader'), {
            button: 0,
            pointerType: 'touch',
            isPrimary: true,
        });
        await fireEvent.pointerUp(screen.getByTestId('visual-novel-reader'), {
            button: 0,
            pointerType: 'touch',
            isPrimary: true,
        });
        expect(onIndexChange).toHaveBeenCalledWith(1);

        // Parent lifts the index → Signal 2 fires with selfAdvanced = true
        // → startTyping(1) (line 225).
        rerender({ dialogueIndex: 1 });
        expect(
            screen.getByTestId('visual-typewriter-cursor')
        ).toBeInTheDocument();
    });

    it('calls onNext when advancing past the last line with canGoNext and no choice', async () => {
        setReducedMotion(false);
        const onNext = vi.fn();
        renderReader({
            dialogue: [dialogue[0]],
            dialogueIndex: 0,
            canGoNext: true,
            choice: null,
            onNext,
        });
        await vi.runAllTimersAsync(); // finish typing

        await fireEvent.click(screen.getByText('Next Scene'));
        expect(onNext).toHaveBeenCalled();
    });

    it('calls onNext when advancing past the last line when complete and no choice', async () => {
        setReducedMotion(false);
        const onNext = vi.fn();
        renderReader({
            dialogue: [dialogue[0]],
            dialogueIndex: 0,
            canGoNext: false,
            choice: null,
            onNext,
        });
        await vi.runAllTimersAsync();

        await fireEvent.click(screen.getByText('Complete'));
        expect(onNext).toHaveBeenCalled();
    });

    it('calls onOpenChoice (not onNext) on a container tap at the final choice line', async () => {
        setReducedMotion(false);
        const onNext = vi.fn();
        const onOpenChoice = vi.fn();
        renderReader({
            dialogue: [dialogue[0]],
            dialogueIndex: 0,
            canGoNext: false,
            choice,
            onNext,
            onOpenChoice,
        });
        await vi.runAllTimersAsync();
        const container = screen.getByTestId('visual-novel-reader');
        await fireEvent.pointerDown(container, {
            button: 0,
            pointerType: 'touch',
            isPrimary: true,
        });
        await fireEvent.pointerUp(container, {
            button: 0,
            pointerType: 'touch',
            isPrimary: true,
        });
        expect(onOpenChoice).toHaveBeenCalledTimes(1);
        expect(onNext).not.toHaveBeenCalled();
    });

    it('does not advance when a non-Enter/Space key is pressed', async () => {
        setReducedMotion(false);
        const { onIndexChange } = renderReader({
            dialogueIndex: 0,
            isInitialMount: false,
        });
        await vi.runAllTimersAsync();

        await fireEvent.keyDown(window, { key: 'Escape' });
        expect(onIndexChange).not.toHaveBeenCalled();
    });

    it('advances the dialogue when Enter is pressed on a non-interactive target', async () => {
        setReducedMotion(false);
        const { onIndexChange } = renderReader({
            dialogueIndex: 0,
            isInitialMount: false,
        });
        await vi.runAllTimersAsync(); // finish typing line 0

        // Fire Enter on the main reader element (not a data-reader-interactive target)
        // to exercise handleKeydown's preventDefault + advance() path (lines 260-262).
        const root = screen.getByTestId('visual-novel-reader');
        await fireEvent.keyDown(root, { key: 'Enter' });
        expect(onIndexChange).toHaveBeenCalledWith(1);
    });

    it('toggles the act panel open and closed via the toggle button', async () => {
        setReducedMotion(false);
        const onOverlayChange = vi.fn();
        renderReader({ isInitialMount: false, onOverlayChange });

        const toggle = screen.getByRole('button', {
            name: 'Open acts panel',
        });
        await fireEvent.click(toggle);
        expect(
            screen.getByRole('button', { name: 'Close acts panel' })
        ).toBeInTheDocument();
        expect(onOverlayChange).toHaveBeenLastCalledWith(true);

        await fireEvent.click(
            screen.getByRole('button', { name: 'Close acts panel' })
        );
        expect(
            screen.getByRole('button', { name: 'Open acts panel' })
        ).toBeInTheDocument();
        expect(onOverlayChange).toHaveBeenLastCalledWith(false);
    });

    it('calls onNavigate when the act panel selects a different scene', async () => {
        setReducedMotion(false);
        const onNavigate = vi.fn();
        renderReader({ isInitialMount: false, onNavigate });

        await fireEvent.click(
            screen.getByRole('button', { name: 'Open acts panel' })
        );
        await waitFor(() =>
            expect(screen.getByText('Act 2')).toBeInTheDocument()
        );
        await fireEvent.click(screen.getByText('Act 2'));
        expect(onNavigate).toHaveBeenCalledWith('b1a_act2');
    });

    it('forwards the visible-scene allowlist to the acts panel', async () => {
        setReducedMotion(false);
        const { container } = renderReader({
            isInitialMount: false,
            visibleSceneIds: new Set(['b1a_act1']),
        });

        const acts = Array.from(
            container.querySelectorAll('.act-panel button')
        ).filter(b => !b.getAttribute('aria-label'));
        expect(acts.map(b => b.textContent)).toEqual(['Act 1']);
    });

    it('keeps the acts panel unrestricted when no allowlist is provided', async () => {
        setReducedMotion(false);
        const { container } = renderReader({ isInitialMount: false });

        const acts = Array.from(
            container.querySelectorAll('.act-panel button')
        ).filter(b => !b.getAttribute('aria-label'));
        expect(acts.map(b => b.textContent)).toEqual(['Act 1', 'Act 2']);
    });

    it('renders no choice UI for a choice-only scene with empty dialogue', async () => {
        setReducedMotion(false);
        renderReader({
            dialogue: [],
            dialogueIndex: 0,
            choice,
        });
        await vi.runAllTimersAsync();

        expect(screen.queryByText('Choose a route')).not.toBeInTheDocument();
        expect(
            screen.queryByRole('button', { name: 'Take the left path' })
        ).not.toBeInTheDocument();
        expect(
            screen.queryByRole('button', { name: 'Choose' })
        ).not.toBeInTheDocument();
    });

    it('does not advance when a pointer moves beyond the tap threshold between down and up', async () => {
        setReducedMotion(false);
        const { onIndexChange } = renderReader({
            dialogueIndex: 0,
            isInitialMount: false,
        });
        await vi.runAllTimersAsync();
        const root = screen.getByTestId('visual-novel-reader');

        await fireEvent.pointerDown(root, {
            button: 0,
            pointerType: 'touch',
            isPrimary: true,
            clientX: 100,
            clientY: 200,
        });
        await fireEvent.pointerUp(root, {
            button: 0,
            pointerType: 'touch',
            isPrimary: true,
            clientX: 100,
            clientY: 250,
        });

        expect(onIndexChange).not.toHaveBeenCalled();
    });

    it('does not advance after a pointercancel resets the pointer tracking', async () => {
        setReducedMotion(false);
        const { onIndexChange } = renderReader({
            dialogueIndex: 0,
            isInitialMount: false,
        });
        await vi.runAllTimersAsync();
        const root = screen.getByTestId('visual-novel-reader');

        await fireEvent.pointerDown(root, {
            button: 0,
            pointerType: 'touch',
            isPrimary: true,
            clientX: 50,
            clientY: 50,
        });
        await fireEvent.pointerCancel(root, {
            pointerType: 'touch',
            isPrimary: true,
        });
        await fireEvent.pointerUp(root, {
            button: 0,
            pointerType: 'touch',
            isPrimary: true,
            clientX: 50,
            clientY: 50,
        });

        expect(onIndexChange).not.toHaveBeenCalled();
    });

    it('does not advance when a gesture begins on an interactive control and releases on the reader', async () => {
        setReducedMotion(false);
        const { onIndexChange } = renderReader({
            dialogueIndex: 0,
            isInitialMount: false,
        });
        await vi.runAllTimersAsync();
        const root = screen.getByTestId('visual-novel-reader');
        const history = screen.getByRole('button', { name: 'Open history' });

        await fireEvent.pointerDown(history, {
            button: 0,
            pointerType: 'touch',
            isPrimary: true,
            clientX: 10,
            clientY: 10,
        });
        await fireEvent.pointerUp(root, {
            button: 0,
            pointerType: 'touch',
            isPrimary: true,
            clientX: 200,
            clientY: 200,
        });

        expect(onIndexChange).not.toHaveBeenCalled();
    });

    it('does not advance when movement exceeds the threshold and returns to the origin before release', async () => {
        setReducedMotion(false);
        const { onIndexChange } = renderReader({
            dialogueIndex: 0,
            isInitialMount: false,
        });
        await vi.runAllTimersAsync();
        const root = screen.getByTestId('visual-novel-reader');

        await fireEvent.pointerDown(root, {
            button: 0,
            pointerType: 'touch',
            isPrimary: true,
            pointerId: 1,
            clientX: 100,
            clientY: 100,
        });
        await fireEvent.pointerMove(root, {
            pointerType: 'touch',
            isPrimary: true,
            pointerId: 1,
            clientX: 100,
            clientY: 150,
        });
        await fireEvent.pointerUp(root, {
            button: 0,
            pointerType: 'touch',
            isPrimary: true,
            pointerId: 1,
            clientX: 100,
            clientY: 100,
        });

        expect(onIndexChange).not.toHaveBeenCalled();
    });
});

describe('VisualNovelReader second language', () => {
    const secondDialogue: DialogueEntry[] = [
        { characterId: 'narrator', dialogue: '一行目。' },
        { characterId: 'narrator', dialogue: '二行目。' },
        { dialogue: '三行目。' },
    ];

    afterEach(() => {
        vi.clearAllMocks();
    });

    it('shows the current line in the second language and makes room for it', async () => {
        setReducedMotion(true);
        const { container } = renderReader({
            dialogueIndex: 1,
            secondDialogue,
            textLang: 'en',
            secondLang: 'ja',
        });
        await vi.runAllTimersAsync();

        const line = screen.getByTestId('second-line');
        expect(line).toHaveTextContent('二行目。');
        expect(line).toHaveAttribute('lang', 'ja');
        expect(container.querySelector('.dialogue-text')).toHaveAttribute(
            'lang',
            'en'
        );
        expect(container.querySelector('.visual-novel-reader')).toHaveClass(
            'has-second-line'
        );
    });

    it('keeps the default layout when the setting is off', async () => {
        setReducedMotion(true);
        const { container } = renderReader({ dialogueIndex: 1 });
        await vi.runAllTimersAsync();

        expect(screen.queryByTestId('second-line')).not.toBeInTheDocument();
        expect(container.querySelector('.visual-novel-reader')).not.toHaveClass(
            'has-second-line'
        );
    });

    it('shows second-language lines in the History panel', async () => {
        setReducedMotion(true);
        renderReader({
            dialogueIndex: 1,
            secondDialogue,
            secondLang: 'ja',
            isInitialMount: false,
        });
        await vi.runAllTimersAsync();
        await fireEvent.click(
            screen.getByRole('button', { name: 'Open history' })
        );

        const history = screen.getByRole('dialog');
        expect(within(history).getByText('一行目。')).toHaveAttribute(
            'lang',
            'ja'
        );
        expect(within(history).getByText('二行目。')).toBeInTheDocument();
        expect(within(history).queryByText('三行目。')).not.toBeInTheDocument();
    });
});

describe('VisualNovelReader voice replay', () => {
    it('replays a voiced line from the History panel', async () => {
        setReducedMotion(true);
        const voice = {
            has: vi.fn((sceneId: string, index: number) => index === 0),
            play: vi.fn(),
        };
        renderReader({
            dialogueIndex: 1,
            isInitialMount: false,
            historyVoice: voice,
            historyLines: [
                {
                    characterName: 'Narrator',
                    text: 'First line.',
                    sceneId: 'b1a_act1',
                    index: 0,
                },
                {
                    characterName: 'Narrator',
                    text: 'Second line.',
                    sceneId: 'b1a_act1',
                    index: 1,
                },
            ],
        });
        await vi.runAllTimersAsync();
        await fireEvent.click(
            screen.getByRole('button', { name: 'Open history' })
        );

        const history = screen.getByRole('dialog');
        const replay = within(history).getByRole('button', {
            name: 'Play voice',
        });
        await fireEvent.click(replay);

        expect(voice.play).toHaveBeenCalledOnce();
        expect(voice.play).toHaveBeenCalledWith('b1a_act1', 0);
    });
});

describe('VisualNovelReader furigana', () => {
    it('shows readings over the line and in the History panel', async () => {
        setReducedMotion(true);
        const { container } = renderReader({
            dialogue: [
                {
                    characterId: 'narrator',
                    dialogue: '今日は雨。',
                    ruby: [{ start: 0, end: 2, reading: 'きょう' }],
                },
            ],
            dialogueIndex: 0,
            isInitialMount: false,
        });
        await vi.runAllTimersAsync();

        expect(container.querySelector('.dialogue-text rt')).toHaveTextContent(
            'きょう'
        );
        await fireEvent.click(
            screen.getByRole('button', { name: 'Open history' })
        );
        expect(
            screen.getByRole('dialog').querySelector('rt')
        ).toHaveTextContent('きょう');
    });
});

describe('VisualNovelReader stage directions', () => {
    const directed: DialogueEntry[] = [
        { characterId: 'narrator', dialogue: '(內心)又是一個喧鬧的夜晚。' },
        { characterId: 'narrator', dialogue: '（沉默）' },
        { characterId: 'narrator', dialogue: '那位先生（指著李杰）過來。' },
    ];

    afterEach(() => {
        vi.clearAllMocks();
    });

    it('hides the leading direction on the line and in the History panel', async () => {
        setReducedMotion(true);
        const { container } = renderReader({
            dialogue: directed,
            dialogueIndex: 0,
            isInitialMount: false,
        });
        await vi.runAllTimersAsync();

        expect(container.querySelector('.dialogue-text')).toHaveTextContent(
            /^又是一個喧鬧的夜晚。$/
        );
        await fireEvent.click(
            screen.getByRole('button', { name: 'Open history' })
        );
        const history = screen.getByRole('dialog');
        expect(within(history).getByText('又是一個喧鬧的夜晚。')).toBeVisible();
        expect(history).not.toHaveTextContent('內心');
    });

    it('keeps a line that is only a direction and brackets inside a line', async () => {
        setReducedMotion(true);
        const { container, rerender } = renderReader({
            dialogue: directed,
            dialogueIndex: 1,
            isInitialMount: false,
        });
        await vi.runAllTimersAsync();
        expect(container.querySelector('.dialogue-text')).toHaveTextContent(
            '（沉默）'
        );

        await rerender({ dialogueIndex: 2 });
        expect(container.querySelector('.dialogue-text')).toHaveTextContent(
            '那位先生（指著李杰）過來。'
        );
    });

    it('keeps message and language labels on the line and in History', async () => {
        setReducedMotion(true);
        const { container, rerender } = renderReader({
            dialogue: [
                {
                    characterId: 'narrator',
                    dialogue: '（訊息）好！媽在家等你！',
                },
                {
                    characterId: 'narrator',
                    dialogue: '（點頭，精靈語）我們需要食物和水。',
                },
            ],
            dialogueIndex: 0,
            isInitialMount: false,
        });
        await vi.runAllTimersAsync();
        expect(container.querySelector('.dialogue-text')).toHaveTextContent(
            '（訊息）好！媽在家等你！'
        );

        await rerender({ dialogueIndex: 1 });
        expect(container.querySelector('.dialogue-text')).toHaveTextContent(
            '（點頭，精靈語）我們需要食物和水。'
        );
        await fireEvent.click(
            screen.getByRole('button', { name: 'Open history' })
        );
        expect(screen.getByRole('dialog')).toHaveTextContent(
            '（訊息）好！媽在家等你！'
        );
    });

    it('hides the direction on the second-language line', async () => {
        setReducedMotion(true);
        renderReader({
            dialogue: [{ characterId: 'narrator', dialogue: 'Hello.' }],
            secondDialogue: [
                { characterId: 'narrator', dialogue: '（心の声）こんにちは。' },
            ],
            dialogueIndex: 0,
            isInitialMount: false,
            secondLang: 'ja',
        });
        await vi.runAllTimersAsync();

        expect(screen.getByTestId('second-line')).toHaveTextContent(
            /^こんにちは。$/
        );
    });

    it('never types the direction out', async () => {
        setReducedMotion(false);
        const { container } = renderReader({
            dialogue: directed,
            dialogueIndex: 0,
        });
        await vi.advanceTimersByTimeAsync(90);

        const typed = container.querySelector('.dialogue-text');
        expect(typed).toHaveTextContent(/^又/);
        expect(typed).not.toHaveTextContent('(');
        await vi.runAllTimersAsync();
        expect(typed).toHaveTextContent(/^又是一個喧鬧的夜晚。$/);
    });
});

describe('VisualNovelReader dialogue box toggle', () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    async function tapReader(target: Element): Promise<void> {
        const point = {
            button: 0,
            pointerType: 'touch',
            isPrimary: true,
            pointerId: 1,
            clientX: 100,
            clientY: 200,
        };
        await fireEvent.pointerDown(target, point);
        await fireEvent.pointerUp(target, point);
    }

    it('hides the dialogue box and acts rail behind a show button', async () => {
        setReducedMotion(false);
        renderReader({ isInitialMount: false });
        await vi.runAllTimersAsync();
        const content = screen.getByTestId('visual-reader-content');

        expect(content).not.toHaveAttribute('hidden');
        expect(
            screen.queryByRole('button', { name: 'Show dialogue box' })
        ).not.toBeInTheDocument();

        await fireEvent.click(
            screen.getByRole('button', { name: 'Hide dialogue box' })
        );

        expect(content).toHaveAttribute('hidden');
        expect(
            screen.queryByRole('button', { name: 'Hide dialogue box' })
        ).not.toBeInTheDocument();
        // The art stays mounted behind the hidden box.
        expect(screen.getByTestId('visual-portrait-right')).toBeInTheDocument();

        await fireEvent.click(
            screen.getByRole('button', { name: 'Show dialogue box' })
        );

        expect(content).not.toHaveAttribute('hidden');
        expect(
            screen.queryByRole('button', { name: 'Show dialogue box' })
        ).not.toBeInTheDocument();
        expect(screen.getByText('First visual line.')).toBeInTheDocument();
    });

    it('moves focus between the hide and show buttons', async () => {
        setReducedMotion(false);
        renderReader({ isInitialMount: false });
        await vi.runAllTimersAsync();

        const hide = screen.getByRole('button', { name: 'Hide dialogue box' });
        hide.focus();
        await fireEvent.click(hide);
        await waitFor(() =>
            expect(
                screen.getByRole('button', { name: 'Show dialogue box' })
            ).toHaveFocus()
        );

        await fireEvent.click(
            screen.getByRole('button', { name: 'Show dialogue box' })
        );
        await waitFor(() =>
            expect(
                screen.getByRole('button', { name: 'Hide dialogue box' })
            ).toHaveFocus()
        );
    });

    it('hands focus to Show when H hides while the dialogue body has focus', async () => {
        setReducedMotion(false);
        renderReader({ isInitialMount: false });
        await vi.runAllTimersAsync();

        screen.getByTestId('visual-dialogue-body').focus();
        await fireEvent.keyDown(screen.getByTestId('visual-dialogue-body'), {
            key: 'h',
        });

        await waitFor(() =>
            expect(
                screen.getByRole('button', { name: 'Show dialogue box' })
            ).toHaveFocus()
        );
    });

    it('leaves focus alone when H hides with nothing in the box focused', async () => {
        setReducedMotion(false);
        renderReader({ isInitialMount: false });
        await vi.runAllTimersAsync();

        await fireEvent.keyDown(screen.getByTestId('visual-novel-reader'), {
            key: 'h',
        });
        await vi.runAllTimersAsync();

        expect(
            screen.getByRole('button', { name: 'Show dialogue box' })
        ).not.toHaveFocus();
    });

    it('closes the Acts panel when hiding so the box can still be restored', async () => {
        setReducedMotion(false);
        const onOverlayChange = vi.fn();
        const { onIndexChange } = renderReader({
            isInitialMount: false,
            onOverlayChange,
        });
        await vi.runAllTimersAsync();

        await fireEvent.click(
            screen.getByRole('button', { name: 'Open acts panel' })
        );
        expect(onOverlayChange).toHaveBeenLastCalledWith(true);

        await fireEvent.click(
            screen.getByRole('button', { name: 'Hide dialogue box' })
        );
        expect(screen.getByTestId('visual-reader-content')).toHaveAttribute(
            'hidden'
        );
        expect(onOverlayChange).toHaveBeenLastCalledWith(false);

        await tapReader(screen.getByTestId('visual-novel-reader'));
        expect(screen.getByTestId('visual-reader-content')).not.toHaveAttribute(
            'hidden'
        );
        expect(
            screen.getByRole('button', { name: 'Open acts panel' })
        ).toBeInTheDocument();
        expect(onIndexChange).not.toHaveBeenCalled();
    });

    it('restores the box on a tap instead of advancing the line', async () => {
        setReducedMotion(false);
        const { onIndexChange } = renderReader({ isInitialMount: false });
        await vi.runAllTimersAsync();
        await fireEvent.click(
            screen.getByRole('button', { name: 'Hide dialogue box' })
        );

        await tapReader(screen.getByTestId('visual-novel-reader'));

        expect(screen.getByTestId('visual-reader-content')).not.toHaveAttribute(
            'hidden'
        );
        expect(onIndexChange).not.toHaveBeenCalled();

        await tapReader(screen.getByTestId('visual-dialogue-body'));
        expect(onIndexChange).toHaveBeenCalledWith(1);
    });

    it('restores the box on Enter instead of advancing the line', async () => {
        setReducedMotion(false);
        const { onIndexChange } = renderReader({ isInitialMount: false });
        await vi.runAllTimersAsync();
        await fireEvent.click(
            screen.getByRole('button', { name: 'Hide dialogue box' })
        );

        await fireEvent.keyDown(screen.getByTestId('visual-novel-reader'), {
            key: 'Enter',
        });

        expect(screen.getByTestId('visual-reader-content')).not.toHaveAttribute(
            'hidden'
        );
        expect(onIndexChange).not.toHaveBeenCalled();
    });

    it('toggles with the H key', async () => {
        setReducedMotion(false);
        const { onIndexChange } = renderReader({ isInitialMount: false });
        await vi.runAllTimersAsync();
        const content = screen.getByTestId('visual-reader-content');
        const root = screen.getByTestId('visual-novel-reader');

        await fireEvent.keyDown(root, { key: 'h' });
        expect(content).toHaveAttribute('hidden');

        await fireEvent.keyDown(root, { key: 'H' });
        expect(content).not.toHaveAttribute('hidden');
        expect(onIndexChange).not.toHaveBeenCalled();
    });

    it('ignores H with a modifier, in a text field, or while History is open', async () => {
        setReducedMotion(false);
        renderReader({ isInitialMount: false });
        await vi.runAllTimersAsync();
        const content = screen.getByTestId('visual-reader-content');
        const root = screen.getByTestId('visual-novel-reader');

        await fireEvent.keyDown(root, { key: 'h', ctrlKey: true });
        expect(content).not.toHaveAttribute('hidden');

        const field = document.createElement('input');
        document.body.appendChild(field);
        await fireEvent.keyDown(field, { key: 'h' });
        expect(content).not.toHaveAttribute('hidden');
        field.remove();

        await fireEvent.click(
            screen.getByRole('button', { name: 'Open history' })
        );
        await fireEvent.keyDown(screen.getByRole('dialog'), { key: 'h' });
        expect(content).not.toHaveAttribute('hidden');
    });

    it('does nothing while the shell disables interaction', async () => {
        setReducedMotion(false);
        renderReader({ isInitialMount: false, interactionDisabled: true });
        await vi.runAllTimersAsync();

        await fireEvent.keyDown(screen.getByTestId('visual-novel-reader'), {
            key: 'h',
        });

        expect(screen.getByTestId('visual-reader-content')).not.toHaveAttribute(
            'hidden'
        );
    });

    it('shows the box again when the scene changes', async () => {
        setReducedMotion(false);
        const { rerender } = renderReader({ isInitialMount: false });
        await vi.runAllTimersAsync();
        await fireEvent.click(
            screen.getByRole('button', { name: 'Hide dialogue box' })
        );
        expect(screen.getByTestId('visual-reader-content')).toHaveAttribute(
            'hidden'
        );

        await rerender({
            currentSceneId: 'b1a_act2',
            dialogue: [{ dialogue: 'Next scene line.' }],
            dialogueIndex: 0,
        });

        expect(screen.getByTestId('visual-reader-content')).not.toHaveAttribute(
            'hidden'
        );
    });

    describe('readability scrolling', () => {
        // Geometry/size doubles are installed per test and ALWAYS restored:
        // the afterEach below runs on failure too, so no prototype spy or
        // browser double can leak into the remaining suites.
        let rects: ReturnType<typeof makeRectStubs> | null = null;
        let styles: ReturnType<typeof makeComputedStyleStubs> | null = null;
        let resizeObserver: ReturnType<
            typeof installCapturingResizeObserver
        > | null = null;

        function pinRect(
            matches: (element: Element) => boolean,
            rect: {
                top?: number;
                bottom?: number;
                height?: number;
                left?: number;
                right?: number;
                width?: number;
            }
        ): void {
            rects ??= makeRectStubs();
            rects.pin(matches, rect);
        }

        function pinStyle(
            matches: (element: Element) => boolean,
            style: Record<string, string>
        ): void {
            styles ??= makeComputedStyleStubs();
            styles.pin(matches, style);
        }

        afterEach(() => {
            rects?.restore();
            styles?.restore();
            resizeObserver?.restore();
            restoreMatchMedia();
            rects = null;
            styles = null;
            resizeObserver = null;
        });

        /** Speaker 28px tall (20px + 8px margin) and a 24px line height:
         *  the whole line fits a 52px scrollport, so a 40px one is cramped
         *  and a 200px one is roomy. */
        function pinLineMetrics(): void {
            pinRect(isSpeaker, { top: 0, bottom: 28, height: 28 });
            pinRect(isDialogueText, {
                get top() {
                    const body = document.querySelector<HTMLElement>(
                        '[data-testid="visual-dialogue-body"]'
                    );
                    return 28 - (body?.scrollTop ?? 0);
                },
                get bottom() {
                    const body = document.querySelector<HTMLElement>(
                        '[data-testid="visual-dialogue-body"]'
                    );
                    return 52 - (body?.scrollTop ?? 0);
                },
                height: 24,
            });
            pinStyle(isDialogueText, { lineHeight: '24px' });
            pinStyle(isSpeaker, { marginBottom: '8px' });
        }

        /** Pin the typing cursor to a fixed DOCUMENT-space bottom: its
         *  viewport rect moves with the body's scroll offset like real
         *  layout, so a follow scroll re-measures a cursor that actually
         *  came into view instead of a frozen mock. */
        function pinCursorDocumentBottom(documentBottom: number): void {
            pinRect(isTypewriterCursor, {
                get bottom() {
                    const body = document.querySelector<HTMLElement>(
                        '[data-testid="visual-dialogue-body"]'
                    );
                    return documentBottom - (body?.scrollTop ?? 0);
                },
                height: 4,
            });
        }

        function dialogueBody(): HTMLElement {
            return screen.getByTestId('visual-dialogue-body');
        }

        it('keeps the last typed line visible until the visual passage changes', async () => {
            setReducedMotion(false);
            pinRect(isDialogueBody, { top: 0, bottom: 120, height: 120 });
            pinCursorDocumentBottom(200);
            pinLineMetrics();
            const reader = renderReader({ storyId: 'train_adventure' });
            const body = dialogueBody();
            stubScrollport(body, 120, 400);
            await vi.advanceTimersByTimeAsync(30);
            expect(body.scrollTop).toBe(80);
            await vi.advanceTimersByTimeAsync(1000);
            expect(screen.queryByTestId('visual-typewriter-cursor')).toBeNull();
            expect(body.scrollTop).toBe(80);
            await reader.rerender({ dialogueIndex: 1 });
            expect(body.scrollTop).toBe(0);
        });

        it('follows the typing cursor through the cramped scrollport', async () => {
            setReducedMotion(false);
            pinRect(isDialogueBody, { top: 0, bottom: 40, height: 40 });
            pinCursorDocumentBottom(200);
            pinLineMetrics();
            const { unmount } = renderReader();
            try {
                const body = dialogueBody();
                stubScrollport(body, 40, 400);
                body.scrollTop = 0;
                await vi.advanceTimersByTimeAsync(30);
                // cursorBottom 200 − clientHeight 40, below the scrollable
                // ceiling 360: the raw follow value.
                expect(body.scrollTop).toBe(160);
                // The next tick re-measures from the new scroll offset: the
                // cursor now rides the scrollport's bottom edge, so the
                // follow holds instead of ratcheting on.
                await vi.advanceTimersByTimeAsync(30);
                expect(body.scrollTop).toBe(160);
                // The follow really brought the cursor into view — its
                // bottom sits at the scrollport's bottom edge — not just
                // moved the offset while the mock stayed put.
                const cursor = screen.getByTestId('visual-typewriter-cursor');
                expect(cursor).toBeInTheDocument();
                expect(
                    cursor.getBoundingClientRect().bottom
                ).toBeLessThanOrEqual(body.getBoundingClientRect().bottom);
            } finally {
                unmount();
            }
        });

        it('clamps the cursor follow at the scrollable floor', async () => {
            setReducedMotion(false);
            pinRect(isDialogueBody, { top: 0, bottom: 40, height: 40 });
            pinCursorDocumentBottom(500);
            pinLineMetrics();
            const { unmount } = renderReader();
            try {
                const body = dialogueBody();
                stubScrollport(body, 40, 400);
                body.scrollTop = 300;
                await vi.advanceTimersByTimeAsync(30);
                // cursorBottom 500 − clientHeight 40 wants 460; the hidden
                // passage reserve caps the scroll at 400 − 40.
                expect(body.scrollTop).toBe(360);
            } finally {
                unmount();
            }
        });

        it('keeps a cursor above the fold pinned to the top', async () => {
            setReducedMotion(false);
            pinRect(isDialogueBody, { top: 0, bottom: 40, height: 40 });
            pinRect(isTypewriterCursor, { bottom: 10, height: 4 });
            pinLineMetrics();
            const { unmount } = renderReader();
            try {
                const body = dialogueBody();
                stubScrollport(body, 40, 400);
                body.scrollTop = 0;
                await vi.advanceTimersByTimeAsync(30);
                // cursorBottom 10 − clientHeight 40 is negative: never
                // scroll above the first line.
                expect(body.scrollTop).toBe(0);
            } finally {
                unmount();
            }
        });

        it('aligns the start of the primary passage once the line finishes typing', async () => {
            setReducedMotion(false);
            pinRect(isDialogueBody, { top: 0, bottom: 40, height: 40 });
            pinLineMetrics();
            const { unmount } = renderReader({
                dialogue: [{ characterId: 'narrator', dialogue: 'Hi' }],
            });
            try {
                const body = dialogueBody();
                stubScrollport(body, 40, 400);
                body.scrollTop = 0;
                await vi.runAllTimersAsync();
                expect(
                    screen.queryByTestId('visual-typewriter-cursor')
                ).not.toBeInTheDocument();
                // No cursor to follow: the primary passage starts at the top
                // of the cramped scrollport instead of jumping to the bottom
                // of any second-language overflow.
                expect(body.scrollTop).toBe(28);
            } finally {
                unmount();
            }
        });

        it('applies the first wheel delta from the latest visual cursor position', async () => {
            setReducedMotion(false);
            pinRect(isDialogueBody, { top: 0, bottom: 40, height: 40 });
            pinCursorDocumentBottom(200);
            pinLineMetrics();
            renderReader({ storyId: 'train_adventure' });
            const body = dialogueBody();
            stubScrollport(body, 40, 400);
            await vi.advanceTimersByTimeAsync(30);
            expect(body.scrollTop).toBe(160);

            const wheel = (ctrlKey = false) =>
                new WheelEvent('wheel', {
                    cancelable: true,
                    ctrlKey,
                    deltaY: -120,
                });
            // Ctrl+wheel zooms the browser without suspending cursor tracking.
            expect(body.dispatchEvent(wheel(true))).toBe(true);
            expect(body.scrollTop).toBe(160);
            expect(body.dispatchEvent(wheel())).toBe(false);
            expect(body.scrollTop).toBe(40);
            await vi.advanceTimersByTimeAsync(60);
            expect(body.scrollTop).toBe(40);

            // Subsequent wheel events use the browser's native scrolling.
            expect(body.dispatchEvent(wheel())).toBe(true);
        });

        it('suspends the typing follower on a manual wheel scroll', async () => {
            setReducedMotion(false);
            pinRect(isDialogueBody, { top: 0, bottom: 40, height: 40 });
            pinRect(isTypewriterCursor, { bottom: 200, height: 4 });
            pinLineMetrics();
            const { unmount } = renderReader();
            try {
                const body = dialogueBody();
                stubScrollport(body, 40, 400);
                body.scrollTop = 120;
                await fireEvent.wheel(body);
                await vi.advanceTimersByTimeAsync(30);
                await vi.advanceTimersByTimeAsync(30);
                // The reader positioned themselves; the follower must not
                // fight them while the line keeps typing.
                expect(body.scrollTop).toBe(120);
                await vi.runAllTimersAsync();
                // ...and not when the line completes either.
                expect(body.scrollTop).toBe(120);
            } finally {
                unmount();
            }
        });

        it('suspends the typing follower on a scrollbar drag', async () => {
            setReducedMotion(false);
            pinRect(isDialogueBody, {
                top: 0,
                bottom: 200,
                height: 200,
                left: 0,
                right: 216,
                width: 216,
            });
            pinLineMetrics();
            const { unmount } = renderReader();
            try {
                const body = dialogueBody();
                stubScrollport(body, 200, 400);
                Object.defineProperty(body, 'clientWidth', {
                    configurable: true,
                    value: 200,
                });
                Object.defineProperty(body, 'offsetWidth', {
                    configurable: true,
                    value: 216,
                });
                body.scrollTop = 120;
                await fireEvent.pointerDown(body, {
                    button: 0,
                    isPrimary: true,
                    pointerType: 'mouse',
                    clientX: 210,
                    clientY: 100,
                });
                await vi.advanceTimersByTimeAsync(30);
                // The drag is manual scrolling too: neither the next glyph
                // nor completion may snap the roomy long passage back up.
                expect(body.scrollTop).toBe(120);
                await vi.runAllTimersAsync();
                expect(body.scrollTop).toBe(120);
            } finally {
                unmount();
            }
        });

        it('suspends the typing follower in the overlay-scrollbar lane', async () => {
            setReducedMotion(false);
            pinRect(isDialogueBody, {
                top: 0,
                bottom: 200,
                height: 200,
                left: 0,
                right: 216,
                width: 216,
            });
            pinLineMetrics();
            const { unmount } = renderReader();
            try {
                const body = dialogueBody();
                stubScrollport(body, 200, 400);
                Object.defineProperty(body, 'clientWidth', {
                    configurable: true,
                    value: 216,
                });
                Object.defineProperty(body, 'offsetWidth', {
                    configurable: true,
                    value: 216,
                });
                body.scrollTop = 120;
                await fireEvent.pointerDown(body, {
                    button: 0,
                    isPrimary: true,
                    pointerType: 'mouse',
                    clientX: 211,
                    clientY: 100,
                });
                await vi.advanceTimersByTimeAsync(30);
                expect(body.scrollTop).toBe(120);
            } finally {
                unmount();
            }
        });

        it('resets a manual-scroll suspension when the reading position changes', async () => {
            setReducedMotion(false);
            pinRect(isDialogueBody, { top: 0, bottom: 40, height: 40 });
            pinLineMetrics();
            const rendered = renderReader({ isInitialMount: false });
            try {
                const body = dialogueBody();
                stubScrollport(body, 40, 400);
                body.scrollTop = 120;
                await fireEvent.wheel(body);
                await vi.advanceTimersByTimeAsync(30);
                expect(body.scrollTop).toBe(120);

                await rendered.rerender({ dialogueIndex: 1 });
                await vi.advanceTimersByTimeAsync(30);
                // Browser-history restoration does not start typing, but the
                // position change still reopens the passage at its beginning.
                expect(body.scrollTop).toBe(28);
            } finally {
                rendered.unmount();
            }
        });

        it('scrolls a roomy body back to the speaker label', async () => {
            setReducedMotion(false);
            pinRect(isDialogueBody, { top: 0, bottom: 200, height: 200 });
            pinLineMetrics();
            const { unmount } = renderReader();
            try {
                const body = dialogueBody();
                stubScrollport(body, 200, 400);
                body.scrollTop = 350;
                await vi.advanceTimersByTimeAsync(30);
                // The whole line fits the scrollport: room to read means
                // the label leads, no following or bottom snap.
                expect(body.scrollTop).toBe(0);
            } finally {
                unmount();
            }
        });

        it('pins the body to the top when the line height is not a number', async () => {
            setReducedMotion(false);
            pinRect(isDialogueBody, { top: 0, bottom: 40, height: 40 });
            pinStyle(isDialogueText, { lineHeight: 'normal' });
            const { unmount } = renderReader();
            try {
                const body = dialogueBody();
                stubScrollport(body, 40, 400);
                body.scrollTop = 300;
                await vi.advanceTimersByTimeAsync(30);
                // Without a numeric line height the fit decision is
                // undefined: default to the top-first reading position.
                expect(body.scrollTop).toBe(0);
            } finally {
                unmount();
            }
        });
    });

    describe('compact controls measurement', () => {
        let rects: ReturnType<typeof makeRectStubs> | null = null;
        let styles: ReturnType<typeof makeComputedStyleStubs> | null = null;
        let resizeObserver: ReturnType<
            typeof installCapturingResizeObserver
        > | null = null;
        let clientRectsSpies: ReturnType<typeof vi.spyOn>[] = [];

        function pinRect(
            matches: (element: Element) => boolean,
            rect: { top?: number; bottom?: number; height?: number }
        ): void {
            rects ??= makeRectStubs();
            rects.pin(matches, rect);
        }

        function pinStyle(
            matches: (element: Element) => boolean,
            style: Record<string, string>
        ): void {
            styles ??= makeComputedStyleStubs();
            styles.pin(matches, style);
        }

        afterEach(() => {
            rects?.restore();
            styles?.restore();
            resizeObserver?.restore();
            restoreMatchMedia();
            for (const spy of clientRectsSpies) spy.mockRestore();
            rects = null;
            styles = null;
            resizeObserver = null;
            clientRectsSpies = [];
        });

        /** happy-dom reports no client rects (no layout); the measurement
         *  only proceeds for a box that lays out. Pinned at the prototype
         *  level so the mount-time measure already sees a laid-out box. */
        function pinVisibleBoxes(): void {
            const spy = vi
                .spyOn(Element.prototype, 'getClientRects')
                .mockReturnValue([emptyRect()] as unknown as DOMRectList);
            clientRectsSpies.push(spy);
        }

        // Border 4px + the row's 3.5rem (56px at the pinned 16px root) = a
        // 60px reach line; the footer sits 50px below the box (compact) or
        // 150px (roomy).
        function pinCompactGeometry(footerTop: number): void {
            pinRect(isDialogueBox, { top: 100 });
            pinRect(isDialogueFooter, { top: footerTop });
            pinStyle(isDialogueBox, { borderTopWidth: '4px' });
            pinStyle(isDocumentRoot, { fontSize: '16px' });
        }

        it('keeps the full-screen background image when controls compact', () => {
            resizeObserver = installCapturingResizeObserver();
            pinCompactGeometry(150);
            pinVisibleBoxes();
            renderReader({ storyId: 'train_adventure', isInitialMount: false });
            expect(screen.getByTestId('visual-dialogue-box')).toHaveClass(
                'controls-compact'
            );
            const reader = screen.getByTestId('visual-novel-reader');
            expect(reader).not.toHaveClass('framed');
            expect(
                screen
                    .getByTestId('visual-novel-reader')
                    .querySelector('[data-bg-layer="active"]')
            ).toHaveAttribute('src', 'blob:active');
        });

        it('compacts the control row when it would reach the footer and un-compacts once cleared', async () => {
            setReducedMotion(false);
            resizeObserver = installCapturingResizeObserver();
            pinCompactGeometry(150);
            pinVisibleBoxes();
            const { unmount } = renderReader();
            try {
                const box = screen.getByTestId('visual-dialogue-box');
                expect(box).toHaveClass('controls-compact');

                // A real measurement pass fires when the box is resized:
                // widening the gap past the reach line drops the compact
                // styling instead of leaving the row parked on the footer.
                pinRect(isDialogueFooter, { top: 250 });
                const observer = resizeObserver.observing(box);
                expect(observer).toBeTruthy();
                expect(
                    resizeObserver.observing(
                        screen.getByTestId('visual-dialogue-footer')
                    )
                ).toBe(observer);
                observer!.callback();
                await tick();
                expect(box).not.toHaveClass('controls-compact');

                // And shrinking again re-compacts through the same pass.
                pinRect(isDialogueFooter, { top: 120 });
                observer!.callback();
                await tick();
                expect(box).toHaveClass('controls-compact');
            } finally {
                unmount();
            }
        });

        it('keeps the last compact decision while the box is hidden', async () => {
            setReducedMotion(false);
            resizeObserver = installCapturingResizeObserver();
            pinCompactGeometry(150);
            pinVisibleBoxes();
            const { unmount } = renderReader();
            try {
                const box = screen.getByTestId('visual-dialogue-box');
                expect(box).toHaveClass('controls-compact');

                // A hidden box measures to zero; the measurement returns
                // early instead of clobbering the decision with zeros.
                const spy = vi
                    .spyOn(box, 'getClientRects')
                    .mockReturnValue([] as unknown as DOMRectList);
                clientRectsSpies.push(spy);
                pinRect(isDialogueFooter, { top: 250 });
                resizeObserver.observing(box)!.callback();
                await tick();
                expect(box).toHaveClass('controls-compact');
            } finally {
                unmount();
            }
        });
    });
});
