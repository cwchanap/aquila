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
import { loadStoryNotes } from '@aquila/stories/async';
import { getTranslations } from '@aquila/stories/translations';
import type { MysteryNotesView } from '@/lib/mystery-notes';
import { selectMysteryNotes } from '@/lib/mystery-notes';
import Mysteries from '../Mysteries.svelte';

const showModalDescriptor = Object.getOwnPropertyDescriptor(
    HTMLDialogElement.prototype,
    'showModal'
);
const closeDescriptor = Object.getOwnPropertyDescriptor(
    HTMLDialogElement.prototype,
    'close'
);

async function pilotModel(
    dialogueIndex: number,
    locale: 'en' | 'zh' = 'en'
): Promise<MysteryNotesView> {
    const { notes, flow } = await loadStoryNotes('train_adventure');
    return selectMysteryNotes({
        notes,
        flow,
        progress: {
            sceneId: dialogueIndex > 0 ? 'act2' : 'act1',
            dialogueIndex,
            visited: dialogueIndex > 0 ? ['act1', 'act2'] : ['act1'],
            endings: [],
        },
        locale,
        t: getTranslations(locale),
    });
}

/** Synthetic solved card: the real pilot never authors an answer. */
const solvedModel: MysteryNotesView = {
    total: 1,
    mysteries: [
        {
            id: 'mirror',
            state: 'solved',
            title: 'Mirror Mystery',
            icon: 'moon',
            question: 'Who broke the mirror?',
            clues: [{ id: 'shard', text: 'A glass shard.', act: 'Act 1' }],
            // One authored clue stays unreached even in the solved state.
            clueCount: 2,
            answer: 'The sister did it.',
            answerAct: 'Act 3',
        },
    ],
};

function renderMysteries(
    model: MysteryNotesView,
    overrides: Record<string, unknown> = {}
): ReturnType<typeof render> {
    return render(Mysteries, {
        props: { model, locale: 'en', ...overrides },
    });
}

describe('Mysteries', () => {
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

    it('renders undiscovered mysteries as anonymous dashed slots', async () => {
        const { container } = renderMysteries(await pilotModel(0));
        const region = screen.getByRole('region', { name: 'Mysteries' });
        expect(
            within(region).getByText('Mysteries found: 0')
        ).toBeInTheDocument();
        // Every authored pilot mystery renders as an anonymous slot.
        expect(
            await screen.findAllByRole('img', { name: 'Undiscovered mystery' })
        ).toHaveLength(4);
        // No discovered content anywhere in the DOM.
        expect(container.textContent).not.toContain('Endless Tunnel');
        expect(container.textContent).not.toContain('tunnel never end');
        expect(container.textContent).not.toContain('Sketchbook Totem');
        expect(container.textContent).not.toContain('Two Violet Moons');
        expect(container.textContent).not.toContain('Jakkai');
        expect(container.querySelector('.mystery-icon')).toBeNull();
    });

    it('shows the discovered pilot with clue pips and the desktop detail', async () => {
        const { container } = renderMysteries(await pilotModel(24));
        expect(screen.getByText('Mysteries found: 1')).toBeInTheDocument();
        const row = screen.getByRole('button', {
            name: /The Endless Tunnel/,
        });
        expect(row).toHaveAttribute('aria-pressed', 'true');
        // Both authored clues are reached: two filled pips, no locked slot.
        expect(container.querySelectorAll('.pip')).toHaveLength(2);
        expect(container.querySelectorAll('.pip:not(.filled)')).toHaveLength(0);
        const detail = screen.getByText('Why does this tunnel never end?');
        expect(detail).toBeInTheDocument();
        expect(
            screen.getByText(/has been inside a tunnel/)
        ).toBeInTheDocument();
        expect(screen.getAllByText('Act 2').length).toBeGreaterThan(0);
        expect(
            screen.queryByRole('listitem', { name: 'Locked note' })
        ).not.toBeInTheDocument();
        // Open mystery: the answer stays locked and no answer text exists.
        expect(
            screen.getByRole('heading', { name: 'Answer' })
        ).toBeInTheDocument();
        expect(screen.getByText('Not yet revealed')).toBeInTheDocument();
        expect(container.textContent).not.toContain('The sister did it');
    });

    it('renders locked placeholders only for unreached clues', async () => {
        const { container } = renderMysteries(await pilotModel(20));
        expect(
            screen.getByText(/has been inside a tunnel/)
        ).toBeInTheDocument();
        expect(container.textContent).not.toContain('None of the passengers');
        expect(
            screen.getByRole('listitem', { name: 'Locked note' })
        ).toBeInTheDocument();
        expect(container.querySelectorAll('.pip')).toHaveLength(2);
        expect(container.querySelectorAll('.pip:not(.filled)')).toHaveLength(1);
    });

    it('shows the solved answer only for the solved state', () => {
        const { container } = renderMysteries(solvedModel);
        const row = screen.getByRole('button', { name: /Mirror Mystery/ });
        expect(row).toHaveTextContent('Solved');
        // The authored-but-unreached clue stays a locked slot even when solved.
        expect(container.querySelectorAll('.pip')).toHaveLength(2);
        expect(container.querySelectorAll('.pip:not(.filled)')).toHaveLength(1);
        expect(
            screen.getByRole('listitem', { name: 'Locked note' })
        ).toBeInTheDocument();
        expect(screen.getByText('The sister did it.')).toBeInTheDocument();
        expect(screen.getByText('Act 3')).toBeInTheDocument();
        expect(screen.queryByText('Not yet revealed')).not.toBeInTheDocument();
        expect(container.textContent).not.toContain('Not yet revealed');
    });

    it('auto-selects the first discovered mystery on desktop and reports it opened', async () => {
        const onOpened = vi.fn();
        renderMysteries(await pilotModel(24), { onOpened });
        await tick();
        expect(onOpened).toHaveBeenCalledTimes(1);
        expect(onOpened).toHaveBeenCalledWith('long_tunnel');
    });

    it('does not count the phone grid as opened until the dialog shows', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        const onOpened = vi.fn();
        renderMysteries(await pilotModel(24), { onOpened });
        await tick();
        expect(onOpened).not.toHaveBeenCalled();
        await fireEvent.click(
            screen.getByRole('button', { name: /The Endless Tunnel/ })
        );
        await tick();
        expect(onOpened).toHaveBeenCalledWith('long_tunnel');
    });

    it('opens the full-screen phone detail and restores focus to the tapped tile', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        renderMysteries(await pilotModel(24));
        const tile = screen.getByRole('button', {
            name: /The Endless Tunnel/,
        });
        await fireEvent.click(tile);
        const dialog = screen.getByRole('dialog', {
            name: 'The Endless Tunnel',
        });
        expect(dialog).toHaveAttribute('aria-modal', 'true');
        const back = within(dialog).getByRole('button', { name: 'Back' });
        expect(back).toHaveFocus();
        await fireEvent.click(back);
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(tile).toHaveFocus();
    });

    it('restores focus to the tile resolved by id after a programmatic phone target', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        renderMysteries(await pilotModel(24), {
            target: { id: 'long_tunnel' },
        });
        // No click happened: the dialog still opens with the selected detail.
        const dialog = screen.getByRole('dialog', {
            name: 'The Endless Tunnel',
        });
        expect(
            within(dialog).getByText('Why does this tunnel never end?')
        ).toBeInTheDocument();
        await fireEvent.click(
            within(dialog).getByRole('button', { name: 'Back' })
        );
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(
            screen.getByRole('button', { name: /The Endless Tunnel/ })
        ).toHaveFocus();
    });

    it('does not re-fire onOpened when a fresh model object carries the same visible id', async () => {
        const onOpened = vi.fn();
        const { rerender } = renderMysteries(solvedModel, { onOpened });
        await tick();
        expect(onOpened).toHaveBeenCalledTimes(1);
        expect(onOpened).toHaveBeenCalledWith('mirror');
        // Same visible id, brand-new object identity: no second emission.
        const fresh = {
            total: 1,
            mysteries: [{ ...solvedModel.mysteries[0] }],
        };
        await rerender({ model: fresh, locale: 'en', onOpened });
        await tick();
        expect(onOpened).toHaveBeenCalledTimes(1);
    });

    it('re-fires onOpened when the phone detail is closed and reopened', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        const onOpened = vi.fn();
        renderMysteries(await pilotModel(24), { onOpened });
        await tick();
        const tile = screen.getByRole('button', {
            name: /The Endless Tunnel/,
        });
        await fireEvent.click(tile);
        await tick();
        expect(onOpened).toHaveBeenCalledTimes(1);
        await fireEvent.click(
            within(screen.getByRole('dialog')).getByRole('button', {
                name: 'Back',
            })
        );
        await tick();
        await fireEvent.click(tile);
        await tick();
        expect(onOpened).toHaveBeenCalledTimes(2);
    });

    it('restores focus to the selected tile after a programmatic open even when a tab-like control was focused', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        const tabLike = document.createElement('button');
        tabLike.id = 'notes-tab-mysteries';
        document.body.append(tabLike);
        tabLike.focus();
        renderMysteries(await pilotModel(24), {
            target: { id: 'long_tunnel' },
        });
        const dialog = screen.getByRole('dialog', {
            name: 'The Endless Tunnel',
        });
        await fireEvent.click(
            within(dialog).getByRole('button', { name: 'Back' })
        );
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        // Back returns to the selected tile, not to whatever was focused
        // before the programmatic open.
        expect(document.activeElement).toBe(
            screen.getByRole('button', { name: /The Endless Tunnel/ })
        );
        tabLike.remove();
    });

    it('selects a desktop target inline without a dialog', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: false }));
        const model = await pilotModel(20);
        const { container } = renderMysteries(model, {
            target: { id: 'long_tunnel' },
        });
        expect(
            screen.getByRole('button', { name: /The Endless Tunnel/ })
        ).toHaveAttribute('aria-pressed', 'true');
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(
            screen.queryByText('None of the passengers')
        ).not.toBeInTheDocument();
        expect(container.querySelectorAll('.pip:not(.filled)')).toHaveLength(1);
    });

    it('ignores targets for undiscovered mysteries', async () => {
        renderMysteries(await pilotModel(0), {
            target: { id: 'long_tunnel' },
        });
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.getByText('Select a mystery')).toBeInTheDocument();
    });

    it('renders localized rail copy in zh', async () => {
        renderMysteries(await pilotModel(24, 'zh'), { locale: 'zh' });
        expect(screen.getByText('已發現謎團：1')).toBeInTheDocument();
        expect(screen.getAllByText('無盡隧道').length).toBeGreaterThan(0);
        expect(
            screen.getByText('為甚麼這段隧道沒有盡頭？')
        ).toBeInTheDocument();
        expect(screen.getByText('尚未揭曉')).toBeInTheDocument();
    });

    it('renders the station mystery in ja from its Act 3 sign-line open', async () => {
        const { notes, flow } = await loadStoryNotes('train_adventure');
        const model = selectMysteryNotes({
            notes,
            flow,
            progress: {
                sceneId: 'act3',
                dialogueIndex: 30,
                visited: ['act1', 'act2', 'act3'],
                endings: [],
            },
            locale: 'ja',
            t: getTranslations('ja'),
        });
        renderMysteries(model, { locale: 'ja' });
        // All four mysteries are discovered here; the sign line (act3 entry
        // 30) opened the station question-only, the platform clues sit
        // further down the act.
        expect(screen.getByText('見つけた謎：4')).toBeInTheDocument();
        const stationRow = screen.getByRole('button', { name: /「寂海」駅/ });
        await fireEvent.click(stationRow);
        expect(
            screen.getByText(
                '「寂海」という名の駅は、いったいどんな場所なのか？'
            )
        ).toBeInTheDocument();
        // Only the open event is reached: both authored clues stay locked.
        expect(
            screen.getAllByRole('listitem', { name: '未解放のノート' })
        ).toHaveLength(2);
        expect(screen.getByText('まだ明かされていない')).toBeInTheDocument();
    });

    it('notifies the host when the phone detail opens and closes', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        const onMobileDetailChange = vi.fn();
        renderMysteries(await pilotModel(24), { onMobileDetailChange });
        await fireEvent.click(
            screen.getByRole('button', { name: /The Endless Tunnel/ })
        );
        const dialog = screen.getByRole('dialog');
        await fireEvent.click(
            within(dialog).getByRole('button', { name: 'Back' })
        );
        expect(onMobileDetailChange.mock.calls).toEqual([[true], [false]]);
    });
});
