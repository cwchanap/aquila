// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    cleanup,
    fireEvent,
    render,
    screen,
    within,
} from '@testing-library/svelte';
import '@testing-library/jest-dom';
import { tick } from 'svelte';
import NotesContent from '../NotesContent.svelte';
import type { CharacterNotesView } from '@/lib/character-notes';
import type { MysteryNotesView } from '@/lib/mystery-notes';

const showModalDescriptor = Object.getOwnPropertyDescriptor(
    HTMLDialogElement.prototype,
    'showModal'
);
const closeDescriptor = Object.getOwnPropertyDescriptor(
    HTMLDialogElement.prototype,
    'close'
);

const characterModel: CharacterNotesView = {
    metCount: 2,
    characters: [
        {
            id: 'li_jie',
            hidden: false,
            met: true,
            nameKnown: true,
            label: 'Li Jie',
            facts: [],
            factCount: 0,
        },
        {
            id: 'quiet_girl',
            hidden: false,
            met: true,
            nameKnown: false,
            label: 'Quiet Girl',
            facts: [],
            factCount: 0,
        },
        {
            id: 'unmet_stranger',
            hidden: false,
            met: false,
            nameKnown: false,
            label: null,
            facts: [],
            factCount: 0,
        },
    ],
};

const mysteryModel: MysteryNotesView = {
    total: 2,
    mysteries: [
        {
            id: 'tunnel',
            state: 'open',
            title: 'The Endless Tunnel',
            icon: 'hourglass',
            question: 'Why does this tunnel never end?',
            clues: [
                { id: 'elapsed', text: 'Twenty minutes inside.', act: 'Act 2' },
            ],
            clueCount: 2,
        },
        { id: 'veiled', state: 'undiscovered' },
    ],
};

function renderContent(
    overrides: Record<string, unknown> = {}
): ReturnType<typeof render> {
    return render(NotesContent, {
        props: {
            locale: 'en',
            characterModel,
            mysteryModel,
            ...overrides,
        },
    });
}

describe('NotesContent', () => {
    beforeEach(() => {
        Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
            configurable: true,
            value: vi.fn(function (this: HTMLDialogElement) {
                this.setAttribute('open', '');
            }),
        });
        Object.defineProperty(HTMLDialogElement.prototype, 'close', {
            configurable: true,
            value: vi.fn(function (this: HTMLDialogElement) {
                this.removeAttribute('open');
            }),
        });
    });
    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
        if (showModalDescriptor)
            Object.defineProperty(
                HTMLDialogElement.prototype,
                'showModal',
                showModalDescriptor
            );
        else
            delete (HTMLDialogElement.prototype as Partial<HTMLDialogElement>)
                .showModal;
        if (closeDescriptor)
            Object.defineProperty(
                HTMLDialogElement.prototype,
                'close',
                closeDescriptor
            );
        else
            delete (HTMLDialogElement.prototype as Partial<HTMLDialogElement>)
                .close;
    });

    it('renders a Notes tablist with Characters active by default', () => {
        renderContent();
        const tablist = screen.getByRole('tablist', { name: 'Notes' });
        const charactersTab = within(tablist).getByRole('tab', {
            name: 'Characters',
        });
        const mysteriesTab = within(tablist).getByRole('tab', {
            name: 'Mysteries',
        });
        expect(charactersTab).toHaveAttribute('aria-selected', 'true');
        expect(mysteriesTab).toHaveAttribute('aria-selected', 'false');
        expect(
            screen.getByRole('tabpanel', { name: 'Characters' })
        ).toBeInTheDocument();
        expect(
            screen.queryByRole('tabpanel', { name: 'Mysteries' })
        ).not.toBeInTheDocument();
    });

    it('hides the Mysteries tab and forces Characters when the story has none', () => {
        renderContent({
            mysteryModel: { total: 0, mysteries: [] },
            tab: 'mysteries',
        });
        expect(
            screen.queryByRole('tab', { name: 'Mysteries' })
        ).not.toBeInTheDocument();
        expect(
            screen.getByRole('tabpanel', { name: 'Characters' })
        ).toBeInTheDocument();
        expect(
            screen.queryByRole('tabpanel', { name: 'Mysteries' })
        ).not.toBeInTheDocument();
    });

    it('opens on the Mysteries tab for the ?tab=mysteries deep link', () => {
        renderContent({ tab: 'mysteries' });
        const tablist = screen.getByRole('tablist', { name: 'Notes' });
        expect(
            within(tablist).getByRole('tab', { name: 'Mysteries' })
        ).toHaveAttribute('aria-selected', 'true');
        expect(
            screen.queryByRole('tabpanel', { name: 'Characters' })
        ).not.toBeInTheDocument();
        expect(
            screen.getByRole('tabpanel', { name: 'Mysteries' })
        ).toBeInTheDocument();
    });

    it('only links the active tab to its rendered panel', async () => {
        renderContent();
        const charactersTab = screen.getByRole('tab', { name: 'Characters' });
        const mysteriesTab = screen.getByRole('tab', { name: 'Mysteries' });
        expect(charactersTab).toHaveAttribute(
            'aria-controls',
            'notes-panel-characters'
        );
        expect(mysteriesTab).not.toHaveAttribute('aria-controls');

        await fireEvent.click(mysteriesTab);
        expect(charactersTab).not.toHaveAttribute('aria-controls');
        expect(mysteriesTab).toHaveAttribute(
            'aria-controls',
            'notes-panel-mysteries'
        );
    });

    it('switches panels on tab clicks without re-rendering the other view', async () => {
        const { container } = renderContent();
        await fireEvent.click(screen.getByRole('tab', { name: 'Mysteries' }));
        expect(
            screen.queryByRole('tabpanel', { name: 'Characters' })
        ).not.toBeInTheDocument();
        expect(
            screen.getByRole('tabpanel', { name: 'Mysteries' })
        ).toBeInTheDocument();
        expect(container.textContent).toContain('The Endless Tunnel');
        await fireEvent.click(screen.getByRole('tab', { name: 'Characters' }));
        expect(
            screen.getByRole('tabpanel', { name: 'Characters' })
        ).toBeInTheDocument();
        expect(
            screen.queryByRole('tabpanel', { name: 'Mysteries' })
        ).not.toBeInTheDocument();
    });

    it('applies a one-shot target then lets the user choose freely', async () => {
        const { rerender } = renderContent({
            target: { kind: 'characters', id: 'quiet_girl' },
        });
        expect(
            screen.getByRole('button', { name: /Quiet Girl/ })
        ).toHaveAttribute('aria-pressed', 'true');
        // The target is not a permanent pin: an ordinary click wins.
        await fireEvent.click(screen.getByRole('button', { name: /Li Jie/ }));
        expect(screen.getByRole('button', { name: /Li Jie/ })).toHaveAttribute(
            'aria-pressed',
            'true'
        );
        // A new target object is a new request and applies again.
        await rerender({
            locale: 'en',
            characterModel,
            mysteryModel,
            target: { kind: 'characters', id: 'quiet_girl' },
        });
        expect(
            screen.getByRole('button', { name: /Quiet Girl/ })
        ).toHaveAttribute('aria-pressed', 'true');
    });

    it('switches to the Mysteries tab for a mysteries target', () => {
        renderContent({ target: { kind: 'mysteries', id: 'tunnel' } });
        expect(
            screen.getByRole('tabpanel', { name: 'Mysteries' })
        ).toBeInTheDocument();
        expect(
            screen.getByRole('button', { name: /The Endless Tunnel/ })
        ).toHaveAttribute('aria-pressed', 'true');
    });

    it('ignores targets for items that are not reached', () => {
        renderContent({
            target: { kind: 'characters', id: 'unmet_stranger' },
        });
        // Auto-selected first met character stays, unmet target never selects.
        expect(screen.getByRole('button', { name: /Li Jie/ })).toHaveAttribute(
            'aria-pressed',
            'true'
        );
        expect(
            screen.queryByRole('button', { name: /Quiet Girl/ })
        ).toHaveAttribute('aria-pressed', 'false');
    });

    it('rejects an undiscovered target outright: no tab switch, no selection', () => {
        renderContent({ target: { kind: 'mysteries', id: 'veiled' } });
        // An unavailable target does nothing: the host stays on Characters
        // instead of switching over and auto-opening another detail.
        expect(
            screen.getByRole('tabpanel', { name: 'Characters' })
        ).toBeInTheDocument();
        expect(
            screen.queryByRole('tabpanel', { name: 'Mysteries' })
        ).not.toBeInTheDocument();
        expect(
            screen.queryByRole('button', { name: /The Endless Tunnel/ })
        ).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Li Jie/ })).toHaveAttribute(
            'aria-pressed',
            'true'
        );
    });

    it('consumes a target once: leaving and re-entering its tab does not replay it', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        renderContent({ target: { kind: 'mysteries', id: 'tunnel' } });
        await tick();
        expect(
            screen.getByRole('dialog', { name: /The Endless Tunnel/ })
        ).toBeInTheDocument();
        await fireEvent.click(screen.getByRole('tab', { name: 'Characters' }));
        await tick();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        await fireEvent.click(screen.getByRole('tab', { name: 'Mysteries' }));
        await tick();
        // The consumed request is not replayed on remount.
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('reports auto-selected desktop details as opened per tab', async () => {
        const onOpened = vi.fn();
        renderContent({ onOpened });
        await tick();
        // Desktop auto-selects the first met character on the Characters tab.
        expect(onOpened).toHaveBeenCalledWith('characters', 'li_jie');
        onOpened.mockClear();
        await fireEvent.click(screen.getByRole('tab', { name: 'Mysteries' }));
        await tick();
        // Tab switch auto-selects the first discovered mystery on desktop.
        expect(onOpened).toHaveBeenCalledWith('mysteries', 'tunnel');
        expect(onOpened).toHaveBeenCalledTimes(1);
    });

    it('reports only the visible phone dialog as opened', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        const onOpened = vi.fn();
        renderContent({ onOpened });
        await tick();
        // Phone grid alone never counts as opened.
        expect(onOpened).not.toHaveBeenCalled();
        await fireEvent.click(
            screen.getByRole('button', { name: /Quiet Girl/ })
        );
        await tick();
        expect(onOpened).toHaveBeenCalledWith('characters', 'quiet_girl');
        const dialog = screen.getByRole('dialog', { name: 'Quiet Girl' });
        await fireEvent.click(
            within(dialog).getByRole('button', { name: 'Back' })
        );
        await tick();
        onOpened.mockClear();
        // Re-opening the same detail re-fires.
        await fireEvent.click(
            screen.getByRole('button', { name: /Quiet Girl/ })
        );
        await tick();
        expect(onOpened).toHaveBeenCalledTimes(1);
        expect(onOpened).toHaveBeenCalledWith('characters', 'quiet_girl');
    });

    it('never reports undiscovered mysteries as opened on desktop', async () => {
        const onOpened = vi.fn();
        renderContent({
            mysteryModel: {
                total: 1,
                mysteries: [{ id: 'veiled', state: 'undiscovered' }],
            },
            tab: 'mysteries',
            onOpened,
        });
        await tick();
        expect(onOpened).not.toHaveBeenCalled();
    });

    it('picks up isNew registered after mount and drops it when removed', async () => {
        const { rerender } = renderContent();
        expect(
            screen.getByRole('button', { name: /Quiet Girl/ })
        ).not.toHaveTextContent('New');
        const isNew = vi.fn(
            (kind: string, id: string) =>
                kind === 'characters' && id === 'quiet_girl'
        );
        await rerender({
            locale: 'en',
            characterModel,
            mysteryModel,
            isNew,
        });
        expect(
            screen.getByRole('button', { name: /Quiet Girl/ })
        ).toHaveTextContent('New');
        await rerender({
            locale: 'en',
            characterModel,
            mysteryModel,
            isNew: undefined,
        });
        expect(
            screen.getByRole('button', { name: /Quiet Girl/ })
        ).not.toHaveTextContent('New');
    });

    it('renders New tags from the isNew prop per row', async () => {
        const isNew = vi.fn(
            (kind: string, id: string) =>
                (kind === 'characters' && id === 'quiet_girl') ||
                (kind === 'mysteries' && id === 'tunnel')
        );
        renderContent({ isNew });
        expect(
            screen.getByRole('button', { name: /Quiet Girl/ })
        ).toHaveTextContent('New');
        expect(
            screen.getByRole('button', { name: /Li Jie/ })
        ).not.toHaveTextContent('New');
        await fireEvent.click(screen.getByRole('tab', { name: 'Mysteries' }));
        expect(
            screen.getByRole('button', { name: /The Endless Tunnel/ })
        ).toHaveTextContent('New');
    });

    it('forwards per-fact and per-clue New predicates to the detail views', async () => {
        const withEntries = {
            characters: characterModel.characters.map(character =>
                character.id === 'quiet_girl'
                    ? {
                          ...character,
                          facts: [
                              {
                                  id: 'sketchbook',
                                  text: 'Keeps drawing spirals.',
                                  act: 'Act 2',
                              },
                          ],
                          factCount: 1,
                      }
                    : character
            ),
            metCount: characterModel.metCount,
        };
        renderContent({
            characterModel: withEntries,
            isNewFact: (characterId: string, factId: string) =>
                characterId === 'quiet_girl' && factId === 'sketchbook',
            isNewClue: (mysteryId: string, clueId: string) =>
                mysteryId === 'tunnel' && clueId === 'elapsed',
        });
        // The desktop characters detail shows the first met character until
        // a row is selected: select Quiet Girl, whose reached unopened fact
        // renders the localized tag.
        await fireEvent.click(
            screen.getByRole('button', { name: /Quiet Girl/ })
        );
        expect(
            screen.getByText('Keeps drawing spirals.').closest('li')!
        ).toHaveTextContent('New');
        await fireEvent.click(screen.getByRole('tab', { name: 'Mysteries' }));
        expect(
            screen.getByText('Twenty minutes inside.').closest('li')!
        ).toHaveTextContent('New');
    });

    it('implements the tablist pattern: single tabstop and arrow-key selection', async () => {
        renderContent();
        const charactersTab = screen.getByRole('tab', {
            name: 'Characters',
        });
        const mysteriesTab = screen.getByRole('tab', { name: 'Mysteries' });
        // Roving tabindex: only the active tab is in the tab order.
        expect(charactersTab).toHaveAttribute('tabindex', '0');
        expect(mysteriesTab).toHaveAttribute('tabindex', '-1');
        await fireEvent.click(mysteriesTab);
        expect(charactersTab).toHaveAttribute('tabindex', '-1');
        expect(mysteriesTab).toHaveAttribute('tabindex', '0');

        // Arrow keys select the other tab and move focus onto it: the
        // handler lives on each tab, where roving focus sits.
        mysteriesTab.focus();
        await fireEvent.keyDown(mysteriesTab, { key: 'ArrowRight' });
        expect(charactersTab).toHaveAttribute('aria-selected', 'true');
        await tick();
        expect(document.activeElement).toBe(charactersTab);
        await fireEvent.keyDown(charactersTab, { key: 'ArrowLeft' });
        expect(mysteriesTab).toHaveAttribute('aria-selected', 'true');
        await tick();
        expect(document.activeElement).toBe(mysteriesTab);
    });

    it('forwards the phone detail open state of the active view', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        const onMobileDetailChange = vi.fn();
        renderContent({ onMobileDetailChange });
        await fireEvent.click(
            screen.getByRole('button', { name: /Quiet Girl/ })
        );
        const dialog = screen.getByRole('dialog', { name: 'Quiet Girl' });
        await fireEvent.click(
            within(dialog).getByRole('button', { name: 'Back' })
        );
        expect(onMobileDetailChange.mock.calls).toEqual([[true], [false]]);
    });
});
