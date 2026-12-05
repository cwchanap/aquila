// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';
import '@testing-library/jest-dom';
import NoteToast from '../NoteToast.svelte';

const base = {
    locale: 'en',
    onView: vi.fn(),
    onClose: vi.fn(),
} as const;

describe('NoteToast', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.clearAllMocks();
    });

    it('dismisses itself after exactly 4000ms via setTimeout', async () => {
        render(NoteToast, { props: { ...base, count: 1 } });
        expect(base.onClose).not.toHaveBeenCalled();
        vi.advanceTimersByTime(3999);
        expect(base.onClose).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(base.onClose).toHaveBeenCalledTimes(1);
    });

    it('cancels the pending timer on unmount', async () => {
        const { unmount } = render(NoteToast, { props: { ...base, count: 1 } });
        vi.advanceTimersByTime(2000);
        unmount();
        vi.advanceTimersByTime(3000);
        expect(base.onClose).not.toHaveBeenCalled();
    });

    it('a replacement toast resets the timer (remount starts a fresh 4000ms)', async () => {
        const first = render(NoteToast, { props: { ...base, count: 1 } });
        vi.advanceTimersByTime(2000);
        // Host replaces the active toast: old unmounts, new mounts.
        first.unmount();
        render(NoteToast, { props: { ...base, count: 2 } });
        vi.advanceTimersByTime(3999);
        expect(base.onClose).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(base.onClose).toHaveBeenCalledTimes(1);
    });

    it('shows the grouped count for multi-key toasts with View and Dismiss actions', async () => {
        render(NoteToast, { props: { ...base, count: 3 } });
        const toast = screen.getByTestId('note-toast');
        expect(toast).toHaveTextContent('3 new notes');

        await fireEvent.click(screen.getByRole('button', { name: 'View' }));
        expect(base.onView).toHaveBeenCalledTimes(1);
        await fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
        expect(base.onClose).toHaveBeenCalledTimes(1);
    });

    it('shows the safe label and initials for a single character key', () => {
        render(NoteToast, {
            props: {
                ...base,
                count: 1,
                single: { kind: 'characters', id: 'li_jie' },
                singleLabel: 'Li Jie',
            },
        });
        expect(screen.getByTestId('note-toast')).toHaveTextContent('Li Jie');
        expect(screen.getByTestId('note-toast')).toHaveTextContent('LJ');
    });

    it('falls back to the localized new-note headline without a safe label', () => {
        render(NoteToast, {
            props: {
                ...base,
                count: 1,
                single: { kind: 'characters', id: 'li_jie' },
            },
        });
        expect(screen.getByTestId('note-toast')).toHaveTextContent('New note');
        expect(screen.getByTestId('note-toast')).toHaveTextContent('?');
    });

    it('uses the localized placeholder glyph when no initials exist', () => {
        render(NoteToast, {
            props: {
                ...base,
                locale: 'ja',
                count: 1,
                single: { kind: 'characters', id: 'li_jie' },
            },
        });
        expect(
            screen.getByTestId('note-toast').querySelector('.toast-icon')
        ).toHaveTextContent('？');
    });

    it('renders the mystery icon for a single mystery key', () => {
        render(NoteToast, {
            props: {
                ...base,
                count: 1,
                single: { kind: 'mysteries', id: 'long_tunnel' },
                singleLabel: 'The Endless Tunnel',
                singleIcon: 'hourglass',
            },
        });
        const toast = screen.getByTestId('note-toast');
        expect(toast).toHaveTextContent('The Endless Tunnel');
        expect(toast.querySelector('svg.lucide-hourglass')).not.toBeNull();
    });

    it('renders a static timer bar under reduced motion (no animation)', () => {
        render(NoteToast, {
            props: { ...base, count: 1, reducedMotion: true },
        });
        const toast = screen.getByTestId('note-toast');
        const bar = toast.querySelector('.toast-timer');
        expect(bar).not.toBeNull();
        expect(bar).not.toHaveClass('toast-timer-bar');
    });

    it('animates the timer bar by default while dismissal stays the timeout', () => {
        render(NoteToast, { props: { ...base, count: 1 } });
        const toast = screen.getByTestId('note-toast');
        expect(
            toast.querySelector('.toast-timer.toast-timer-bar')
        ).not.toBeNull();
        expect(base.onClose).not.toHaveBeenCalled();
        vi.advanceTimersByTime(3999);
        expect(base.onClose).not.toHaveBeenCalled();
    });
});
