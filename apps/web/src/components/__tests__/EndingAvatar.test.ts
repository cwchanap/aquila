// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/svelte';
import '@testing-library/jest-dom';
import { SvelteSet } from 'svelte/reactivity';
import EndingAvatar from '../EndingAvatar.svelte';

const AVATAR_URL =
    'https://assets.example/vn/endings/elevator_game/b1a_act4.webp';
const OTHER_AVATAR_URL =
    'https://assets.example/vn/endings/elevator_game/b1a_act3.webp';

const baseProps = {
    avatarUrl: undefined as string | undefined,
    storyId: 'elevator_game',
    accent: 'red',
    class: 'h-[4.25rem] w-[4.25rem] rounded-xl sm:h-[5.5rem] sm:w-[5.5rem]',
    iconClass: 'h-7 w-7 sm:h-9 sm:w-9',
} as const;

function renderAvatar(props: Record<string, unknown> = {}) {
    return render(EndingAvatar, {
        props: { ...baseProps, ...props },
    });
}

describe('EndingAvatar', () => {
    it('shows the fallback tile when avatarUrl is undefined', () => {
        renderAvatar({ avatarUrl: undefined, accent: 'cyan' });

        const fallback = screen.getByTestId('ending-avatar-fallback');
        expect(fallback).toBeInTheDocument();
        expect(fallback).toHaveClass(
            'from-cyan-500/50',
            'to-blue-500/40',
            'h-[4.25rem]',
            'w-[4.25rem]',
            'sm:h-[5.5rem]',
            'sm:w-[5.5rem]'
        );
        const icon = fallback.querySelector('svg');
        expect(icon).not.toBeNull();
        expect(icon).toHaveClass('h-7', 'w-7', 'sm:h-9', 'sm:w-9');
        expect(screen.queryByTestId('ending-avatar-img')).toBeNull();
    });

    it('renders the img with the gallery attributes when avatarUrl is set', () => {
        renderAvatar({ avatarUrl: AVATAR_URL });

        const img = screen.getByTestId('ending-avatar-img');
        expect(img).toHaveAttribute('src', AVATAR_URL);
        expect(img).toHaveAttribute('alt', '');
        expect(img).toHaveAttribute('width', '256');
        expect(img).toHaveAttribute('height', '256');
        expect(img).toHaveAttribute('loading', 'lazy');
        expect(img).toHaveAttribute('decoding', 'async');
        expect(img).toHaveClass(
            'h-[4.25rem]',
            'w-[4.25rem]',
            'sm:h-[5.5rem]',
            'sm:w-[5.5rem]'
        );
        expect(screen.queryByTestId('ending-avatar-fallback')).toBeNull();
    });

    it('shows the fallback tile after the image errors', async () => {
        renderAvatar({ avatarUrl: AVATAR_URL });

        await fireEvent.error(screen.getByTestId('ending-avatar-img'));

        expect(screen.queryByTestId('ending-avatar-img')).toBeNull();
        expect(
            screen.getByTestId('ending-avatar-fallback')
        ).toBeInTheDocument();
    });

    it('shows the img again when rerendered with a different URL', async () => {
        const { rerender } = renderAvatar({ avatarUrl: AVATAR_URL });

        await fireEvent.error(screen.getByTestId('ending-avatar-img'));
        expect(screen.queryByTestId('ending-avatar-img')).toBeNull();

        await rerender({ ...baseProps, avatarUrl: OTHER_AVATAR_URL });

        const img = screen.getByTestId('ending-avatar-img');
        expect(img).toHaveAttribute('src', OTHER_AVATAR_URL);
        expect(screen.queryByTestId('ending-avatar-fallback')).toBeNull();
    });

    it('keeps the fallback across unmount and remount with a shared failedUrls set', async () => {
        const failedUrls = new SvelteSet<string>();
        const first = renderAvatar({ avatarUrl: AVATAR_URL, failedUrls });

        await fireEvent.error(screen.getByTestId('ending-avatar-img'));
        expect(failedUrls.has(AVATAR_URL)).toBe(true);
        first.unmount();

        renderAvatar({ avatarUrl: AVATAR_URL, failedUrls });

        expect(screen.queryByTestId('ending-avatar-img')).toBeNull();
        expect(
            screen.getByTestId('ending-avatar-fallback')
        ).toBeInTheDocument();
    });
});
