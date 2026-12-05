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
import { selectCharacterNotes } from '@/lib/character-notes';
import { focusTrap } from '@/lib/focus-trap';
import Characters from '../Characters.svelte';

const model = {
    metCount: 1,
    characters: [
        {
            id: 'person',
            hidden: false,
            met: true,
            nameKnown: false,
            label: 'Quiet Girl',
            facts: [],
            factCount: 0,
        },
    ],
};
const showModalDescriptor = Object.getOwnPropertyDescriptor(
    HTMLDialogElement.prototype,
    'showModal'
);
const closeDescriptor = Object.getOwnPropertyDescriptor(
    HTMLDialogElement.prototype,
    'close'
);

describe('Characters', () => {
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
    it('only renders reached labels and facts, and never requests an unmet portrait', async () => {
        const { notes, flow } = await loadStoryNotes('train_adventure');
        const model = selectCharacterNotes({
            notes,
            flow,
            progress: {
                sceneId: 'act1',
                dialogueIndex: 8,
                visited: ['act1'],
                endings: [],
            },
            locale: 'en',
            t: getTranslations('en'),
        });
        const portraitUrl = vi.fn((id: string) => `/portraits/${id}/base.webp`);
        const { container } = render(Characters, {
            props: { model, locale: 'en', portraitUrl },
        });
        expect(screen.getAllByText(/student/i).length).toBeGreaterThan(0);
        expect(container.innerHTML).not.toMatch(
            /Tanaka Kenta|Shimizu Emi|sketchbook/i
        );
        expect(container.innerHTML).not.toContain('shimizu_emi');
        expect(container.innerHTML).not.toContain('tanaka_kenta');
        expect(portraitUrl).not.toHaveBeenCalledWith('shimizu_emi');
        await fireEvent.click(
            screen.getAllByRole('button', { name: /student/i })[0]
        );
        expect(container.innerHTML).not.toMatch(
            /Tanaka Kenta|Shimizu Emi|sketchbook/i
        );
    });

    it('exposes the selected button as selection changes without revealing names', async () => {
        const { notes, flow } = await loadStoryNotes('train_adventure');
        const model = selectCharacterNotes({
            notes,
            flow,
            progress: {
                sceneId: 'act1',
                dialogueIndex: 8,
                visited: ['act1'],
                endings: [],
            },
            locale: 'en',
            t: getTranslations('en'),
        });
        const { container } = render(Characters, {
            props: { model, locale: 'en' },
        });
        const first = screen.getByRole('button', { name: /Li Jie/i });
        const second = screen.getByRole('button', {
            name: /Loudmouth Student/i,
        });
        const unknown = screen.getAllByRole('button', {
            name: 'Unknown character',
        })[0];
        expect(first).toHaveAttribute('aria-pressed', 'true');
        expect(second).toHaveAttribute('aria-pressed', 'false');
        expect(unknown).toHaveAttribute('aria-pressed', 'false');
        await fireEvent.click(second);
        expect(first).toHaveAttribute('aria-pressed', 'false');
        expect(second).toHaveAttribute('aria-pressed', 'true');
        await fireEvent.click(unknown);
        expect(second).toHaveAttribute('aria-pressed', 'false');
        expect(unknown).toHaveAttribute('aria-pressed', 'true');
        expect(container.innerHTML).not.toMatch(
            /Tanaka Kenta|Shimizu Emi|sketchbook/i
        );
    });

    it('shows a portrait for a met unnamed person when the URL is opaque', () => {
        const model = {
            metCount: 1,
            characters: [
                {
                    id: 'secret_name',
                    hidden: false,
                    met: true,
                    nameKnown: false,
                    label: 'Quiet Girl',
                    facts: [],
                    factCount: 1,
                },
            ],
        };
        const { container } = render(Characters, {
            props: {
                model,
                locale: 'en',
                portraitUrl: () => '/assets/abcdef.webp',
            },
        });
        expect(container.querySelector('img')).toHaveAttribute(
            'src',
            '/assets/abcdef.webp'
        );
        expect(container.innerHTML).not.toContain('secret_name');
        expect(screen.getAllByText('Name ???')).toHaveLength(2);
    });

    it('uses localized met-count punctuation and unmet markers in zh and ja', () => {
        const unmetModel = {
            metCount: 0,
            characters: [
                {
                    id: 'person',
                    hidden: false,
                    met: false,
                    nameKnown: false,
                    label: null,
                    facts: [],
                    factCount: 1,
                },
            ],
        };

        render(Characters, { props: { model: unmetModel, locale: 'zh' } });
        expect(screen.getByText('已遇見的角色：0')).toBeInTheDocument();
        expect(screen.getAllByText('？').length).toBeGreaterThanOrEqual(2);
        cleanup();

        render(Characters, { props: { model: unmetModel, locale: 'ja' } });
        expect(screen.getByText('出会った人物：0')).toBeInTheDocument();
        expect(screen.getAllByText('？').length).toBeGreaterThanOrEqual(2);
    });

    it('falls back to initials when the portrait URL cannot be decoded', () => {
        const { container } = render(Characters, {
            props: {
                model,
                locale: 'en',
                portraitUrl: () => '/portraits/%',
            },
        });
        expect(container.querySelector('img')).toBeNull();
        expect(container.querySelector('.avatar')?.textContent?.trim()).toBe(
            'QG'
        );
    });

    it('moves focus into phone detail and returns it to the selected card', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        render(Characters, { props: { model, locale: 'en' } });
        const card = screen.getByRole('button', { name: /quiet girl/i });
        await fireEvent.click(card);
        const dialog = screen.getByRole('dialog', { name: 'Quiet Girl' });
        expect(HTMLDialogElement.prototype.showModal).toHaveBeenCalled();
        expect(dialog).toHaveAttribute('aria-modal', 'true');
        const back = within(dialog).getByRole('button', { name: 'Back' });
        expect(back).toHaveFocus();
        await fireEvent.click(back);
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(card).toHaveFocus();
    });

    it('contains Tab inside the phone modal and prevents an enclosing sheet from handling it', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        const outer = document.createElement('div');
        document.body.append(outer);
        const outerKeys = vi.fn();
        outer.addEventListener('keydown', outerKeys);
        const result = render(Characters, {
            target: outer,
            props: { model, locale: 'en' },
        });
        const outerTrap = focusTrap(outer, true);
        await fireEvent.click(
            screen.getByRole('button', { name: /quiet girl/i })
        );
        const dialog = screen.getByRole('dialog', { name: 'Quiet Girl' });
        const back = within(dialog).getByRole('button', { name: 'Back' });
        for (const shiftKey of [false, true]) {
            const event = new KeyboardEvent('keydown', {
                key: 'Tab',
                shiftKey,
                bubbles: true,
                cancelable: true,
            });
            back.dispatchEvent(event);
            expect(event.defaultPrevented).toBe(true);
            expect(back).toHaveFocus();
        }
        expect(outerKeys).not.toHaveBeenCalled();
        outerTrap.destroy();
        result.unmount();
        outer.remove();
    });

    it('Escape dismisses only the phone detail and restores the selected card', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        const outer = document.createElement('div');
        document.body.append(outer);
        const outerKeys = vi.fn();
        outer.addEventListener('keydown', outerKeys);
        const result = render(Characters, {
            target: outer,
            props: { model, locale: 'en' },
        });
        const card = screen.getByRole('button', { name: /quiet girl/i });
        await fireEvent.click(card);
        const dialog = screen.getByRole('dialog', { name: 'Quiet Girl' });
        const back = within(dialog).getByRole('button', { name: 'Back' });
        await fireEvent.keyDown(back, { key: 'Escape' });
        expect(outerKeys).not.toHaveBeenCalled();
        await fireEvent(dialog, new Event('cancel', { cancelable: true }));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(card).toHaveFocus();
        result.unmount();
        outer.remove();
    });

    it('closes the phone modal and restores focus when the viewport becomes desktop', async () => {
        const media = new EventTarget() as MediaQueryList;
        Object.defineProperty(media, 'matches', {
            configurable: true,
            value: true,
        });
        vi.stubGlobal('matchMedia', () => media);
        render(Characters, { props: { model, locale: 'en' } });
        const card = screen.getByRole('button', { name: /quiet girl/i });
        await fireEvent.click(card);
        expect(screen.getByRole('dialog')).toBeInTheDocument();
        Object.defineProperty(media, 'matches', {
            configurable: true,
            value: false,
        });
        await fireEvent(media, new Event('change'));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(card).toHaveFocus();
    });

    it('selects inline on desktop without opening a modal', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: false }));
        render(Characters, { props: { model, locale: 'en' } });
        await fireEvent.click(
            screen.getByRole('button', { name: /quiet girl/i })
        );
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(HTMLDialogElement.prototype.showModal).not.toHaveBeenCalled();
    });

    it('lets a capture-phase sheet Escape handler yield while detail is open', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        let detailOpen = false;
        const closeSheet = vi.fn();
        const onDetailChange = vi.fn((open: boolean) => {
            detailOpen = open;
        });
        const onSheetKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && !detailOpen) closeSheet();
        };
        window.addEventListener('keydown', onSheetKey, true);
        const result = render(Characters, {
            props: {
                model,
                locale: 'en',
                onMobileDetailChange: onDetailChange,
            },
        });
        const card = screen.getByRole('button', { name: /quiet girl/i });
        await fireEvent.click(card);
        const dialog = screen.getByRole('dialog', { name: 'Quiet Girl' });
        await fireEvent.keyDown(
            within(dialog).getByRole('button', { name: 'Back' }),
            { key: 'Escape' }
        );
        expect(closeSheet).not.toHaveBeenCalled();
        await fireEvent(dialog, new Event('cancel', { cancelable: true }));
        expect(onDetailChange.mock.calls).toEqual([[true], [false]]);
        await fireEvent.keyDown(card, { key: 'Escape' });
        expect(closeSheet).toHaveBeenCalledOnce();
        result.unmount();
        window.removeEventListener('keydown', onSheetKey, true);
    });

    it('clears the detail-open notification when its host unmounts', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        const onMobileDetailChange = vi.fn();
        const result = render(Characters, {
            props: { model, locale: 'en', onMobileDetailChange },
        });
        await fireEvent.click(
            screen.getByRole('button', { name: /quiet girl/i })
        );
        result.unmount();
        expect(onMobileDetailChange.mock.calls).toEqual([[true], [false]]);
    });

    it('heads the rail with the Characters tab label, not the general Notes title', () => {
        render(Characters, { props: { model, locale: 'en' } });
        expect(
            screen.getByRole('heading', { name: 'Characters' })
        ).toBeInTheDocument();
    });

    it('applies a reached target on desktop without a dialog', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: false }));
        const { notes, flow } = await loadStoryNotes('train_adventure');
        const pilot = selectCharacterNotes({
            notes,
            flow,
            progress: {
                sceneId: 'act1',
                dialogueIndex: 8,
                visited: ['act1'],
                endings: [],
            },
            locale: 'en',
            t: getTranslations('en'),
        });
        render(Characters, {
            props: {
                model: pilot,
                locale: 'en',
                target: { id: 'tanaka_kenta' },
            },
        });
        expect(
            screen.getByRole('button', { name: /Loudmouth Student/i })
        ).toHaveAttribute('aria-pressed', 'true');
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('ignores targets for unreached characters', () => {
        render(Characters, {
            props: { model, locale: 'en', target: { id: 'unmet' } },
        });
        expect(
            screen.getByRole('button', { name: /quiet girl/i })
        ).toHaveAttribute('aria-pressed', 'true');
    });

    it('opens the phone detail for a target and restores focus to the named tile', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        const { notes, flow } = await loadStoryNotes('train_adventure');
        const pilot = selectCharacterNotes({
            notes,
            flow,
            progress: {
                sceneId: 'act1',
                dialogueIndex: 8,
                visited: ['act1'],
                endings: [],
            },
            locale: 'en',
            t: getTranslations('en'),
        });
        render(Characters, {
            props: { model: pilot, locale: 'en', target: { id: 'li_jie' } },
        });
        const dialog = screen.getByRole('dialog', { name: 'Li Jie' });
        await fireEvent.click(
            within(dialog).getByRole('button', { name: 'Back' })
        );
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Li Jie/ })).toHaveFocus();
    });

    it('does not re-fire onOpened when a fresh model object carries the same visible id', async () => {
        const onOpened = vi.fn();
        const { rerender } = render(Characters, {
            props: { model, locale: 'en', onOpened },
        });
        await tick();
        expect(onOpened).toHaveBeenCalledTimes(1);
        expect(onOpened).toHaveBeenCalledWith('person');
        // Same visible id, brand-new object identity: no second emission.
        const fresh = {
            metCount: 1,
            characters: [{ ...model.characters[0] }],
        };
        await rerender({ model: fresh, locale: 'en', onOpened });
        await tick();
        expect(onOpened).toHaveBeenCalledTimes(1);
    });

    it('re-fires onOpened when the phone detail is closed and opened again', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        const onOpened = vi.fn();
        render(Characters, { props: { model, locale: 'en', onOpened } });
        await tick();
        const card = screen.getByRole('button', { name: /quiet girl/i });
        await fireEvent.click(card);
        await tick();
        expect(onOpened).toHaveBeenCalledTimes(1);
        await fireEvent.click(
            within(screen.getByRole('dialog')).getByRole('button', {
                name: 'Back',
            })
        );
        await tick();
        await fireEvent.click(card);
        await tick();
        expect(onOpened).toHaveBeenCalledTimes(2);
    });

    it('does not report an unmet character as opened even when its phone dialog shows', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        const onOpened = vi.fn();
        const unmetModel = {
            metCount: 0,
            characters: [
                {
                    id: 'ghost',
                    hidden: false,
                    met: false,
                    nameKnown: false,
                    label: null,
                    facts: [],
                    factCount: 0,
                },
            ],
        };
        render(Characters, {
            props: { model: unmetModel, locale: 'en', onOpened },
        });
        await fireEvent.click(
            screen.getByRole('button', { name: 'Unknown character' })
        );
        await tick();
        expect(screen.getByRole('dialog')).toBeInTheDocument();
        expect(onOpened).not.toHaveBeenCalled();
    });

    it('restores focus to the selected tile after a programmatic open even when another control was focused', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        const elsewhere = document.createElement('button');
        document.body.append(elsewhere);
        elsewhere.focus();
        // 'person' is met but unnamed, so its tile has no data-id: only a
        // non-spoiling lookup can find it.
        render(Characters, {
            props: { model, locale: 'en', target: { id: 'person' } },
        });
        const dialog = screen.getByRole('dialog', { name: 'Quiet Girl' });
        await fireEvent.click(
            within(dialog).getByRole('button', { name: 'Back' })
        );
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(document.activeElement).toBe(
            screen.getByRole('button', { name: /quiet girl/i })
        );
        elsewhere.remove();
    });

    it('reports auto-selected desktop details as opened and re-fires on change', async () => {
        const onOpened = vi.fn();
        const { notes, flow } = await loadStoryNotes('train_adventure');
        const pilot = selectCharacterNotes({
            notes,
            flow,
            progress: {
                sceneId: 'act1',
                dialogueIndex: 8,
                visited: ['act1'],
                endings: [],
            },
            locale: 'en',
            t: getTranslations('en'),
        });
        render(Characters, { props: { model: pilot, locale: 'en', onOpened } });
        await tick();
        expect(onOpened).toHaveBeenCalledTimes(1);
        expect(onOpened).toHaveBeenCalledWith('li_jie');
        await fireEvent.click(
            screen.getByRole('button', { name: /Loudmouth Student/i })
        );
        await tick();
        expect(onOpened).toHaveBeenCalledTimes(2);
        expect(onOpened).toHaveBeenCalledWith('tanaka_kenta');
    });

    it('reports only the visible phone dialog as opened, never the grid', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        const onOpened = vi.fn();
        render(Characters, { props: { model, locale: 'en', onOpened } });
        await tick();
        expect(onOpened).not.toHaveBeenCalled();
        await fireEvent.click(
            screen.getByRole('button', { name: /quiet girl/i })
        );
        await tick();
        expect(onOpened).toHaveBeenCalledTimes(1);
        expect(onOpened).toHaveBeenCalledWith('person');
    });

    it('marks reached rows as New from the isNew prop', () => {
        render(Characters, {
            props: {
                model,
                locale: 'en',
                isNew: (id: string) => id === 'person',
            },
        });
        expect(
            screen.getByRole('button', { name: /quiet girl/i })
        ).toHaveTextContent('New');
    });

    it('marks reached unopened facts New in the detail until their keys open', async () => {
        const factModel = {
            metCount: 1,
            characters: [
                {
                    id: 'person',
                    hidden: false,
                    met: true,
                    nameKnown: false,
                    label: 'Quiet Girl',
                    facts: [
                        { id: 'age', text: 'She is nineteen.', act: 'Act 1' },
                        {
                            id: 'habit',
                            text: 'She sketches constantly.',
                            act: 'Act 2',
                        },
                    ],
                    factCount: 2,
                },
            ],
        };
        const { container, rerender } = render(Characters, {
            props: {
                model: factModel,
                locale: 'en',
                isNewFact: (characterId: string, factId: string) =>
                    characterId === 'person' && factId === 'habit',
            },
        });
        await tick();
        const detail = container.querySelector<HTMLElement>('.desktop-detail')!;
        const habitFact = within(detail)
            .getByText('She sketches constantly.')
            .closest('li')!;
        expect(habitFact).toHaveTextContent('New');
        const ageFact = within(detail)
            .getByText('She is nineteen.')
            .closest('li')!;
        expect(ageFact).not.toHaveTextContent('New');

        // Opening the visible detail marks the item's reached keys; once the
        // habit key is opened its mark disappears while the other key's
        // state is untouched.
        await rerender({
            model: factModel,
            locale: 'en',
            isNewFact: () => false,
        });
        await tick();
        expect(habitFact).not.toHaveTextContent('New');
    });

    it('keeps earlier fact badges when another fact arrives in the same detail', async () => {
        const age = { id: 'age', text: 'She is nineteen.', act: 'Act 1' };
        const habit = {
            id: 'habit',
            text: 'She sketches constantly.',
            act: 'Act 2',
        };
        let visibleFacts = [age];
        const openedFacts = new Set<string>();
        const modelFor = () => ({
            metCount: 1,
            characters: [
                {
                    id: 'person',
                    hidden: false,
                    met: true,
                    nameKnown: false,
                    label: 'Quiet Girl',
                    facts: visibleFacts,
                    factCount: visibleFacts.length,
                },
            ],
        });
        const isNewFact = (characterId: string, factId: string) =>
            !openedFacts.has(`${characterId}/${factId}`);
        const onOpened = (characterId: string) => {
            for (const fact of visibleFacts) {
                openedFacts.add(`${characterId}/${fact.id}`);
            }
        };
        const { container, rerender } = render(Characters, {
            props: {
                model: modelFor(),
                locale: 'en',
                isNewFact,
                onOpened,
            },
        });
        await tick();
        const detail = container.querySelector<HTMLElement>('.desktop-detail')!;
        expect(
            within(detail).getByText(age.text).closest('li')
        ).toHaveTextContent('New');

        visibleFacts = [age, habit];
        await rerender({
            model: modelFor(),
            locale: 'en',
            isNewFact,
            onOpened,
        });
        await tick();
        expect(
            within(detail).getByText(age.text).closest('li')
        ).toHaveTextContent('New');
        expect(
            within(detail).getByText(habit.text).closest('li')
        ).toHaveTextContent('New');
    });

    it('re-emits onOpened when fresh facts arrive while the same detail stays visible', async () => {
        const baseCharacter = {
            id: 'person',
            hidden: false,
            met: true,
            nameKnown: false,
            label: 'Quiet Girl',
            facts: [] as { id: string; text: string; act: string }[],
            factCount: 0,
        };
        const onOpened = vi.fn();
        const { rerender } = render(Characters, {
            props: {
                model: {
                    metCount: 1,
                    characters: [baseCharacter],
                },
                locale: 'en',
                onOpened,
            },
        });
        await tick();
        // The desktop detail is visible from mount: the first emission marks
        // the item's then-reached keys (none).
        expect(onOpened).toHaveBeenCalledTimes(1);
        expect(onOpened).toHaveBeenLastCalledWith('person');

        // A standalone cloud progress refresh under the same selection adds
        // a fact: the newly rendered key must mark opened, not be swallowed
        // by the id-only dedup.
        const withFact = {
            ...baseCharacter,
            facts: [{ id: 'age', text: 'She is nineteen.', act: 'Act 1' }],
            factCount: 1,
        };
        await rerender({
            model: { metCount: 1, characters: [withFact] },
            locale: 'en',
            onOpened,
        });
        await tick();
        expect(onOpened).toHaveBeenCalledTimes(2);
        expect(onOpened).toHaveBeenLastCalledWith('person');

        // A fresh model object with identical visible keys does not re-emit.
        await rerender({
            model: { metCount: 1, characters: [{ ...withFact }] },
            locale: 'en',
            onOpened,
        });
        await tick();
        expect(onOpened).toHaveBeenCalledTimes(2);
    });
});
