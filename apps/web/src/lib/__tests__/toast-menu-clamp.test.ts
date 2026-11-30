import { describe, expect, it } from 'vitest';
import { toastMenuClampLine } from '../toast-menu-clamp';

describe('toastMenuClampLine', () => {
    it('clamps to the rounded menu bottom only when the toast reaches the menu horizontally', () => {
        // Fractional menu bottoms round UP: ReaderShell anchors at
        // Math.ceil(menuRect.bottom).
        expect(
            toastMenuClampLine({ left: 48 }, { right: 84, bottom: 83.5 })
        ).toBe(84);
    });

    it('keeps a wide landscape toast beside the menu unclamped', () => {
        // toast.left >= menu.right: no horizontal overlap, no clamp —
        // even though such a toast can sit numerically at the menu line.
        expect(
            toastMenuClampLine({ left: 84 }, { right: 84, bottom: 84 })
        ).toBe(0);
        expect(
            toastMenuClampLine({ left: 96 }, { right: 84, bottom: 84 })
        ).toBe(0);
    });

    it('handles missing rects as unclamped', () => {
        expect(toastMenuClampLine(null, { right: 84, bottom: 84 })).toBe(0);
        expect(toastMenuClampLine({ left: 0 }, null)).toBe(0);
        expect(toastMenuClampLine(null, null)).toBe(0);
    });
});
