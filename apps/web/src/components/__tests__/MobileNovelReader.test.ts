import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { tick } from 'svelte';
import {
    render,
    screen,
    fireEvent,
    waitFor,
    within,
} from '@testing-library/svelte';
import '@testing-library/jest-dom';
import type { DialogueEntry, ChoiceDefinition } from '@aquila/stories';

const readerFlow = {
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
};

const { mockGetTranslations } = vi.hoisted(() => ({
    mockGetTranslations: vi.fn((locale: string) => ({
        reader: {
            unknown: 'Unknown',
            choose: 'Choose',
            nextScene: 'Next Scene',
            complete: 'Complete',
            bookmark: 'Bookmark',
            actPanel: 'Acts',
            historyTitle: 'History',
            openMenu: 'Open menu',
            closeMenu: 'Close menu',
            openHistory: 'Open history',
            closeHistory: 'Close history',
            openActsPanel: 'Open acts panel',
            closeActsPanel: 'Close acts panel',
            tapToContinue: 'Tap to continue',
            lineProgress: 'Line {current} of {total}',
            previousLine: 'Previous line',
            actLabel: 'Act {n}',
            actFinal: 'Final',
            actEpilogue: 'Epilogue',
            chapterLabel: 'Chapter {n}',
            readerMode: 'Reader mode',
            textMode: 'Text',
            visualNovelMode: 'Visual Novel',
            openSettings: 'Open reader settings',
            settingsTitle: 'Reader settings',
            closeSettings: 'Close reader settings',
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
            storyMap: { open: 'Open story map' },
        },
        notes: { title: 'Notes', unread: 'Unread notes' },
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

import MobileNovelReader from '@/components/MobileNovelReader.svelte';

const mockDialogue: DialogueEntry[] = [
    { characterId: 'narrator', dialogue: 'First line.' },
    { characterId: 'narrator', dialogue: 'Second line.' },
    { characterId: 'narrator', dialogue: 'Third line.' },
];

const mockChoice: ChoiceDefinition = {
    prompt: 'Pick one?',
    options: [
        { id: 'o1', label: 'Option A', nextScene: 'sceneA' },
        { id: 'o2', label: 'Option B', nextScene: 'sceneB' },
    ],
};

// Controlled-component helper: tracks the index the parent would own and
// re-renders with the full prop bag when asked, simulating the store->props
// bridge (ReaderShell) lifting onIndexChange into a new dialogueIndex prop.
function renderReader(overrides: Record<string, unknown> = {}) {
    const onIndexChange = vi.fn();
    let current: Record<string, unknown> = {
        flow: readerFlow,
        dialogue: mockDialogue,
        choice: null,
        locale: 'en',
        dialogueIndex: 0,
        ...overrides,
        onIndexChange: overrides.onIndexChange ?? onIndexChange,
    };
    const result = render(MobileNovelReader, { props: current });
    const rerenderRaw = async (next: Record<string, unknown> = {}) => {
        current = { ...current, ...next };
        await result.rerender(current);
    };
    const rerenderAt = async (next: Record<string, unknown> = {}) => {
        await rerenderRaw(next);
        await vi.runAllTimersAsync();
    };
    return {
        ...result,
        onIndexChange,
        rerenderAt,
        rerenderRaw,
        props: () => current,
    };
}

describe('MobileNovelReader', () => {
    afterEach(() => vi.clearAllMocks());

    it('offers typing speed in reading settings without second languages', async () => {
        renderReader({ secondLanguageChoices: [], visualModeAvailable: false });
        await fireEvent.click(screen.getByLabelText('Open menu'));
        await fireEvent.click(
            screen.getByRole('button', { name: 'Reading settings' })
        );
        expect(
            screen.getByRole('group', { name: 'Typing speed' })
        ).toBeInTheDocument();
    });

    it('reveals without advancing on the first button gesture', async () => {
        const text = `${'A long passage. '.repeat(20)}漢`;
        const onOpenChoice = vi.fn();
        const { onIndexChange, container } = renderReader({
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
            choice: mockChoice,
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

    it('changes a running line to instant on its next tick without restarting', async () => {
        const { rerenderRaw, onIndexChange } = renderReader({
            typingDelay: 30,
        });
        await vi.advanceTimersByTimeAsync(30);
        expect(screen.getByText('Fi')).toBeInTheDocument();
        await rerenderRaw({ typingDelay: 0 });
        expect(screen.getByText('Fi')).toBeInTheDocument();
        await vi.advanceTimersByTimeAsync(30);
        expect(screen.getByText('First line.')).toBeInTheDocument();
        expect(onIndexChange).not.toHaveBeenCalled();
    });

    it('keeps Home and Bookmark in the mobile menu and emits the Visual mode change', async () => {
        const onModeChange = vi.fn();
        renderReader({ onModeChange });

        await fireEvent.click(screen.getByLabelText('Open menu'));
        expect(screen.getByLabelText('Back to Home')).toBeInTheDocument();
        expect(screen.getByLabelText('Bookmark')).toBeInTheDocument();
        expect(
            screen.queryByRole('button', { name: 'Open reader settings' })
        ).not.toBeInTheDocument();

        await fireEvent.click(screen.getByLabelText('Visual Novel'));
        expect(onModeChange).toHaveBeenCalledWith('visual');
    });

    it('leaves Visual Novel out of the mobile menu for a text-only story', async () => {
        renderReader({ visualModeAvailable: false });

        await fireEvent.click(screen.getByLabelText('Open menu'));
        expect(screen.getByLabelText('Bookmark')).toBeInTheDocument();
        expect(screen.queryByLabelText('Visual Novel')).not.toBeInTheDocument();
    });

    it('opens the story map from the chrome when the story is eligible', async () => {
        const onOpenStoryMap = vi.fn();
        renderReader({ storyMapAvailable: true, onOpenStoryMap });

        await fireEvent.click(screen.getByLabelText('Open menu'));
        await fireEvent.click(screen.getByLabelText('Open story map'));

        expect(onOpenStoryMap).toHaveBeenCalledOnce();
        expect(
            screen.queryByLabelText('Open acts panel')
        ).not.toBeInTheDocument();
    });

    it('hides the chrome story-map icon when the story is not eligible', async () => {
        renderReader({ onOpenStoryMap: vi.fn() });

        await fireEvent.click(screen.getByLabelText('Open menu'));
        expect(
            screen.queryByLabelText('Open story map')
        ).not.toBeInTheDocument();
    });

    it('shows the unread dot on the collapsed trigger and moves it to the toolbar Notes button', async () => {
        const onChromeVisibleChange = vi.fn();
        renderReader({
            notesAvailable: true,
            hasUnreadNotes: true,
            onChromeVisibleChange,
        });

        // Collapsed chrome: dot on the persistent menu toggle with a
        // localized accessible indication (described-by, name unchanged).
        const trigger = document.getElementById('mobile-reader-menu-trigger');
        expect(trigger).not.toBeNull();
        expect(
            trigger!.querySelector('[data-testid="mobile-notes-dot"]')
        ).not.toBeNull();
        expect(trigger).toHaveAttribute(
            'aria-describedby',
            'mobile-notes-unread'
        );
        expect(trigger).toHaveAttribute('aria-label', 'Open menu');
        expect(onChromeVisibleChange).toHaveBeenCalledWith(false);

        // Expanded chrome: the dot transfers to the toolbar Notes button.
        await fireEvent.click(trigger!);
        expect(onChromeVisibleChange).toHaveBeenLastCalledWith(true);
        const toolbarNotes = screen.getByRole('button', { name: 'Notes' });
        expect(
            toolbarNotes.querySelector('[data-testid="mobile-notes-dot"]')
        ).not.toBeNull();
        expect(toolbarNotes).toHaveAttribute(
            'aria-describedby',
            'mobile-notes-unread-toolbar'
        );
        expect(
            trigger!.querySelector('[data-testid="mobile-notes-dot"]')
        ).toBeNull();

        // And back on collapse (the whole toolbar unmounts).
        await fireEvent.click(trigger!);
        expect(
            trigger!.querySelector('[data-testid="mobile-notes-dot"]')
        ).not.toBeNull();
        expect(screen.queryByRole('button', { name: 'Notes' })).toBeNull();
    });

    it('renders no unread dot when hasUnreadNotes is false', async () => {
        renderReader({ notesAvailable: true });
        expect(
            document
                .getElementById('mobile-reader-menu-trigger')
                ?.querySelector('[data-testid="mobile-notes-dot"]')
        ).toBeNull();
    });

    it.each(['ResizeObserver', 'MutationObserver'] as const)(
        'does not require the optional window.%s API when a toast is mounted',
        api => {
            const browser = window as unknown as Record<string, unknown>;
            const original = browser[api];
            const otherApi =
                api === 'ResizeObserver'
                    ? 'MutationObserver'
                    : 'ResizeObserver';
            const originalOther = browser[otherApi];
            // Native API shapes: MutationObserver has no unobserve.
            class AvailableResizeObserver {
                observe = vi.fn();
                unobserve = vi.fn();
                disconnect = vi.fn();
            }
            class AvailableMutationObserver {
                observe = vi.fn();
                disconnect = vi.fn();
            }
            const anchor = document.createElement('div');
            anchor.id = 'reader-toast-anchor';
            const toast = document.createElement('aside');
            toast.setAttribute('data-reader-toast', '');
            anchor.append(toast);
            document.body.append(anchor);
            browser[api] = undefined;
            browser[otherApi] =
                otherApi === 'ResizeObserver'
                    ? AvailableResizeObserver
                    : AvailableMutationObserver;
            try {
                expect(document.querySelector('[data-reader-toast]')).toBe(
                    toast
                );
                expect(() =>
                    renderReader({ hasActiveToast: true })
                ).not.toThrow();
            } finally {
                anchor.remove();
                if (original === undefined) delete browser[api];
                else browser[api] = original;
                if (originalOther === undefined) delete browser[otherApi];
                else browser[otherApi] = originalOther;
            }
        }
    );

    it('observes the toolbar subtree so content changes can release the toast cap', () => {
        // Closing Reading settings mutates the toolbar's DOM without resizing
        // its (capped) border box, so the resize observation cannot see it —
        // the cap would go stale until toast expiry. The measurement effect
        // must also subscribe DOM mutations on the toolbar itself.
        const browser = window as unknown as Record<string, unknown>;
        const originalResizeObserver = browser.ResizeObserver;
        const originalMutationObserver = browser.MutationObserver;
        const originalQueueMicrotask = window.queueMicrotask;
        const pending: VoidFunction[] = [];
        const resizeObservers: { observe: ReturnType<typeof vi.fn> }[] = [];
        const mutationObservers: { observe: ReturnType<typeof vi.fn> }[] = [];
        class TestResizeObserver {
            observe = vi.fn();
            unobserve = vi.fn();
            disconnect = vi.fn();
            constructor() {
                resizeObservers.push(this);
            }
        }
        // Native shape: MutationObserver has no unobserve, so a stale
        // subscription can only be released with disconnect().
        class TestMutationObserver {
            observe = vi.fn();
            disconnect = vi.fn();
            constructor() {
                mutationObservers.push(this);
            }
        }
        const anchor = document.createElement('div');
        anchor.id = 'reader-toast-anchor';
        const toast = document.createElement('aside');
        toast.setAttribute('data-reader-toast', '');
        anchor.append(toast);
        const toolbar = document.createElement('div');
        toolbar.id = 'mobile-reader-toolbar';
        document.body.append(anchor, toolbar);
        browser.ResizeObserver = TestResizeObserver;
        browser.MutationObserver = TestMutationObserver;
        window.queueMicrotask = callback => pending.push(callback);
        let rendered: ReturnType<typeof renderReader> | undefined;
        try {
            rendered = renderReader({ hasActiveToast: true });
            window.queueMicrotask = originalQueueMicrotask;
            // Flushing the queued measurements must attach the toolbar
            // mutation subscription (the resize observation cannot see the
            // content changes that release the cap). Observer 0 watches the
            // toast anchor; the dedicated toolbar subscription is observer 1.
            pending.forEach(callback => callback());
            expect(mutationObservers[1].observe).toHaveBeenCalledWith(
                toolbar,
                expect.objectContaining({ childList: true, subtree: true })
            );
        } finally {
            window.queueMicrotask = originalQueueMicrotask;
            rendered?.unmount();
            anchor.remove();
            toolbar.remove();
            if (originalResizeObserver === undefined)
                delete browser.ResizeObserver;
            else browser.ResizeObserver = originalResizeObserver;
            if (originalMutationObserver === undefined)
                delete browser.MutationObserver;
            else browser.MutationObserver = originalMutationObserver;
        }
    });

    it('retargets the toolbar mutation subscription through disconnect when the toolbar is replaced', () => {
        // Native MutationObserver has no unobserve: retargeting to a replaced
        // toolbar element must release the stale subscription with disconnect
        // (keeping the toast-anchor observer), never call a nonexistent API.
        const browser = window as unknown as Record<string, unknown>;
        const originalResizeObserver = browser.ResizeObserver;
        const originalMutationObserver = browser.MutationObserver;
        const originalQueueMicrotask = window.queueMicrotask;
        const pending: VoidFunction[] = [];
        const mutationObservers: {
            observe: ReturnType<typeof vi.fn>;
            disconnect: ReturnType<typeof vi.fn>;
        }[] = [];
        class TestResizeObserver {
            observe = vi.fn();
            unobserve = vi.fn();
            disconnect = vi.fn();
        }
        class TestMutationObserver {
            observe = vi.fn();
            disconnect = vi.fn();
            constructor() {
                mutationObservers.push(this);
            }
        }
        const anchor = document.createElement('div');
        anchor.id = 'reader-toast-anchor';
        const toast = document.createElement('aside');
        toast.setAttribute('data-reader-toast', '');
        anchor.append(toast);
        const toolbar = document.createElement('div');
        toolbar.id = 'mobile-reader-toolbar';
        document.body.append(anchor, toolbar);
        browser.ResizeObserver = TestResizeObserver;
        browser.MutationObserver = TestMutationObserver;
        window.queueMicrotask = callback => pending.push(callback);
        let rendered: ReturnType<typeof renderReader> | undefined;
        try {
            rendered = renderReader({ hasActiveToast: true });
            while (pending.length > 0) {
                pending.splice(0).forEach(callback => callback());
            }
            expect(mutationObservers).toHaveLength(2);

            toolbar.remove();
            const replacement = document.createElement('div');
            replacement.id = 'mobile-reader-toolbar';
            document.body.append(replacement);
            window.dispatchEvent(new Event('resize'));
            expect(pending).toHaveLength(1);
            pending.splice(0).forEach(callback => callback());

            expect(mutationObservers[1].disconnect).toHaveBeenCalledOnce();
            expect(mutationObservers[2].observe).toHaveBeenCalledWith(
                replacement,
                expect.objectContaining({ childList: true, subtree: true })
            );
        } finally {
            window.queueMicrotask = originalQueueMicrotask;
            rendered?.unmount();
            anchor.remove();
            toolbar.remove();
            document.getElementById('mobile-reader-toolbar')?.remove();
            if (originalResizeObserver === undefined)
                delete browser.ResizeObserver;
            else browser.ResizeObserver = originalResizeObserver;
            if (originalMutationObserver === undefined)
                delete browser.MutationObserver;
            else browser.MutationObserver = originalMutationObserver;
        }
    });

    it('ignores a queued toast measurement after its effect is cleaned up', async () => {
        const browser = window as unknown as Record<string, unknown>;
        const originalResizeObserver = browser.ResizeObserver;
        const originalMutationObserver = browser.MutationObserver;
        const originalQueueMicrotask = window.queueMicrotask;
        const pending: VoidFunction[] = [];
        const resizeObservers: {
            observe: ReturnType<typeof vi.fn>;
            disconnect: ReturnType<typeof vi.fn>;
        }[] = [];
        const mutationObservers: {
            observe: ReturnType<typeof vi.fn>;
            disconnect: ReturnType<typeof vi.fn>;
        }[] = [];

        class TestResizeObserver {
            observe = vi.fn();
            unobserve = vi.fn();
            disconnect = vi.fn();

            constructor() {
                resizeObservers.push(this);
            }
        }
        class TestMutationObserver {
            observe = vi.fn();
            disconnect = vi.fn();

            constructor() {
                mutationObservers.push(this);
            }
        }

        const toastAnchor = document.createElement('div');
        toastAnchor.id = 'reader-toast-anchor';
        document.body.append(toastAnchor);
        let replacementToolbar: HTMLDivElement | undefined;
        browser.ResizeObserver = TestResizeObserver;
        browser.MutationObserver = TestMutationObserver;
        window.queueMicrotask = callback => pending.push(callback);
        let rendered: ReturnType<typeof renderReader> | undefined;
        try {
            rendered = renderReader({ hasActiveToast: true });
            window.queueMicrotask = originalQueueMicrotask;
            expect(resizeObservers).toHaveLength(1);
            expect(resizeObservers[0].observe).toHaveBeenCalledTimes(1);
            expect(mutationObservers[0].observe).toHaveBeenCalledWith(
                toastAnchor,
                expect.objectContaining({ childList: true, subtree: true })
            );
            expect(mutationObservers[0].observe).not.toHaveBeenCalledWith(
                document.body,
                expect.anything()
            );

            await rendered.rerenderRaw({ hasActiveToast: false });
            expect(resizeObservers[0].disconnect).toHaveBeenCalledOnce();

            const replacementToast = document.createElement('aside');
            replacementToast.setAttribute('data-reader-toast', '');
            toastAnchor.append(replacementToast);
            replacementToolbar = document.createElement('div');
            replacementToolbar.id = 'mobile-reader-toolbar';
            document.body.append(replacementToolbar);
            pending.forEach(callback => callback());

            expect(resizeObservers[0].observe).toHaveBeenCalledTimes(1);
            expect(
                rendered.container.querySelector('.mobile-dialogue-box')
            ).not.toHaveClass('toast-clearance');
        } finally {
            window.queueMicrotask = originalQueueMicrotask;
            rendered?.unmount();
            toastAnchor.remove();
            replacementToolbar?.remove();
            if (originalResizeObserver === undefined)
                delete browser.ResizeObserver;
            else browser.ResizeObserver = originalResizeObserver;
            if (originalMutationObserver === undefined)
                delete browser.MutationObserver;
            else browser.MutationObserver = originalMutationObserver;
        }
    });

    describe('controlled contract', () => {
        it('renders the active line at the dialogueIndex prop', async () => {
            renderReader({ dialogueIndex: 0 });
            await vi.runAllTimersAsync();
            expect(screen.getByText('First line.')).toBeInTheDocument();
            expect(screen.getByText('Narrator')).toBeInTheDocument();
        });

        it('emits onIndexChange on tap advance (and not while typing)', async () => {
            const { onIndexChange } = renderReader({ dialogueIndex: 0 });
            const tap = screen.getByLabelText('Tap to continue');
            // First tap: typing still in flight → skip only, no advance emit.
            await fireEvent.click(tap);
            expect(onIndexChange).not.toHaveBeenCalled();
            await vi.runAllTimersAsync();
            expect(screen.getByText('First line.')).toBeInTheDocument();
            // Second tap: emit onIndexChange(1).
            await fireEvent.click(tap);
            expect(onIndexChange).toHaveBeenCalledWith(1);
        });

        it('does NOT emit onIndexChange when a tap during typing only skips', async () => {
            const { onIndexChange } = renderReader({ dialogueIndex: 0 });
            await vi.advanceTimersByTimeAsync(60);
            await fireEvent.click(screen.getByLabelText('Tap to continue'));
            await vi.advanceTimersByTimeAsync(50);
            expect(onIndexChange).not.toHaveBeenCalled();
        });

        it.each([
            ['loading', 'Enter'],
            ['loading', ' '],
            ['error', 'Enter'],
            ['error', ' '],
        ])(
            'ignores %s replacement overlay key %j without advancing the visible line',
            async (_overlay, key) => {
                const onNext = vi.fn();
                const { onIndexChange, rerenderAt } = renderReader({
                    dialogueIndex: 0,
                    interactionDisabled: true,
                    onNext,
                });
                await vi.runAllTimersAsync();

                await fireEvent.keyDown(window, { key });

                const emittedIndex = onIndexChange.mock.lastCall?.[0];
                if (emittedIndex !== undefined) {
                    await rerenderAt({ dialogueIndex: emittedIndex });
                }
                expect(onIndexChange).not.toHaveBeenCalled();
                expect(onNext).not.toHaveBeenCalled();
                expect(screen.getByText('First line.')).toBeInTheDocument();
                expect(
                    screen.queryByText('Second line.')
                ).not.toBeInTheDocument();
            }
        );

        it('does not skip the active typewriter while interaction is disabled', async () => {
            renderReader({ interactionDisabled: true });
            await fireEvent.keyDown(window, { key: 'Enter' });
            await vi.advanceTimersByTimeAsync(30);

            expect(
                screen.getByText('First line.').closest('[aria-hidden="true"]')
            ).not.toBeNull();
            expect(
                document.querySelector('[class*="animate-pulse"]')
            ).not.toBeNull();
        });

        it.each([
            ['loading', 'Enter'],
            ['error', ' '],
        ])(
            'blocks terminal navigation during replacement %s',
            async (_overlay, key) => {
                const onNext = vi.fn();
                renderReader({
                    dialogue: [mockDialogue[0]],
                    dialogueIndex: 0,
                    canGoNext: true,
                    interactionDisabled: true,
                    onNext,
                });
                await vi.runAllTimersAsync();

                await fireEvent.keyDown(window, { key });

                expect(onNext).not.toHaveBeenCalled();
                expect(screen.getByText('First line.')).toBeInTheDocument();
            }
        );

        it('emits onIndexChange when goBack is invoked', async () => {
            const { onIndexChange, rerenderAt } = renderReader({
                dialogueIndex: 0,
            });
            await vi.runAllTimersAsync();
            const tap = screen.getByLabelText('Tap to continue');
            // Advance to index 1 via parent lifting the emit.
            await fireEvent.click(tap); // complete typing of line 1
            await fireEvent.click(tap); // emit onIndexChange(1)
            expect(onIndexChange).toHaveBeenCalledWith(1);
            await rerenderAt({ dialogueIndex: 1 });
            expect(screen.getByText('Second line.')).toBeInTheDocument();
            // Back button emits onIndexChange(0); parent lifts.
            await fireEvent.click(screen.getByLabelText('Previous line'));
            expect(onIndexChange).toHaveBeenCalledWith(0);
            await rerenderAt({ dialogueIndex: 0 });
            await vi.runAllTimersAsync();
            expect(screen.getByText('First line.')).toBeInTheDocument();
            expect(screen.queryByText('Second line.')).not.toBeInTheDocument();
        });

        it('derives backlog lines from the dialogueIndex prop', async () => {
            const { rerenderAt } = renderReader({ dialogueIndex: 0 });
            await vi.runAllTimersAsync();
            // Parent lifts to index 2: backlog should contain lines 0..2.
            await rerenderAt({ dialogueIndex: 2 });
            await fireEvent.click(screen.getByLabelText('Open menu'));
            await fireEvent.click(screen.getByLabelText('Open history'));
            await waitFor(() => {
                expect(screen.getByText('History')).toBeInTheDocument();
            });
            expect(screen.getByText('First line.')).toBeInTheDocument();
            expect(screen.getByText('Second line.')).toBeInTheDocument();
            // The third line is the current line, so it appears in BOTH the
            // active reading box and the backlog — assert at least one match.
            expect(screen.getAllByText('Third line.').length).toBeGreaterThan(
                0
            );
        });

        it('animates the first line when a new scene loads at dialogueIndex 0', async () => {
            const { rerenderRaw } = renderReader({ dialogueIndex: 0 });
            await vi.runAllTimersAsync();
            const newDialogue: DialogueEntry[] = [
                { characterId: 'narrator', dialogue: 'New scene first line.' },
            ];
            // Swap the scene (new dialogue ref) at index 0, without settling
            // timers so we can observe the typewriter mid-animation.
            await rerenderRaw({ dialogue: newDialogue, dialogueIndex: 0 });
            // Mobile cursor uses `motion-safe:animate-pulse`, so substring-match
            // the class rather than querying the bare `.animate-pulse` selector.
            expect(
                document.querySelectorAll('[class*="animate-pulse"]').length
            ).toBeGreaterThan(0);
            await vi.runAllTimersAsync();
            expect(
                screen.getByText('New scene first line.')
            ).toBeInTheDocument();
        });

        it('snaps to full text (no animation) on an external dialogueIndex change', async () => {
            const { rerenderRaw } = renderReader({ dialogueIndex: 0 });
            await vi.runAllTimersAsync(); // line 0 fully typed
            // Simulate popstate/restore: parent bumps index without an advance.
            await rerenderRaw({ dialogueIndex: 1 });
            // No typewriter cursor should be present (snap, not animate).
            expect(
                document.querySelectorAll('[class*="animate-pulse"]').length
            ).toBe(0);
            // Active line is fully visible right away (no timers needed).
            expect(screen.getByText('Second line.')).toBeInTheDocument();
        });

        it('animates (does not snap) when scene ref and index both change — lastIndex race regression', async () => {
            // Regression guard for `lastIndex = dialogueIndex` in Signal 1.
            // When a rerender swaps the dialogue array reference AND resets
            // dialogueIndex in the same tick, BOTH signals fire. Signal 1 must
            // sync `lastIndex = dialogueIndex` so Signal 2 does not mistake the
            // scene change for an external index change and snap away the
            // animation.
            const { rerenderRaw } = renderReader({ dialogueIndex: 0 });
            await vi.runAllTimersAsync(); // line 0 fully typed, lastIndex == 0

            // Parent jumps to index 2: Signal 2 snaps, lastIndex becomes 2.
            await rerenderRaw({ dialogueIndex: 2 });
            await vi.runAllTimersAsync();

            // Scene change: NEW dialogue array reference AND reset to index 0.
            const newDialogue: DialogueEntry[] = [
                { characterId: 'narrator', dialogue: 'New scene first.' },
                { characterId: 'narrator', dialogue: 'New scene second.' },
                { characterId: 'narrator', dialogue: 'New scene third.' },
            ];
            await rerenderRaw({ dialogue: newDialogue, dialogueIndex: 0 });

            // Mid-typing: cursor visible. Signal 1 started animating and
            // Signal 2 did NOT snap.
            expect(
                document.querySelectorAll('[class*="animate-pulse"]').length
            ).toBeGreaterThan(0);
        });

        it('bookmarks dialogueIndex + 1', async () => {
            const onBookmark = vi.fn();
            renderReader({ dialogueIndex: 2, onBookmark });
            await vi.runAllTimersAsync();
            await fireEvent.click(screen.getByLabelText('Open menu'));
            await fireEvent.click(screen.getByLabelText('Bookmark'));
            expect(onBookmark).toHaveBeenCalledWith(3);
        });

        it('does not animate when startTyping is called with an out-of-bounds index', async () => {
            // Render with an empty dialogue so Signal 1 does not call
            // startTyping (dialogue.length === 0 guard).
            const { rerenderRaw } = renderReader({
                dialogue: [],
                dialogueIndex: 0,
            });
            expect(
                document.querySelectorAll('[class*="animate-pulse"]').length
            ).toBe(0);

            // Rerender with a non-empty dialogue at an out-of-bounds index so
            // Signal 1 calls startTyping with an undefined entry (lines
            // 117-120): isTyping = false, typingText = '', return.
            await rerenderRaw({
                dialogue: [mockDialogue[0]],
                dialogueIndex: 5,
            });
            expect(
                document.querySelectorAll('[class*="animate-pulse"]').length
            ).toBe(0);
        });
    });

    describe('mobile chrome & overlays', () => {
        it('first tap completes typing, second tap advances with parent lift', async () => {
            const { onIndexChange, rerenderAt } = renderReader({
                dialogueIndex: 0,
            });
            const tap = screen.getByLabelText('Tap to continue');
            await fireEvent.click(tap); // skip typing of line 1
            await vi.runAllTimersAsync();
            expect(screen.getByText('First line.')).toBeInTheDocument();
            await fireEvent.click(tap); // emit onIndexChange(1)
            expect(onIndexChange).toHaveBeenCalledWith(1);
            await rerenderAt({ dialogueIndex: 1 });
            await vi.runAllTimersAsync();
            expect(screen.getByText('Second line.')).toBeInTheDocument();
            // Only the current line shows in the active panel (backlog closed).
            expect(screen.queryByText('First line.')).not.toBeInTheDocument();
        });

        it('advances with the Enter key', async () => {
            const { onIndexChange } = renderReader({ dialogueIndex: 0 });
            await vi.runAllTimersAsync();
            await fireEvent.keyDown(window, { key: 'Enter' });
            expect(onIndexChange).toHaveBeenCalledWith(1);
        });

        it('does not advance from a descendant of an interactive control', async () => {
            const { onIndexChange } = renderReader({ dialogueIndex: 0 });
            const button = document.createElement('button');
            const child = document.createElement('span');
            button.append(child);
            document.body.append(button);
            try {
                await vi.runAllTimersAsync();
                await fireEvent.keyDown(child, { key: 'Enter' });
                expect(onIndexChange).not.toHaveBeenCalled();
            } finally {
                button.remove();
            }
        });

        it('shows line progress', async () => {
            renderReader({ dialogueIndex: 0 });
            await vi.runAllTimersAsync();
            await fireEvent.click(screen.getByLabelText('Open menu'));
            expect(screen.getByText('Line 1 of 3')).toBeInTheDocument();
        });

        it('calls onNext on the last line when canGoNext', async () => {
            const onNext = vi.fn();
            renderReader({
                dialogue: [mockDialogue[0]],
                dialogueIndex: 0,
                canGoNext: true,
                onNext,
            });
            await vi.runAllTimersAsync();
            // Line already complete; tap advances past the end → onNext.
            await fireEvent.click(screen.getByLabelText('Tap to continue'));
            expect(onNext).toHaveBeenCalled();
        });

        it('calls onNext on the last line when complete', async () => {
            const onNext = vi.fn();
            renderReader({
                dialogue: [mockDialogue[0]],
                dialogueIndex: 0,
                canGoNext: false,
                onNext,
            });
            await vi.runAllTimersAsync();
            await fireEvent.click(screen.getByLabelText('Tap to continue'));
            expect(onNext).toHaveBeenCalled();
        });

        it('calls onOpenChoice (not onNext) on a reading-area tap at the final choice line', async () => {
            const onNext = vi.fn();
            const onIndexChange = vi.fn();
            const onOpenChoice = vi.fn();
            renderReader({
                dialogue: [mockDialogue[0]],
                dialogueIndex: 0,
                canGoNext: false,
                choice: mockChoice,
                onNext,
                onIndexChange,
                onOpenChoice,
            });
            await vi.runAllTimersAsync();
            await fireEvent.click(screen.getByLabelText('Tap to continue'));
            expect(onOpenChoice).toHaveBeenCalledTimes(1);
            expect(onNext).not.toHaveBeenCalled();
            expect(onIndexChange).not.toHaveBeenCalled();
        });

        it('renders a terminal Choose button on the final choice line and calls onOpenChoice', async () => {
            const onNext = vi.fn();
            const onIndexChange = vi.fn();
            const onOpenChoice = vi.fn();
            renderReader({
                dialogue: [mockDialogue[0]],
                dialogueIndex: 0,
                choice: mockChoice,
                onNext,
                onIndexChange,
                onOpenChoice,
            });
            await vi.runAllTimersAsync();

            const choose = screen.getByRole('button', { name: 'Choose' });
            expect(choose.className).toContain('pointer-events-auto');
            expect(screen.getByText('First line.')).toBeInTheDocument();
            expect(screen.queryByText('Pick one?')).not.toBeInTheDocument();
            expect(
                screen.queryByRole('button', { name: 'Option A' })
            ).not.toBeInTheDocument();

            await fireEvent.click(choose);
            expect(onOpenChoice).toHaveBeenCalledTimes(1);
            expect(onNext).not.toHaveBeenCalled();
            expect(onIndexChange).not.toHaveBeenCalled();
        });

        it('opens Crossroads in one tap even while the chrome is visible', async () => {
            const onOpenChoice = vi.fn();
            renderReader({
                dialogue: [mockDialogue[0]],
                dialogueIndex: 0,
                choice: mockChoice,
                onOpenChoice,
            });
            await vi.runAllTimersAsync();

            await fireEvent.click(screen.getByLabelText('Open menu'));
            expect(screen.getByLabelText('Back to Home')).toBeInTheDocument();

            await fireEvent.click(
                screen.getByRole('button', { name: 'Choose' })
            );
            expect(onOpenChoice).toHaveBeenCalledTimes(1);
            expect(
                screen.queryByLabelText('Back to Home')
            ).not.toBeInTheDocument();
        });

        it('still dismisses the chrome first on a reading-area tap at the final choice line', async () => {
            const onOpenChoice = vi.fn();
            renderReader({
                dialogue: [mockDialogue[0]],
                dialogueIndex: 0,
                choice: mockChoice,
                onOpenChoice,
            });
            await vi.runAllTimersAsync();

            await fireEvent.click(screen.getByLabelText('Open menu'));
            expect(screen.getByLabelText('Back to Home')).toBeInTheDocument();

            await fireEvent.click(screen.getByLabelText('Tap to continue'));
            expect(
                screen.queryByLabelText('Back to Home')
            ).not.toBeInTheDocument();
            expect(onOpenChoice).not.toHaveBeenCalled();
        });

        it('keeps the ▼ indicator on non-final lines of a choice scene', async () => {
            renderReader({ dialogueIndex: 0, choice: mockChoice });
            await vi.runAllTimersAsync();

            expect(screen.getByText('▼')).toBeInTheDocument();
            expect(
                screen.queryByRole('button', { name: 'Choose' })
            ).not.toBeInTheDocument();
            expect(screen.queryByText('Pick one?')).not.toBeInTheDocument();
        });

        it('renders a terminal Next Scene button that calls onNext in one tap', async () => {
            const onNext = vi.fn();
            renderReader({
                dialogue: [mockDialogue[0]],
                dialogueIndex: 0,
                canGoNext: true,
                onNext,
            });
            await vi.runAllTimersAsync();

            const next = screen.getByRole('button', { name: 'Next Scene' });
            await fireEvent.click(screen.getByLabelText('Open menu'));
            expect(screen.getByLabelText('Back to Home')).toBeInTheDocument();
            await fireEvent.click(next);
            expect(onNext).toHaveBeenCalledTimes(1);
        });

        it('does nothing on a reading-area tap with no dialogue at all', async () => {
            const onNext = vi.fn();
            const onIndexChange = vi.fn();
            const onOpenChoice = vi.fn();
            renderReader({
                dialogue: [],
                dialogueIndex: 0,
                canGoNext: false,
                onNext,
                onIndexChange,
                onOpenChoice,
            });
            await vi.runAllTimersAsync();

            await fireEvent.click(screen.getByLabelText('Tap to continue'));
            expect(onNext).not.toHaveBeenCalled();
            expect(onIndexChange).not.toHaveBeenCalled();
            expect(onOpenChoice).not.toHaveBeenCalled();
        });

        it('ignores the terminal advance button while interaction is disabled', async () => {
            const onNext = vi.fn();
            renderReader({
                dialogue: [mockDialogue[0]],
                dialogueIndex: 0,
                canGoNext: true,
                interactionDisabled: true,
                onNext,
            });
            await vi.runAllTimersAsync();

            await fireEvent.click(
                screen.getByRole('button', { name: 'Next Scene' })
            );
            expect(onNext).not.toHaveBeenCalled();
        });

        it('bookmarks the current line number at index 0', async () => {
            const onBookmark = vi.fn();
            renderReader({
                dialogueIndex: 0,
                showBookmarkButton: true,
                onBookmark,
            });
            await vi.runAllTimersAsync();
            await fireEvent.click(screen.getByLabelText('Open menu'));
            await fireEvent.click(screen.getByLabelText('Bookmark'));
            expect(onBookmark).toHaveBeenCalledWith(1);
        });

        it('toggles chrome with the menu button', async () => {
            renderReader({ dialogueIndex: 0 });
            await vi.runAllTimersAsync();
            expect(
                screen.queryByLabelText('Back to Home')
            ).not.toBeInTheDocument();
            await fireEvent.click(screen.getByLabelText('Open menu'));
            expect(screen.getByLabelText('Back to Home')).toBeInTheDocument();
        });

        it('opens the acts drawer from chrome and navigates', async () => {
            const onNavigate = vi.fn();
            renderReader({
                dialogueIndex: 0,
                storyId: 's',
                currentSceneId: 'b1a_act1',
                onNavigate,
            });
            await vi.runAllTimersAsync();
            await fireEvent.click(screen.getByLabelText('Open menu'));
            expect(
                screen.queryAllByRole('button', { name: 'Close acts panel' })
            ).toHaveLength(0);
            await fireEvent.click(screen.getByLabelText('Open acts panel'));
            expect(
                screen.queryAllByRole('button', { name: 'Close acts panel' })
                    .length
            ).toBeGreaterThan(0);
            expect(screen.getByText('Act 1')).toBeInTheDocument();
        });

        it('does NOT call onNavigate when the drawer selects the already-current act (same-scene guard)', async () => {
            // Regression: MobileNovelReader previously forwarded every drawer
            // selection to onNavigate without the desktop reader's same-scene
            // guard. goToScene unconditionally resets dialogueIndex to 0 and
            // pushes/persists, so tapping the current act lost the user's
            // line progress. The guard must skip onNavigate for the current
            // scene while still forwarding a different-scene selection.
            const flowWithScenes = {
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
            };
            const onNavigate = vi.fn();
            renderReader({
                flow: flowWithScenes,
                dialogueIndex: 2,
                storyId: 's',
                currentSceneId: 'b1a_act1',
                onNavigate,
            });
            await vi.runAllTimersAsync();
            await fireEvent.click(screen.getByLabelText('Open menu'));
            await fireEvent.click(screen.getByLabelText('Open acts panel'));
            // Act buttons are the buttons inside the dialog without aria-label
            // (the scrim/close button carry aria-label "Close acts panel").
            const dialog = screen.getByRole('dialog');
            const actButtons = within(dialog)
                .getAllByRole('button')
                .filter(b => !b.getAttribute('aria-label'));
            const currentAct = actButtons.find(
                b => b.textContent?.trim() === 'Act 1'
            )!;
            await fireEvent.click(currentAct);
            // Same-scene selection: guard must suppress onNavigate so the
            // manager's goToScene does not reset dialogueIndex to 0.
            expect(onNavigate).not.toHaveBeenCalled();
        });

        it('renders the chrome as labeled icon buttons with a progress bar', async () => {
            renderReader({
                dialogueIndex: 0,
                showBookmarkButton: true,
            });
            await vi.runAllTimersAsync();
            await fireEvent.click(screen.getByLabelText('Open menu'));
            expect(screen.getByLabelText('Back to Home')).toBeInTheDocument();
            expect(
                screen.getByLabelText('Open acts panel')
            ).toBeInTheDocument();
            expect(screen.getByLabelText('Open history')).toBeInTheDocument();
            expect(screen.getByLabelText('Bookmark')).toBeInTheDocument();
            expect(screen.getByText('Line 1 of 3')).toBeInTheDocument();
        });

        it('shows a disabled previous-line button on the first line without opening the menu', async () => {
            renderReader({ dialogueIndex: 0 });
            await vi.runAllTimersAsync();
            expect(
                screen.queryByLabelText('Back to Home')
            ).not.toBeInTheDocument();
            expect(screen.getByLabelText('Previous line')).toBeInTheDocument();
            expect(screen.getByLabelText('Previous line')).toBeDisabled();
        });

        it('advances when tapping the dialogue text and keeps the box scrollable', async () => {
            const { onIndexChange, rerenderAt } = renderReader({
                dialogueIndex: 0,
            });
            await vi.runAllTimersAsync();
            const line1 = screen.getByText('First line.');
            expect(line1.closest('p')?.className).toContain(
                'pointer-events-auto'
            );
            await fireEvent.click(line1);
            expect(onIndexChange).toHaveBeenCalledWith(1);
            await rerenderAt({ dialogueIndex: 1 });
            await vi.runAllTimersAsync();
            expect(screen.getByText('Second line.')).toBeInTheDocument();
        });

        it('steps back one line within the scene without leaving it', async () => {
            const onNext = vi.fn();
            const { onIndexChange, rerenderAt } = renderReader({
                dialogueIndex: 0,
                onNext,
            });
            const tap = screen.getByLabelText('Tap to continue');
            await fireEvent.click(tap); // complete typing of line 1
            await vi.runAllTimersAsync();
            await fireEvent.click(tap); // emit onIndexChange(1)
            await rerenderAt({ dialogueIndex: 1 });
            await vi.runAllTimersAsync();
            expect(screen.getByText('Second line.')).toBeInTheDocument();
            await fireEvent.click(screen.getByLabelText('Previous line'));
            expect(onIndexChange).toHaveBeenCalledWith(0);
            await rerenderAt({ dialogueIndex: 0 });
            await vi.runAllTimersAsync();
            expect(screen.getByText('First line.')).toBeInTheDocument();
            expect(screen.queryByText('Second line.')).not.toBeInTheDocument();
            expect(onNext).not.toHaveBeenCalled();
        });

        it('reveals an icon label on long-press and hides it on release', async () => {
            renderReader({ dialogueIndex: 0 });
            await vi.runAllTimersAsync();
            await fireEvent.click(screen.getByLabelText('Open menu'));
            const acts = screen.getByLabelText('Open acts panel');
            await fireEvent.pointerDown(acts);
            await vi.advanceTimersByTimeAsync(450);
            expect(screen.getByText('Open acts panel')).toBeInTheDocument();
            await fireEvent.pointerUp(acts);
            expect(
                screen.queryByText('Open acts panel')
            ).not.toBeInTheDocument();
        });

        it('shows the story-map tooltip on long-press without opening the map', async () => {
            const onOpenStoryMap = vi.fn();
            renderReader({ storyMapAvailable: true, onOpenStoryMap });
            await vi.runAllTimersAsync();
            await fireEvent.click(screen.getByLabelText('Open menu'));
            const map = screen.getByLabelText('Open story map');
            await fireEvent.pointerDown(map);
            await vi.advanceTimersByTimeAsync(450);
            expect(screen.getByText('Open story map')).toBeInTheDocument();
            expect(onOpenStoryMap).not.toHaveBeenCalled();
            await fireEvent.pointerUp(map);
            expect(
                screen.queryByText('Open story map')
            ).not.toBeInTheDocument();
        });

        it('shows the notes tooltip on long-press without opening notes', async () => {
            const onOpenNotes = vi.fn();
            renderReader({ notesAvailable: true, onOpenNotes });
            await vi.runAllTimersAsync();
            await fireEvent.click(screen.getByLabelText('Open menu'));
            const notes = screen.getByLabelText('Notes');
            await fireEvent.pointerDown(notes);
            await vi.advanceTimersByTimeAsync(450);
            expect(screen.getByText('Notes')).toBeInTheDocument();
            expect(onOpenNotes).not.toHaveBeenCalled();
            await fireEvent.pointerUp(notes);
            await fireEvent.click(notes);
            expect(onOpenNotes).not.toHaveBeenCalled();
            expect(screen.queryByText('Notes')).not.toBeInTheDocument();
        });

        it('anchors the tooltip next to the pressed control, not at a fixed screen position', async () => {
            renderReader({ dialogueIndex: 0 });
            await vi.runAllTimersAsync();
            await fireEvent.click(screen.getByLabelText('Open menu'));
            const acts = screen.getByLabelText('Open acts panel');
            acts.getBoundingClientRect = vi.fn(() => ({
                left: 120,
                right: 160,
                top: 48,
                bottom: 92,
                width: 40,
                height: 44,
                x: 120,
                y: 48,
                toJSON() {},
            })) as typeof acts.getBoundingClientRect;
            await fireEvent.pointerDown(acts);
            await vi.advanceTimersByTimeAsync(450);
            const bubble = screen.getByText('Open acts panel');
            const style = bubble.getAttribute('style') ?? '';
            expect(style).toContain('left: 140px');
            expect(style).toContain('top: calc(92px');
            expect(style).not.toContain('3.5rem');
            expect(bubble.className).not.toContain('left-1/2');
            expect(bubble.className).toContain('fixed');
            await fireEvent.pointerUp(acts);
            expect(
                screen.queryByText('Open acts panel')
            ).not.toBeInTheDocument();
        });

        it('clears the tooltip anchor on release so stale coords cannot leak into a later long-press', async () => {
            renderReader({ dialogueIndex: 0 });
            await vi.runAllTimersAsync();
            await fireEvent.click(screen.getByLabelText('Open menu'));
            const acts = screen.getByLabelText('Open acts panel');
            acts.getBoundingClientRect = vi.fn(() => ({
                left: 120,
                right: 160,
                top: 48,
                bottom: 92,
                width: 40,
                height: 44,
                x: 120,
                y: 48,
                toJSON() {},
            })) as typeof acts.getBoundingClientRect;
            await fireEvent.pointerDown(acts);
            await vi.advanceTimersByTimeAsync(450);
            let bubble = screen.getByText('Open acts panel');
            expect(bubble.getAttribute('style') ?? '').toContain('left: 140px');
            await fireEvent.pointerUp(acts);
            expect(
                screen.queryByText('Open acts panel')
            ).not.toBeInTheDocument();
            acts.getBoundingClientRect = vi.fn(() => ({
                left: 200,
                right: 240,
                top: 80,
                bottom: 124,
                width: 40,
                height: 44,
                x: 200,
                y: 80,
                toJSON() {},
            })) as typeof acts.getBoundingClientRect;
            await fireEvent.pointerDown(acts);
            await vi.advanceTimersByTimeAsync(450);
            bubble = screen.getByText('Open acts panel');
            expect(bubble.getAttribute('style') ?? '').toContain('left: 220px');
            expect(bubble.getAttribute('style') ?? '').not.toContain(
                'left: 140px'
            );
            await fireEvent.pointerUp(acts);
        });

        it('opens the backlog with the current scene lines', async () => {
            const { rerenderAt } = renderReader({ dialogueIndex: 0 });
            await vi.runAllTimersAsync();
            const tap = screen.getByLabelText('Tap to continue');
            await fireEvent.click(tap);
            await fireEvent.click(tap);
            await rerenderAt({ dialogueIndex: 1 });
            await vi.runAllTimersAsync();
            await fireEvent.click(screen.getByLabelText('Open menu'));
            await fireEvent.click(screen.getByLabelText('Open history'));
            expect(
                screen.queryByLabelText('Back to Home')
            ).not.toBeInTheDocument();
            await waitFor(() => {
                expect(screen.getByText('History')).toBeInTheDocument();
            });
            expect(screen.getByText('First line.')).toBeInTheDocument();
            // Second line is the current line; it appears in both the active
            // reading box and the backlog.
            expect(screen.getAllByText('Second line.').length).toBeGreaterThan(
                0
            );
        });

        it('cancels in-flight typing without errors when unmounted mid-typewriter', async () => {
            const { unmount } = renderReader({ dialogueIndex: 0 });
            unmount();
            await vi.runAllTimersAsync();
            expect(
                screen.queryByLabelText('Tap to continue')
            ).not.toBeInTheDocument();
        });

        it('inerts the reader background while an overlay is open and restores it on close', async () => {
            renderReader({
                dialogueIndex: 0,
                storyId: 's',
                currentSceneId: 'b1a_act1',
            });
            await vi.runAllTimersAsync();
            const tap = screen.getByLabelText('Tap to continue');
            expect(tap.closest('[inert]')).toBeNull();
            await fireEvent.click(screen.getByLabelText('Open menu'));
            await fireEvent.click(screen.getByLabelText('Open acts panel'));
            expect(tap.closest('[inert]')).not.toBeNull();
            const closeBtn = screen.getAllByRole('button', {
                name: 'Close acts panel',
            })[0];
            expect(closeBtn.closest('[inert]')).toBeNull();
            await fireEvent.click(closeBtn);
            expect(tap.closest('[inert]')).toBeNull();
        });

        it('inerts the reader background while the backlog sheet is open', async () => {
            renderReader({ dialogueIndex: 0 });
            await vi.runAllTimersAsync();
            await fireEvent.click(screen.getByLabelText('Open menu'));
            await fireEvent.click(screen.getByLabelText('Open history'));
            const tap = screen.getByLabelText('Tap to continue');
            expect(tap.closest('[inert]')).not.toBeNull();
        });

        it('hides the line-progress count when the dialogue is empty', async () => {
            renderReader({ dialogue: [], dialogueIndex: 0 });
            await vi.runAllTimersAsync();
            await fireEvent.click(screen.getByLabelText('Open menu'));
            expect(screen.queryByText('Line 1 of 0')).not.toBeInTheDocument();
        });

        it('restores focus to the persistent menu toggle after closing the acts drawer', async () => {
            renderReader({
                dialogueIndex: 0,
                storyId: 's',
                currentSceneId: 'b1a_act1',
            });
            await vi.runAllTimersAsync();
            await fireEvent.click(screen.getByLabelText('Open menu'));
            await fireEvent.click(screen.getByLabelText('Open acts panel'));
            const closeBtn = screen.getAllByRole('button', {
                name: 'Close acts panel',
            })[0];
            await fireEvent.click(closeBtn);
            await waitFor(() => {
                expect(document.activeElement).toBe(
                    screen.getByLabelText('Open menu')
                );
            });
        });

        it('restores focus to the persistent menu toggle after closing the backlog sheet', async () => {
            renderReader({ dialogueIndex: 0 });
            await vi.runAllTimersAsync();
            await fireEvent.click(screen.getByLabelText('Open menu'));
            await fireEvent.click(screen.getByLabelText('Open history'));
            const dialog = screen.getByRole('dialog');
            const closeBtn = within(dialog).getByRole('button', {
                name: 'Close history',
            });
            await fireEvent.click(closeBtn);
            await waitFor(() => {
                expect(document.activeElement).toBe(
                    screen.getByLabelText('Open menu')
                );
            });
        });

        it('closes the backlog sheet when advance is called while it is open', async () => {
            renderReader({ dialogueIndex: 0 });
            await vi.runAllTimersAsync();
            await fireEvent.click(screen.getByLabelText('Open menu'));
            await fireEvent.click(screen.getByLabelText('Open history'));
            await waitFor(() =>
                expect(screen.getByText('History')).toBeInTheDocument()
            );
            // Advance via global keydown → advance() sees hasOverlay,
            // backlogOpen → closes backlog (line 207).
            await fireEvent.keyDown(window, { key: 'Enter' });
            await waitFor(() =>
                expect(screen.queryByText('History')).not.toBeInTheDocument()
            );
        });

        it('closes the acts drawer when advance is called while it is open', async () => {
            renderReader({
                dialogueIndex: 0,
                storyId: 's',
                currentSceneId: 'b1a_act1',
            });
            await vi.runAllTimersAsync();
            await fireEvent.click(screen.getByLabelText('Open menu'));
            await fireEvent.click(screen.getByLabelText('Open acts panel'));
            await waitFor(() =>
                expect(screen.getByRole('dialog')).toBeInTheDocument()
            );
            // Advance via global keydown → advance() sees hasOverlay,
            // backlogOpen false → closes drawer (line 208).
            await fireEvent.keyDown(window, { key: 'Enter' });
            await waitFor(() =>
                expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
            );
        });

        it('dismisses chrome when advance is called while chrome is visible', async () => {
            const { onIndexChange } = renderReader({ dialogueIndex: 0 });
            await vi.runAllTimersAsync();
            await fireEvent.click(screen.getByLabelText('Open menu'));
            expect(screen.getByLabelText('Back to Home')).toBeInTheDocument();
            // Advance via global keydown → advance() sees chromeVisible →
            // hides chrome (lines 213-215), does not advance.
            await fireEvent.keyDown(window, { key: 'Enter' });
            expect(
                screen.queryByLabelText('Back to Home')
            ).not.toBeInTheDocument();
            expect(onIndexChange).not.toHaveBeenCalled();
        });

        it('advances when Enter is pressed on the dialogue text element', async () => {
            const { onIndexChange } = renderReader({ dialogueIndex: 0 });
            await vi.runAllTimersAsync();
            const line = screen.getByText('First line.');
            await fireEvent.keyDown(line, { key: 'Enter' });
            expect(onIndexChange).toHaveBeenCalledWith(1);
        });

        it('calls onNavigate when the acts drawer selects a different scene', async () => {
            const onNavigate = vi.fn();
            renderReader({
                dialogueIndex: 0,
                storyId: 's',
                currentSceneId: 'b1a_act1',
                onNavigate,
            });
            await vi.runAllTimersAsync();
            await fireEvent.click(screen.getByLabelText('Open menu'));
            await fireEvent.click(screen.getByLabelText('Open acts panel'));
            const dialog = screen.getByRole('dialog');
            const actButtons = within(dialog)
                .getAllByRole('button')
                .filter(b => !b.getAttribute('aria-label'));
            const act2 = actButtons.find(
                b => b.textContent?.trim() === 'Act 2'
            )!;
            await fireEvent.click(act2);
            expect(onNavigate).toHaveBeenCalledWith('b1a_act2');
        });

        it('forwards the visible-scene allowlist to the acts drawer', async () => {
            renderReader({
                dialogueIndex: 0,
                storyId: 's',
                currentSceneId: 'b1a_act1',
                visibleSceneIds: new Set(['b1a_act1']),
            });
            await vi.runAllTimersAsync();
            await fireEvent.click(screen.getByLabelText('Open menu'));
            await fireEvent.click(screen.getByLabelText('Open acts panel'));
            const dialog = screen.getByRole('dialog');
            const actButtons = within(dialog)
                .getAllByRole('button')
                .filter(b => !b.getAttribute('aria-label'));
            expect(actButtons.map(b => b.textContent?.trim())).toEqual([
                'Act 1',
            ]);
        });

        it('keeps the acts drawer unrestricted when no allowlist is provided', async () => {
            renderReader({
                dialogueIndex: 0,
                storyId: 's',
                currentSceneId: 'b1a_act1',
            });
            await vi.runAllTimersAsync();
            await fireEvent.click(screen.getByLabelText('Open menu'));
            await fireEvent.click(screen.getByLabelText('Open acts panel'));
            const dialog = screen.getByRole('dialog');
            const actButtons = within(dialog)
                .getAllByRole('button')
                .filter(b => !b.getAttribute('aria-label'));
            expect(actButtons.map(b => b.textContent?.trim())).toEqual([
                'Act 1',
                'Act 2',
            ]);
        });
    });
});

describe('MobileNovelReader second language', () => {
    const jaDialogue: DialogueEntry[] = [
        { characterId: 'narrator', dialogue: '一行目。' },
        { characterId: 'narrator', dialogue: '二行目。' },
        { characterId: 'narrator', dialogue: '三行目。' },
    ];

    afterEach(() => vi.clearAllMocks());

    it('shows the translation under the current line once it is revealed', async () => {
        renderReader({
            dialogueIndex: 1,
            secondDialogue: jaDialogue,
            textLang: 'en',
            secondLang: 'ja',
        });

        await waitFor(() =>
            expect(screen.getByText('二行目。')).toBeInTheDocument()
        );
        expect(screen.getByText('二行目。')).toHaveAttribute('lang', 'ja');
        expect(screen.getByText('Second line.')).toHaveAttribute('lang', 'en');
    });

    it('marks the two-language dialogue box for the toast clearance minimum', async () => {
        renderReader({ secondDialogue: jaDialogue });
        await vi.runAllTimersAsync();
        expect(document.querySelector('.mobile-dialogue-box')).toHaveClass(
            'has-second-line'
        );
    });

    it('lists translations in the history sheet', async () => {
        renderReader({
            dialogueIndex: 1,
            secondDialogue: jaDialogue,
            secondLang: 'ja',
        });

        await fireEvent.click(screen.getByLabelText('Open menu'));
        await fireEvent.click(screen.getByLabelText('Open history'));

        const sheet = screen.getByRole('dialog');
        expect(within(sheet).getByText('一行目。')).toHaveAttribute(
            'lang',
            'ja'
        );
        expect(within(sheet).getByText('二行目。')).toBeInTheDocument();
        expect(within(sheet).queryByText('三行目。')).not.toBeInTheDocument();
    });

    it('opens the language picker from the menu and reports the choice', async () => {
        const onSecondLanguageChange = vi.fn();
        renderReader({
            secondLanguage: 'off',
            secondLanguageChoices: [
                { locale: 'zh', available: true },
                { locale: 'ja', available: false },
            ],
            onSecondLanguageChange,
        });

        await fireEvent.click(screen.getByLabelText('Open menu'));
        const toggle = screen.getByLabelText('Reading settings');
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await fireEvent.click(toggle);
        expect(toggle).toHaveAttribute('aria-expanded', 'true');

        const picker = screen.getByRole('group', { name: 'Second language' });
        expect(
            within(picker).getByRole('button', { name: 'Off' })
        ).toHaveAttribute('aria-pressed', 'true');
        expect(
            within(picker).getByRole('button', { name: '日本語' })
        ).toBeDisabled();
        await fireEvent.click(
            within(picker).getByRole('button', { name: '中文' })
        );
        expect(onSecondLanguageChange).toHaveBeenCalledWith('zh');
    });

    it('closes the language picker when a new scene loads', async () => {
        const { rerenderAt } = renderReader({
            secondLanguage: 'off',
            secondLanguageChoices: [{ locale: 'zh', available: true }],
        });

        await fireEvent.click(screen.getByLabelText('Open menu'));
        await fireEvent.click(screen.getByLabelText('Reading settings'));
        expect(
            screen.getByRole('group', { name: 'Second language' })
        ).toBeInTheDocument();

        await rerenderAt({
            dialogue: [{ characterId: 'narrator', dialogue: 'Next scene.' }],
            dialogueIndex: 0,
        });
        expect(
            screen.queryByRole('group', { name: 'Second language' })
        ).not.toBeInTheDocument();
    });

    it('offers the furigana switch next to the language picker for Japanese', async () => {
        const onFuriganaChange = vi.fn();
        renderReader({
            secondLanguage: 'ja',
            secondLanguageChoices: [{ locale: 'ja', available: true }],
            furiganaAvailable: true,
            furigana: true,
            onFuriganaChange,
        });

        await fireEvent.click(screen.getByLabelText('Open menu'));
        await fireEvent.click(screen.getByLabelText('Reading settings'));
        const toggle = screen.getByTestId('furigana-toggle');
        expect(toggle).toHaveAttribute('aria-pressed', 'true');
        await fireEvent.click(toggle);
        expect(onFuriganaChange).toHaveBeenCalledWith(false);
    });

    it('hides the language control when no other language is offered', async () => {
        renderReader();

        await fireEvent.click(screen.getByLabelText('Open menu'));
        expect(
            screen.queryByLabelText('Second language')
        ).not.toBeInTheDocument();
    });

    describe('toast measurement edges', () => {
        const browser = window as unknown as Record<string, unknown>;
        let originalResizeObserver: unknown;
        let originalMutationObserver: unknown;
        const resizeObservers: {
            observe: ReturnType<typeof vi.fn>;
            unobserve: ReturnType<typeof vi.fn>;
            disconnect: ReturnType<typeof vi.fn>;
            callback: VoidFunction;
        }[] = [];
        const mutationObservers: {
            observe: ReturnType<typeof vi.fn>;
            disconnect: ReturnType<typeof vi.fn>;
        }[] = [];

        class TestResizeObserver {
            observe = vi.fn();
            unobserve = vi.fn();
            disconnect = vi.fn();
            callback: VoidFunction;
            constructor(callback: VoidFunction) {
                this.callback = callback;
                resizeObservers.push(this);
            }
        }
        // Native shape: MutationObserver has no unobserve.
        class TestMutationObserver {
            observe = vi.fn();
            disconnect = vi.fn();
            constructor() {
                mutationObservers.push(this);
            }
        }

        beforeEach(() => {
            originalResizeObserver = browser.ResizeObserver;
            originalMutationObserver = browser.MutationObserver;
            resizeObservers.length = 0;
            mutationObservers.length = 0;
            browser.ResizeObserver = TestResizeObserver;
            browser.MutationObserver = TestMutationObserver;
        });

        afterEach(() => {
            // A test that failed before unmounting must leave neither the
            // doubles nor its fixture DOM behind for the remaining tests.
            if (originalResizeObserver === undefined)
                delete browser.ResizeObserver;
            else browser.ResizeObserver = originalResizeObserver;
            if (originalMutationObserver === undefined)
                delete browser.MutationObserver;
            else browser.MutationObserver = originalMutationObserver;
            resizeObservers.length = 0;
            mutationObservers.length = 0;
            document.getElementById('reader-toast-anchor')?.remove();
            document.getElementById('mobile-reader-toolbar')?.remove();
        });

        /** The measurement is queued on a microtask; drain it and the
         *  resulting Svelte flush before asserting on the DOM. */
        async function settle(): Promise<void> {
            await tick();
            await Promise.resolve();
            await tick();
        }

        function placeAnchor(withToast: boolean): void {
            const anchor = document.createElement('div');
            anchor.id = 'reader-toast-anchor';
            if (withToast) {
                const toast = document.createElement('aside');
                toast.setAttribute('data-reader-toast', '');
                anchor.append(toast);
            }
            document.body.append(anchor);
        }

        function dialogueBox(): HTMLElement {
            return document.querySelector('.mobile-dialogue-box')!;
        }

        it('reserves no clearance while the toast anchor is missing', async () => {
            const rendered = renderReader({ hasActiveToast: true });
            await settle();
            // The guard nulls both measurements instead of guessing.
            expect(dialogueBox().className).not.toContain('toast-clearance');
            expect(dialogueBox().getAttribute('style') ?? '').not.toContain(
                '--toast-clearance-height'
            );
            rendered.unmount();
        });

        it('reserves no clearance while the anchor carries no toast', async () => {
            placeAnchor(false);
            const rendered = renderReader({ hasActiveToast: true });
            await settle();
            expect(dialogueBox().className).not.toContain('toast-clearance');
            rendered.unmount();
        });

        it('measures clearance without a toolbar and caps it once the toolbar exists', async () => {
            placeAnchor(true);
            const rendered = renderReader({ hasActiveToast: true });
            await settle();
            // No toolbar: the dialogue keeps its measured clearance floor
            // (vertical chrome 0 + 44px passage) and no toolbar cap exists.
            expect(dialogueBox().className).toContain('toast-clearance');
            expect(dialogueBox().getAttribute('style')).toContain(
                '--toast-clearance-height: 44px'
            );

            // Expanding the chrome mounts the toolbar and the next
            // measurement caps it (scrollHeight 0 > budget -60 floors at 44).
            await fireEvent.click(screen.getByLabelText('Open menu'));
            await settle();
            const toolbar = document.getElementById('mobile-reader-toolbar')!;
            expect(toolbar.getAttribute('style')).toContain('max-height: 44px');
            rendered.unmount();
        });

        it('coalesces observation bursts into one measurement and keeps the focused control in view', async () => {
            placeAnchor(true);
            const toolbar = document.createElement('div');
            toolbar.id = 'mobile-reader-toolbar';
            const control = document.createElement('button');
            control.type = 'button';
            control.setAttribute('aria-label', 'Toolbar control');
            toolbar.append(control);
            document.body.append(toolbar);
            const scrollIntoView = vi.fn();
            control.scrollIntoView = scrollIntoView;

            const rendered = renderReader({ hasActiveToast: true });
            // Focusing a toolbar control before the first measurement lands:
            // the applied cap change (null → capped) must keep that control
            // in view after the style is flushed.
            control.focus();
            expect(document.activeElement).toBe(control);
            await settle();
            expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });

            // A burst of observation notifications must run ONE measurement
            // pass, not one per notification: measure() reads the toast's
            // geometry exactly once per pass, so the rect-read count shows
            // how many passes the burst produced.
            const toast = document.querySelector(
                '#reader-toast-anchor [data-reader-toast]'
            ) as HTMLElement;
            const rectReads = vi.spyOn(toast, 'getBoundingClientRect');
            // Coalescing is relative, not an exact read count: compare a
            // burst against a single notification under the same conditions
            // — a burst must cost one measurement pass, not one per
            // notification, whatever a single pass spends on geometry reads.
            const readsAfter = async (notifications: number) => {
                const before = rectReads.mock.calls.length;
                resizeObservers.forEach(instance => {
                    for (let i = 0; i < notifications; i += 1)
                        instance.callback();
                });
                await settle();
                return rectReads.mock.calls.length - before;
            };
            const singleReads = await readsAfter(1);
            const burstReads = await readsAfter(2);
            expect(singleReads).toBeGreaterThan(0);
            expect(burstReads).toBe(singleReads);

            rendered.unmount();
        });
    });
});
