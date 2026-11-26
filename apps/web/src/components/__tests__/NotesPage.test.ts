// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import '@testing-library/jest-dom';
import { storyProgressKey } from '@/lib/story-progress-store';
import { NOTE_NOTIFICATIONS_KEY } from '@/lib/note-notifications';
import { getNoteNotifications } from '@/lib/note-notifications-store.svelte';
import NotesPage from '../NotesPage.svelte';
import { loadStoryNotes } from '@aquila/stories/async';

vi.mock('@aquila/stories/async', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@aquila/stories/async')>();
    return { ...actual, loadStoryNotes: vi.fn(actual.loadStoryNotes) };
});

describe('NotesPage', () => {
    it('replaces loading with a localized alert if the notes import rejects', async () => {
        let rejectLoad!: (error: Error) => void;
        vi.mocked(loadStoryNotes).mockImplementationOnce(
            () =>
                new Promise((_, reject) => {
                    rejectLoad = reject;
                })
        );
        const { container } = render(NotesPage, {
            props: {
                storyId: 'train_adventure',
                locale: 'ja',
                authState: 'signed-out',
                userId: null,
            },
        });
        expect(screen.getByRole('status')).toHaveTextContent(
            'ノートを読み込み中…'
        );
        rejectLoad(new Error('chunk unavailable'));
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'ノートを読み込めませんでした。'
        );
        expect(screen.queryByRole('status')).not.toBeInTheDocument();
        expect(
            screen.queryByRole('region', { name: '登場人物' })
        ).not.toBeInTheDocument();
        expect(container.querySelector('img')).toBeNull();
    });

    it.each(['unknown', 'elevator_game', ''])(
        'shows a selection state for unsupported story %s',
        storyId => {
            render(NotesPage, {
                props: {
                    storyId,
                    locale: 'en',
                    authState: 'signed-out',
                    userId: null,
                },
            });
            expect(screen.getByText(/choose a story/i)).toBeInTheDocument();
            expect(screen.queryByText(/Li Jie/)).not.toBeInTheDocument();
        }
    );

    it('loads only the signed-out owner’s current line without later names', async () => {
        localStorage.clear();
        localStorage.setItem(
            storyProgressKey(),
            JSON.stringify({
                train_adventure: {
                    sceneId: 'act1',
                    dialogueIndex: 8,
                    visited: ['act1'],
                    endings: [],
                    updatedAt: 10,
                    finished: false,
                },
            })
        );
        localStorage.setItem(
            storyProgressKey('another-owner'),
            JSON.stringify({
                train_adventure: {
                    sceneId: 'act3',
                    dialogueIndex: 40,
                    visited: ['act1', 'act2', 'act3'],
                    endings: [],
                    updatedAt: 20,
                    finished: false,
                },
            })
        );
        const { container } = render(NotesPage, {
            props: {
                storyId: 'train_adventure',
                locale: 'en',
                authState: 'signed-out',
                userId: null,
            },
        });
        expect(
            await screen.findAllByText('Loudmouth Student')
        ).not.toHaveLength(0);
        expect(container.textContent).not.toContain('sketchbook');
        expect(container.textContent).not.toContain('Tanaka Kenta');
        expect(container.querySelector('img')).toBeNull();
        localStorage.clear();
    });

    it('activates the Mysteries tab from the ?tab=mysteries deep link', async () => {
        localStorage.clear();
        render(NotesPage, {
            props: {
                storyId: 'train_adventure',
                locale: 'en',
                authState: 'signed-out',
                userId: null,
                tab: 'mysteries',
            },
        });
        const mysteriesTab = await screen.findByRole('tab', {
            name: 'Mysteries',
        });
        expect(mysteriesTab).toHaveAttribute('aria-selected', 'true');
        // Every authored pilot mystery renders as an anonymous slot: nothing
        // is discovered before the Act 2 boundary.
        expect(
            await screen.findAllByRole('img', { name: 'Undiscovered mystery' })
        ).toHaveLength(4);
        // Pilot question text stays behind its Act 2 boundary by default.
        expect(screen.queryByText(/tunnel never end/)).not.toBeInTheDocument();
        localStorage.clear();
    });

    it('shows the unsupported state even with a tab param for stories without notes', () => {
        localStorage.clear();
        render(NotesPage, {
            props: {
                storyId: 'the_seventh_mirror',
                locale: 'en',
                authState: 'signed-out',
                userId: null,
                tab: 'mysteries',
            },
        });
        expect(screen.getByText(/choose a story/i)).toBeInTheDocument();
        expect(
            screen.queryByRole('tab', { name: 'Mysteries' })
        ).not.toBeInTheDocument();
        localStorage.clear();
    });

    it('shares the persisted notification store: New tags derive and opening clears only that item', async () => {
        localStorage.clear();
        // The singleton's in-memory sets survive localStorage.clear().
        const store = getNoteNotifications();
        store.announced.clear();
        store.opened.clear();
        localStorage.removeItem(NOTE_NOTIFICATIONS_KEY);
        localStorage.setItem(
            storyProgressKey(),
            JSON.stringify({
                train_adventure: {
                    sceneId: 'act2',
                    dialogueIndex: 5,
                    visited: ['act1', 'act2'],
                    endings: [],
                    updatedAt: 10,
                    finished: false,
                },
            })
        );
        render(NotesPage, {
            props: {
                storyId: 'train_adventure',
                locale: 'en',
                authState: 'signed-out',
                userId: null,
            },
        });
        await screen.findAllByText('Loudmouth Student');
        const liJie = screen.getByRole('button', { name: /Li Jie/ });
        const kenta = screen.getByRole('button', {
            name: /Loudmouth Student/,
        });
        // The desktop detail auto-opens the first met character: exactly that
        // item's keys clear, everything else stays New.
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
        store.announced.clear();
        store.opened.clear();
        localStorage.clear();
    });
});
