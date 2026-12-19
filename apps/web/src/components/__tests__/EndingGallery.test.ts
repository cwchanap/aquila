// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import '@testing-library/jest-dom';
import { tick } from 'svelte';
import type { Locale } from '@aquila/stories';
import { STORY_CATALOG } from '@aquila/stories/catalog';
import type { AuthState } from '../../lib/auth-utils';
import { authClient } from '../../lib/auth-client';
import { storyProgressKey } from '../../lib/story-progress-store';
import EndingGallery from '../EndingGallery.svelte';

const NOW = new Date('2024-01-01T00:00:00.000Z').getTime();
const HOUR = 60 * 60 * 1000;

function renderGallery(
    props: {
        locale?: Locale;
        authState?: AuthState;
        userId?: string | null;
        storyId?: string;
    } = {}
): ReturnType<typeof render> {
    return render(EndingGallery, {
        props: {
            locale: 'en',
            authState: 'signed-out',
            userId: null,
            storyId: '',
            ...props,
        },
    });
}

function saveProgress(
    map: Record<string, unknown>,
    accountId: string | null = null
): void {
    localStorage.setItem(storyProgressKey(accountId), JSON.stringify(map));
}

function serverResponse(payload: unknown): Response {
    return {
        ok: true,
        status: 200,
        json: async () => payload,
    } as Response;
}

function progressCalls(
    fetchMock: ReturnType<typeof vi.fn>
): Array<[unknown, RequestInit]> {
    return fetchMock.mock.calls.filter(
        ([url]) => url === '/api/progress'
    ) as Array<[unknown, RequestInit]>;
}

const taskTurn = () => vi.advanceTimersByTimeAsync(0);

const TRAIN_FOUND = {
    sceneId: 'b1b_b2c_actEpilogue',
    dialogueIndex: 0,
    updatedAt: NOW - HOUR,
    finished: true,
    endings: [
        'b1a_b2a_b3a_b4a_act48',
        'b1b_b2c_actEpilogue',
        'b1b_b2b_b3a_act30',
    ],
};

const DEMON_COMPLETE = {
    sceneId: 'b1a_act3',
    dialogueIndex: 0,
    updatedAt: NOW - 2 * HOUR,
    finished: true,
    endings: ['b1a_act3', 'b1b_act3', 'b1c_act3'],
};

describe('EndingGallery', () => {
    beforeEach(() => {
        localStorage.clear();
        vi.stubEnv('PUBLIC_ASSET_BASE_URL', 'https://assets.example/');
        vi.mocked(authClient.getSession).mockReset();
        vi.mocked(authClient.getSession).mockResolvedValue({
            data: null,
            error: null,
        } as never);
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
        vi.mocked(authClient.getSession).mockReset();
        localStorage.clear();
    });

    it('renders the summary, sagas-then-quick-reads navigation and story header', () => {
        saveProgress({
            train_adventure: TRAIN_FOUND,
            demon_lord_is_hiring: DEMON_COMPLETE,
        });
        renderGallery({ storyId: 'train_adventure' });

        const summary = screen.getByTestId('endings-summary');
        expect(summary).toHaveTextContent('5 / 39');
        expect(summary).toHaveTextContent('Endings found');
        expect(summary).toHaveTextContent(
            'Reach an ending to reveal its card.'
        );

        const rail = screen.getByTestId('endings-rail');
        expect(rail).toHaveAttribute('aria-label', 'Choose a story');
        expect(within(rail).getByText('Sagas')).toBeInTheDocument();
        expect(within(rail).getByText('Quick reads')).toBeInTheDocument();
        expect(
            within(rail).getByRole('button', {
                name: /The Platform at the End of the World.*2\/26/,
            })
        ).toHaveAttribute('aria-current', 'true');
        expect(
            within(rail).getByRole('button', {
                name: /The Demon Lord Is Hiring.*3\/3/,
            })
        ).toBeInTheDocument();

        const chips = screen.getByTestId('endings-chips');
        expect(chips).toHaveAttribute('aria-label', 'Choose a story');
        expect(within(chips).getByText('Sagas')).toBeInTheDocument();
        expect(within(chips).getByText('Quick reads')).toBeInTheDocument();
        expect(
            within(chips).getByRole('button', {
                name: /The Platform at the End of the World.*2\/26/,
            })
        ).toBeInTheDocument();
        expect(
            within(chips).getByRole('button', {
                name: /The Demon Lord Is Hiring.*3\/3/,
            })
        ).toBeInTheDocument();

        expect(
            screen.getByRole('heading', {
                name: 'The Platform at the End of the World',
            })
        ).toBeInTheDocument();
        expect(
            screen.getByText(/2 of 26 endings found · Saga/)
        ).toBeInTheDocument();
        expect(
            screen.getByRole('link', { name: 'Open story' })
        ).toHaveAttribute(
            'href',
            expect.stringContaining('/en/reader?story=train_adventure')
        );
        expect(screen.getAllByTestId('ending-card-found')).toHaveLength(2);
        expect(screen.getAllByTestId('ending-card-locked')).toHaveLength(24);
        expect(
            screen.getByRole('link', {
                name: 'Read again — A New Life Begins',
            })
        ).toBeInTheDocument();
        expect(
            screen.getByRole('link', { name: 'Read again — A New Life' })
        ).toBeInTheDocument();
    });

    it('uses the singular ending count for a one-ending story', () => {
        renderGallery({ storyId: 'the_seventh_mirror' });

        expect(
            screen.getByText('0 of 1 ending found · Saga')
        ).toBeInTheDocument();
    });

    it('keeps locked cards free of names, kinds, summaries and art', () => {
        saveProgress({
            train_adventure: {
                sceneId: 'b1a_b2a_b3a_b4a_act48',
                dialogueIndex: 0,
                updatedAt: NOW - HOUR,
                finished: true,
                endings: ['b1a_b2a_b3a_b4a_act48'],
            },
        });
        renderGallery({ storyId: 'train_adventure' });

        const entry = STORY_CATALOG.find(
            candidate => candidate.id === 'train_adventure'
        );
        if (!entry) throw new Error('missing train_adventure');
        const lockedEndings = entry.endings.filter(
            ending => ending.id !== 'b1a_b2a_b3a_b4a_act48'
        );
        const locked = screen.getAllByTestId('ending-card-locked');
        expect(locked).toHaveLength(25);
        expect(locked[0]).toHaveTextContent('Ending 2');
        expect(locked[0]).toHaveTextContent('???');

        const second = lockedEndings[0];
        expect(locked[0].textContent).not.toContain(second.title.en);
        expect(locked[0].textContent).not.toContain('Final');
        expect(locked[0].outerHTML).not.toContain(second.id);
        expect(locked[0].querySelector('img')).toBeNull();
        expect(
            locked[0].querySelector('[data-testid="ending-avatar-fallback"]')
        ).toBeNull();
        expect(locked[0].querySelector('[data-ending-summary]')).toBeNull();
        for (const ending of lockedEndings) {
            expect(screen.queryByText(ending.title.en)).toBeNull();
        }
        expect(
            document.querySelectorAll('[data-testid="ending-card-locked"] img')
        ).toHaveLength(0);
    });

    it('falls back to the icon tile on image error without hiding another story with the same ending id', async () => {
        saveProgress({
            elevator_game: {
                sceneId: 'b1a_act4',
                dialogueIndex: 0,
                updatedAt: NOW - HOUR,
                finished: true,
                endings: ['b1a_act4'],
            },
            day_4012: {
                sceneId: 'b1a_act4',
                dialogueIndex: 0,
                updatedAt: NOW - HOUR,
                finished: true,
                endings: ['b1a_act4'],
            },
        });
        renderGallery({ storyId: 'elevator_game' });

        const elevatorCard = screen.getByTestId('ending-card-found');
        const img = within(elevatorCard).getByTestId('ending-avatar-img');
        expect(img).toHaveAttribute(
            'src',
            'https://assets.example/vn/endings/elevator_game/b1a_act4.webp'
        );
        expect(img).toHaveClass(
            'h-[4.25rem]',
            'w-[4.25rem]',
            'sm:h-[5.5rem]',
            'sm:w-[5.5rem]'
        );
        expect(
            within(elevatorCard).queryByTestId('ending-avatar-fallback')
        ).toBeNull();

        await fireEvent.error(img);
        expect(
            within(elevatorCard).queryByTestId('ending-avatar-img')
        ).toBeNull();
        const fallback = within(elevatorCard).getByTestId(
            'ending-avatar-fallback'
        );
        expect(fallback).toHaveClass(
            'h-[4.25rem]',
            'w-[4.25rem]',
            'sm:h-[5.5rem]',
            'sm:w-[5.5rem]'
        );
        expect(fallback.querySelector('svg')).not.toBeNull();

        const rail = screen.getByTestId('endings-rail');
        await fireEvent.click(
            within(rail).getByRole('button', { name: /Day 4,012/ })
        );
        const dayCard = screen.getByTestId('ending-card-found');
        const dayImg = within(dayCard).getByTestId('ending-avatar-img');
        expect(dayImg).toHaveAttribute(
            'src',
            'https://assets.example/vn/endings/day_4012/b1a_act4.webp'
        );
        expect(
            within(dayCard).queryByTestId('ending-avatar-fallback')
        ).toBeNull();

        await fireEvent.click(
            within(rail).getByRole('button', { name: /The Elevator Game/ })
        );
        const elevatorAgain = screen.getByTestId('ending-card-found');
        expect(
            within(elevatorAgain).getByTestId('ending-avatar-fallback')
        ).toBeInTheDocument();
        expect(
            within(elevatorAgain).queryByTestId('ending-avatar-img')
        ).toBeNull();
    });

    it('shows the read-error notice instead of a misleading 0 / 39 when local progress cannot be read', () => {
        localStorage.setItem(storyProgressKey(null), '{broken');
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
        renderGallery();

        expect(screen.getByTestId('read-error')).toHaveTextContent(
            "Couldn't read your progress"
        );
        expect(screen.queryByTestId('endings-summary')).toBeNull();
        expect(screen.queryByText(/0 \/ 39/)).toBeNull();
        expect(progressCalls(fetchMock)).toHaveLength(0);
    });

    it('hides the summary line on found cards while the ending has no summary', () => {
        saveProgress({
            elevator_game: {
                sceneId: 'b1a_act4',
                dialogueIndex: 9,
                updatedAt: NOW - HOUR,
                finished: true,
                endings: ['b1a_act4'],
            },
        });
        renderGallery({ storyId: 'elevator_game' });

        const card = screen.getByTestId('ending-card-found');
        expect(card).toHaveTextContent('Act 4');
        expect(card).toHaveTextContent('Ground Floor');
        expect(card.querySelector('[data-ending-summary]')).toBeNull();
        expect(
            within(card).getByRole('link', {
                name: 'Read again — Ground Floor',
            })
        ).toHaveAttribute(
            'href',
            '/en/replay?story=elevator_game&scene=b1a_act4&dialogue=1&replay=1'
        );
    });

    it('centers the active chip in the phone chip row when selection changes', async () => {
        renderGallery({ storyId: 'train_adventure' });
        const chips = screen.getByTestId('endings-chips');
        const rect = (left: number, width: number) =>
            ({
                x: left,
                y: 0,
                left,
                top: 0,
                right: left + width,
                bottom: 0,
                width,
                height: 0,
                toJSON: () => ({}),
            }) as DOMRect;
        const spy = vi
            .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
            .mockImplementation(function (this: HTMLElement) {
                if (this === chips) return rect(0, 390);
                if (this.getAttribute('aria-current') === 'true') {
                    return rect(
                        this.textContent?.includes('One Pot Before Dawn')
                            ? 600
                            : 10,
                        100
                    );
                }
                return rect(0, 0);
            });
        try {
            await fireEvent.click(
                within(chips).getByRole('button', {
                    name: /One Pot Before Dawn/,
                })
            );
            await tick();
            expect(chips.scrollLeft).toBe(600 - (390 - 100) / 2);
            expect(window.scrollX).toBe(0);
        } finally {
            spy.mockRestore();
        }
    });

    it('re-centers the active chip when the chip row resizes into view', async () => {
        const observers: Array<{
            callback: ResizeObserverCallback;
            disconnected: boolean;
        }> = [];
        const observe = vi.fn();
        const disconnect = vi.fn();
        class FakeResizeObserver {
            entry: { callback: ResizeObserverCallback; disconnected: boolean };
            constructor(callback: ResizeObserverCallback) {
                this.entry = { callback, disconnected: false };
                observers.push(this.entry);
            }
            observe = observe;
            unobserve = vi.fn();
            disconnect = () => {
                this.entry.disconnected = true;
                disconnect();
            };
        }
        const browser = window as unknown as {
            ResizeObserver?: typeof ResizeObserver;
        };
        const originalObserver = browser.ResizeObserver;
        browser.ResizeObserver =
            FakeResizeObserver as unknown as typeof ResizeObserver;
        let rowVisible = false;
        const rect = (left: number, width: number) =>
            ({
                x: left,
                y: 0,
                left,
                top: 0,
                right: left + width,
                bottom: 0,
                width,
                height: 0,
                toJSON: () => ({}),
            }) as DOMRect;
        const spy = vi
            .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
            .mockImplementation(function (this: HTMLElement) {
                if (this.dataset.testid === 'endings-chips') {
                    return rect(0, rowVisible ? 390 : 0);
                }
                if (this.getAttribute('aria-current') === 'true') {
                    return rect(rowVisible ? 600 : 0, rowVisible ? 100 : 0);
                }
                return rect(0, 0);
            });
        try {
            const { unmount } = renderGallery({
                storyId: 'one_pot_before_dawn',
            });
            await tick();
            const chips = screen.getByTestId('endings-chips');
            expect(observe).toHaveBeenCalledWith(chips);
            expect(chips.scrollLeft).toBe(0);
            rowVisible = true;
            for (const entry of observers) {
                if (!entry.disconnected)
                    entry.callback([], {} as ResizeObserver);
            }
            expect(chips.scrollLeft).toBe(600 - (390 - 100) / 2);
            unmount();
            expect(disconnect).toHaveBeenCalled();
        } finally {
            spy.mockRestore();
            if (originalObserver === undefined) {
                delete browser.ResizeObserver;
            } else {
                browser.ResizeObserver = originalObserver;
            }
        }
    });

    it('shows the complete badge and banner when every ending is found', () => {
        saveProgress({ demon_lord_is_hiring: DEMON_COMPLETE });
        renderGallery({ storyId: 'demon_lord_is_hiring' });

        expect(screen.getByText('All endings found')).toBeInTheDocument();
        expect(screen.getAllByTestId('ending-card-found')).toHaveLength(3);
        const rail = screen.getByTestId('endings-rail');
        const button = within(rail).getByRole('button', {
            name: /The Demon Lord Is Hiring/,
        });
        expect(
            within(button).getByTestId('complete-badge')
        ).toBeInTheDocument();
        expect(
            screen.queryByRole('link', { name: 'Start reading' })
        ).toBeNull();
    });

    it('offers Start reading and only locked slots for a story not yet started', () => {
        renderGallery({ storyId: 'demon_lord_is_hiring' });

        expect(screen.queryByText('All endings found')).toBeNull();
        expect(
            screen.getByRole('link', { name: 'Start reading' })
        ).toHaveAttribute('href', '/en/reader?story=demon_lord_is_hiring');
        expect(screen.queryByTestId('ending-card-found')).toBeNull();
        expect(screen.getAllByTestId('ending-card-locked')).toHaveLength(3);
    });

    it('uses localized labels, counts and ending names', () => {
        saveProgress({
            train_adventure: {
                sceneId: 'b1b_b2c_actEpilogue',
                dialogueIndex: 0,
                updatedAt: NOW - HOUR,
                finished: true,
                endings: ['b1b_b2c_actEpilogue'],
            },
        });
        renderGallery({ locale: 'zh', storyId: 'train_adventure' });

        expect(screen.getByTestId('endings-summary')).toHaveTextContent(
            '1 / 39'
        );
        expect(screen.getByTestId('endings-rail')).toHaveAttribute(
            'aria-label',
            '選擇故事'
        );
        expect(screen.getByTestId('endings-chips')).toHaveAttribute(
            'aria-label',
            '選擇故事'
        );
        expect(
            screen.getByText('已解鎖 1／26 個結局 · 長篇')
        ).toBeInTheDocument();
        const card = screen.getByTestId('ending-card-found');
        expect(card).toHaveTextContent('尾聲');
        expect(card).toHaveTextContent('新的人生');
        expect(
            within(card).getByRole('link', { name: '再讀一次 — 新的人生' })
        ).toHaveAttribute(
            'href',
            '/zh/replay?story=train_adventure&scene=b1b_b2c_actEpilogue&dialogue=1&replay=1'
        );
    });

    it('reads signed-out saved progress without calling /api/progress', () => {
        saveProgress({
            elevator_game: {
                sceneId: 'b1a_act4',
                dialogueIndex: 0,
                updatedAt: NOW - HOUR,
                finished: true,
                endings: ['b1a_act4'],
            },
        });
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
        renderGallery({ storyId: 'elevator_game' });

        expect(screen.getByTestId('endings-summary')).toHaveTextContent(
            '1 / 39'
        );
        expect(screen.getByTestId('ending-card-found')).toHaveTextContent(
            'Ground Floor'
        );
        expect(screen.queryByTestId('save-card')).toBeNull();
        expect(progressCalls(fetchMock)).toHaveLength(0);
    });

    it('syncs through /api/progress when signed in and renders the merged progress', async () => {
        saveProgress(
            {
                elevator_game: {
                    sceneId: 'b1a_act4',
                    dialogueIndex: 0,
                    updatedAt: NOW - HOUR,
                    finished: true,
                    endings: ['b1a_act4'],
                },
            },
            'user-1'
        );
        const fetchMock = vi.fn().mockResolvedValue(
            serverResponse({
                progress: { demon_lord_is_hiring: DEMON_COMPLETE },
            })
        );
        vi.stubGlobal('fetch', fetchMock);
        renderGallery({
            authState: 'signed-in',
            userId: 'user-1',
            storyId: 'demon_lord_is_hiring',
        });

        expect(screen.getByTestId('endings-summary')).toHaveTextContent(
            '1 / 39'
        );

        await taskTurn();
        await tick();

        expect(progressCalls(fetchMock)).toHaveLength(1);
        expect(
            JSON.parse(fetchMock.mock.calls[0][1].body as string)
        ).toMatchObject({ accountId: 'user-1' });
        expect(screen.getByTestId('endings-summary')).toHaveTextContent(
            '4 / 39'
        );
        expect(screen.getAllByTestId('ending-card-found')).toHaveLength(3);
        expect(screen.getByText('All endings found')).toBeInTheDocument();
    });

    it('shows a failed signed-in sync with Retry and recovers when retried', async () => {
        const fetchMock = vi
            .fn()
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValueOnce(
                serverResponse({
                    progress: { demon_lord_is_hiring: DEMON_COMPLETE },
                })
            );
        vi.stubGlobal('fetch', fetchMock);
        renderGallery({
            authState: 'signed-in',
            userId: 'user-1',
            storyId: 'demon_lord_is_hiring',
        });

        const card = screen.getByTestId('save-card');
        expect(card).toHaveTextContent('Syncing');
        await taskTurn();
        await tick();

        expect(card).toHaveTextContent("Couldn't reach your account");
        expect(within(card).getByRole('status')).toHaveTextContent(
            'Not synced'
        );
        expect(screen.getByTestId('endings-summary')).toHaveTextContent(
            '0 / 39'
        );

        await fireEvent.click(
            within(card).getByRole('button', { name: 'Retry' })
        );
        await taskTurn();
        await tick();

        expect(progressCalls(fetchMock)).toHaveLength(2);
        expect(within(card).getByRole('status')).toHaveTextContent('Synced');
        expect(screen.getByTestId('endings-summary')).toHaveTextContent(
            '3 / 39'
        );
        expect(screen.getAllByTestId('ending-card-found')).toHaveLength(3);
    });
});
