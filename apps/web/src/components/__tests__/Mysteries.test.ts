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
    locale: 'en' | 'zh' | 'ja' = 'en',
    sceneId: 'act1' | 'act2' | 'act3' = dialogueIndex > 0 ? 'act2' : 'act1'
): Promise<MysteryNotesView> {
    const { notes, flow } = await loadStoryNotes('train_adventure');
    return selectMysteryNotes({
        notes,
        flow,
        progress: {
            sceneId,
            dialogueIndex,
            visited:
                sceneId === 'act1'
                    ? ['act1']
                    : sceneId === 'act2'
                      ? ['act1', 'act2']
                      : ['act1', 'act2', 'act3'],
            endings: [],
        },
        locale,
        t: getTranslations(locale),
    });
}

function accessibleLabels(container: HTMLElement): string {
    return Array.from(
        container.querySelectorAll('[aria-label], [title], [alt]'),
        element =>
            ['aria-label', 'title', 'alt']
                .map(attribute => element.getAttribute(attribute))
                .filter(Boolean)
                .join(' ')
    ).join(' ');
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
        // Every authored pilot mystery renders as a visible anonymous slot.
        const slots = await screen.findAllByRole('img', {
            name: 'Undiscovered mystery',
        });
        expect(slots).toHaveLength(4);
        for (const slot of slots) expect(slot).toBeVisible();
        // No title, question, clue, answer, canonical name, or icon leaks.
        for (const secret of [
            'The Endless Tunnel',
            'Why does this tunnel never end?',
            'The train has been inside a tunnel that normally takes five minutes for twenty minutes.',
            'One passenger\'s phone shows "No Service" with no signal at all.',
            'The Sketchbook Totem',
            'What is the strange totem the Quiet Girl keeps drawing?',
            'The sketchbook page shows neither a person nor a landscape, but a strange totem of complex spirals, sharp angles and twisted lines.',
            "The totem's lines interweave into an unsettling symmetry, like some ancient symbol — or a language that should not exist in this world.",
            'Shimizu Emi',
            'The Two Violet Moons',
            'Why are there two moons in the sky?',
            'Two violet crescent moons hang in the sky, one large and one small; between them, unfamiliar stars are set in a strange pattern, slowly turning.',
            'The "Jakkai" Station',
            'What kind of place is the station called "Jakkai"?',
            'Everyone held their breath waiting for an announcement — only a deathly silence came.',
            'Beyond the platform lay bottomless darkness: no lights, and no figures at all.',
        ]) {
            expect(container.textContent).not.toContain(secret);
            expect(accessibleLabels(container)).not.toContain(secret);
        }
        expect(screen.queryByText('Not yet revealed')).not.toBeInTheDocument();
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
        expect(
            screen.getByText(
                'One passenger\'s phone shows "No Service" with no signal at all.'
            )
        ).toBeVisible();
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
        expect(container.textContent).not.toContain(
            'One passenger\'s phone shows "No Service" with no signal at all.'
        );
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
        const answer = screen.getByText('The sister did it.');
        expect(answer.parentElement).toHaveClass('answer-solved');
        expect(screen.getByText('Act 3')).toBeInTheDocument();
        expect(screen.getByText('1 / 2')).toBeVisible();
        expect(container.querySelectorAll('.clues li.locked')).toHaveLength(1);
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
            screen.queryByText(
                'One passenger\'s phone shows "No Service" with no signal at all.'
            )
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
        expect(
            screen.getByText('一名乘客的手機完全沒有訊號，顯示「沒有服務」。')
        ).toBeVisible();
        expect(screen.getByText('尚未揭曉')).toBeInTheDocument();
    });

    it('renders the reached spiral clue in zh without future evidence or a canonical name', async () => {
        const { container } = renderMysteries(await pilotModel(52, 'zh'), {
            locale: 'zh',
        });
        await fireEvent.click(
            screen.getByRole('button', { name: /素描本上的奇異圖騰/ })
        );
        expect(
            screen.getByText('那位文靜少女不停畫出的奇異圖騰，究竟是甚麼？')
        ).toBeVisible();
        expect(
            screen.getByText(
                '素描本上的圖案不是人物，也不是風景，而是由複雜螺旋、尖銳稜角與扭曲線條構成的奇異圖騰。'
            )
        ).toBeVisible();
        expect(container.textContent).not.toContain(
            '圖騰的線條相互纏繞交織，形成令人不安的對稱，像古老的符號，又像不應存在於這個世界的語言。'
        );
        expect(container.textContent).not.toContain('清水恵美');
        expect(accessibleLabels(container)).not.toContain('清水恵美');
    });

    it('renders every real pilot clue in each locale once reached', async () => {
        const { notes } = await loadStoryNotes('train_adventure');
        const reveals = [
            {
                sceneId: 'act2' as const,
                index: 24,
                mysteryId: 'long_tunnel',
                clues: ['elapsed_time', 'no_signal'],
            },
            {
                sceneId: 'act2' as const,
                index: 53,
                mysteryId: 'sketchbook_spiral',
                clues: ['strange_totem', 'unsettling_symmetry'],
            },
            {
                sceneId: 'act3' as const,
                index: 5,
                mysteryId: 'two_moons',
                clues: ['twin_crescents'],
            },
            {
                sceneId: 'act3' as const,
                index: 34,
                mysteryId: 'deserted_station',
                clues: ['dead_silence', 'no_lights_no_people'],
            },
        ];

        let rendered = false;
        for (const locale of ['en', 'zh', 'ja'] as const) {
            for (const reveal of reveals) {
                if (rendered) cleanup();
                const model = await pilotModel(
                    reveal.index,
                    locale,
                    reveal.sceneId
                );
                renderMysteries(model, { locale });
                const source = notes.mysteries.find(
                    mystery => mystery.id === reveal.mysteryId
                );
                if (!source) throw new Error('compiled pilot mystery missing');
                await fireEvent.click(
                    screen.getByRole('button', {
                        name: source.title[locale],
                    })
                );
                for (const id of reveal.clues) {
                    const clue = source.clues.find(item => item.id === id);
                    if (!clue) throw new Error(`compiled clue ${id} missing`);
                    expect(screen.getByText(clue.text[locale])).toBeVisible();
                }
                expect(
                    screen.getByText(getTranslations(locale).notes.answerLocked)
                ).toBeVisible();
                rendered = true;
            }
        }
    });

    it('keeps the unreached Japanese station anonymous at the two-moons boundary', async () => {
        const { notes } = await loadStoryNotes('train_adventure');
        const station = notes.mysteries.find(
            mystery => mystery.id === 'deserted_station'
        );
        const moons = notes.mysteries.find(
            mystery => mystery.id === 'two_moons'
        );
        const character = notes.characters.find(
            item => item.id === 'shimizu_emi'
        );
        if (!station || !moons || !character)
            throw new Error('compiled Japanese pilot data missing');

        const model = await pilotModel(5, 'ja', 'act3');
        expect(
            model.mysteries.find(mystery => mystery.id === station.id)
        ).toEqual({ id: station.id, state: 'undiscovered' });
        const { container } = renderMysteries(model, { locale: 'ja' });
        const region = screen.getByRole('region', {
            name: getTranslations('ja').notes.mysteriesTab,
        });
        const rail = region.querySelector<HTMLElement>('.rail');
        if (!rail) throw new Error('Japanese mystery rail missing');

        const slots = within(rail).getAllByRole('img', {
            name: getTranslations('ja').notes.unknownMystery,
        });
        expect(slots).toHaveLength(1);
        expect(slots[0]).toBeVisible();
        expect(slots[0].textContent).toBe(
            getTranslations('ja').notes.unmetLabel
        );
        expect(
            within(rail).getByRole('button', {
                name: moons.title.ja,
            })
        ).toBeVisible();
        expect(
            rail.querySelector(`.mystery-icon .lucide-${moons.icon}`)
        ).not.toBeNull();

        const secrets = [
            station.title.ja,
            station.question.ja,
            ...station.clues.map(clue => clue.text.ja),
            character.name.ja,
        ];
        for (const secret of secrets) {
            expect(container.textContent).not.toContain(secret);
            expect(accessibleLabels(container)).not.toContain(secret);
            expect(rail.textContent).not.toContain(secret);
            expect(accessibleLabels(rail)).not.toContain(secret);
        }
        expect(
            rail.querySelector(`.mystery-icon .lucide-${station.icon}`)
        ).toBeNull();
        expect(station.answer).toBeUndefined();
        expect(container.textContent).not.toContain(
            getTranslations('ja').notes.solved
        );
    });

    it('renders each Japanese station clue only at its own Act 3 boundary', async () => {
        const renderStationAt = async (index: number) => {
            const rendered = renderMysteries(
                await pilotModel(index, 'ja', 'act3'),
                { locale: 'ja' }
            );
            await fireEvent.click(
                screen.getByRole('button', { name: /「寂海」駅/ })
            );
            return rendered.container;
        };
        const silence =
            'みなが息をひそめて放送を待っていたが、聞こえてきたのは死んだような静けさだけだった。';
        const noLights =
            'ホームの外には底知れない闇が広がり、明かりも、人の姿もない。';
        const canonicalName = '清水恵美';

        let container = await renderStationAt(30);
        // The sign has opened the mystery, but neither later clue nor the
        // canonical name enters DOM text or accessible labels yet.
        expect(screen.getByText('見つけた謎：4')).toBeInTheDocument();
        expect(
            screen.getByText(
                '「寂海」という名の駅は、いったいどんな場所なのか？'
            )
        ).toBeVisible();
        expect(
            screen.getAllByRole('listitem', { name: '未解放のノート' })
        ).toHaveLength(2);
        expect(screen.getByText('まだ明かされていない')).toBeInTheDocument();
        for (const secret of [silence, noLights, canonicalName]) {
            expect(container.textContent).not.toContain(secret);
            expect(accessibleLabels(container)).not.toContain(secret);
        }

        cleanup();
        container = await renderStationAt(32);
        expect(screen.getByText(silence)).toBeVisible();
        expect(container.textContent).not.toContain(noLights);
        expect(accessibleLabels(container)).not.toContain(noLights);
        expect(
            screen.getAllByRole('listitem', { name: '未解放のノート' })
        ).toHaveLength(1);

        cleanup();
        container = await renderStationAt(34);
        expect(screen.getByText(silence)).toBeVisible();
        expect(screen.getByText(noLights)).toBeVisible();
        expect(
            screen.queryByRole('listitem', { name: '未解放のノート' })
        ).not.toBeInTheDocument();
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

    it('closes the phone detail on the dialog cancel event and restores the selected tile', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        const onMobileDetailChange = vi.fn();
        renderMysteries(await pilotModel(24), { onMobileDetailChange });
        const tile = screen.getByRole('button', {
            name: /The Endless Tunnel/,
        });
        await fireEvent.click(tile);
        const dialog = screen.getByRole('dialog');
        // The dialog's cancel event (Back key, Escape, OS back) must be
        // swallowed locally: it closes the detail without re-opening the
        // host's own dismissers behind it.
        const cancel = new Event('cancel', { cancelable: true });
        const preventDefault = vi.spyOn(cancel, 'preventDefault');
        const stopPropagation = vi.spyOn(cancel, 'stopPropagation');
        try {
            dialog.dispatchEvent(cancel);
            expect(preventDefault).toHaveBeenCalledOnce();
            expect(stopPropagation).toHaveBeenCalledOnce();
            expect(cancel.defaultPrevented).toBe(true);
            await tick();
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
            expect(onMobileDetailChange).toHaveBeenLastCalledWith(false);
            // Focus lands on the still-pressed tile, resolved after the
            // dialog has left the DOM.
            expect(tile).toHaveAttribute('aria-pressed', 'true');
            expect(document.activeElement).toBe(tile);
        } finally {
            // Failure-safe: the cancel spies restore even when an assertion
            // above throws.
            preventDefault.mockRestore();
            stopPropagation.mockRestore();
        }
    });

    it('degrades the open phone dialog to the anonymous placeholder when every mystery relocks', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        const rendered = renderMysteries(await pilotModel(24));
        await fireEvent.click(
            screen.getByRole('button', { name: /The Endless Tunnel/ })
        );
        expect(screen.getByRole('dialog')).toBeInTheDocument();
        // A fresh model where nothing is discovered (progress reset) must
        // not leak the locked mystery's title through the still-open dialog.
        await rendered.rerender({ model: await pilotModel(0), locale: 'en' });
        const dialog = screen.getByRole('dialog');
        expect(dialog).toHaveAttribute('aria-label', 'Undiscovered mystery');
        expect(
            within(dialog).getByText('Select a mystery')
        ).toBeInTheDocument();
        expect(
            within(dialog).queryByText(/Endless Tunnel/)
        ).not.toBeInTheDocument();
    });

    it('marks reached unopened clues New in the detail until their keys open', async () => {
        const openModel: MysteryNotesView = {
            total: 1,
            mysteries: [
                {
                    id: 'tunnel',
                    state: 'open',
                    title: 'The Endless Tunnel',
                    icon: 'hourglass',
                    question: 'Why does this tunnel never end?',
                    clues: [
                        {
                            id: 'elapsed',
                            text: 'Twenty minutes inside.',
                            act: 'Act 2',
                        },
                        {
                            id: 'signal',
                            text: 'No signal at all.',
                            act: 'Act 2',
                        },
                    ],
                    clueCount: 2,
                },
            ],
        };
        const { container, rerender } = renderMysteries(openModel, {
            isNewClue: (mysteryId: string, clueId: string) =>
                mysteryId === 'tunnel' && clueId === 'signal',
        });
        await tick();
        const detail = container.querySelector<HTMLElement>('.desktop-detail')!;
        const signalClue = within(detail)
            .getByText('No signal at all.')
            .closest('li')!;
        expect(signalClue).toHaveTextContent('New');
        const elapsedClue = within(detail)
            .getByText('Twenty minutes inside.')
            .closest('li')!;
        expect(elapsedClue).not.toHaveTextContent('New');

        // Opening the visible detail marks the reached clue keys; once the
        // signal key is opened its mark disappears.
        await rerender({
            model: openModel,
            locale: 'en',
            isNewClue: () => false,
        });
        await tick();
        expect(signalClue).not.toHaveTextContent('New');
    });

    it('keeps earlier clue badges when another clue arrives in the same detail', async () => {
        const elapsed = {
            id: 'elapsed',
            text: 'Twenty minutes inside.',
            act: 'Act 2',
        };
        const signal = {
            id: 'signal',
            text: 'No signal at all.',
            act: 'Act 2',
        };
        let visibleClues = [elapsed];
        const openedClues = new Set<string>();
        const modelFor = (): MysteryNotesView => ({
            total: 1,
            mysteries: [
                {
                    id: 'tunnel',
                    state: 'open',
                    title: 'The Endless Tunnel',
                    icon: 'hourglass',
                    question: 'Why does this tunnel never end?',
                    clues: visibleClues,
                    clueCount: 2,
                },
            ],
        });
        const isNewClue = (mysteryId: string, clueId: string) =>
            !openedClues.has(`${mysteryId}/${clueId}`);
        const onOpened = (mysteryId: string) => {
            for (const clue of visibleClues) {
                openedClues.add(`${mysteryId}/${clue.id}`);
            }
        };
        const { container, rerender } = renderMysteries(modelFor(), {
            isNewClue,
            onOpened,
        });
        await tick();
        const detail = container.querySelector<HTMLElement>('.desktop-detail')!;
        expect(
            within(detail).getByText(elapsed.text).closest('li')
        ).toHaveTextContent('New');

        visibleClues = [elapsed, signal];
        await rerender({
            model: modelFor(),
            locale: 'en',
            isNewClue,
            onOpened,
        });
        await tick();
        expect(
            within(detail).getByText(elapsed.text).closest('li')
        ).toHaveTextContent('New');
        expect(
            within(detail).getByText(signal.text).closest('li')
        ).toHaveTextContent('New');
    });

    it('re-emits onOpened when a fresh clue arrives while the same detail stays visible', async () => {
        const baseMystery = {
            id: 'tunnel',
            state: 'open' as const,
            title: 'The Endless Tunnel',
            icon: 'hourglass' as const,
            question: 'Why does this tunnel never end?',
            clues: [] as { id: string; text: string; act: string }[],
            clueCount: 2,
        };
        const onOpened = vi.fn();
        const { rerender } = renderMysteries(
            { total: 1, mysteries: [baseMystery] },
            { onOpened }
        );
        await tick();
        // The desktop detail is visible from mount: clue-first discovery
        // marks the implied open key immediately.
        expect(onOpened).toHaveBeenCalledTimes(1);
        expect(onOpened).toHaveBeenLastCalledWith('tunnel');

        // A cloud progress refresh under the same selection reveals a clue:
        // the newly rendered clue key must mark opened.
        const withClue = {
            ...baseMystery,
            clues: [
                { id: 'elapsed', text: 'Twenty minutes inside.', act: 'Act 2' },
            ],
        };
        await rerender({
            model: { total: 1, mysteries: [withClue] },
            locale: 'en',
            onOpened,
        });
        await tick();
        expect(onOpened).toHaveBeenCalledTimes(2);
        expect(onOpened).toHaveBeenLastCalledWith('tunnel');

        // A fresh model object with identical visible keys does not re-emit.
        await rerender({
            model: {
                total: 1,
                mysteries: [{ ...withClue, clues: [...withClue.clues] }],
            },
            locale: 'en',
            onOpened,
        });
        await tick();
        expect(onOpened).toHaveBeenCalledTimes(2);
    });
});
