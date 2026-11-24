import { focusTrap } from './focus-trap';

/** Stable element ids for the Notes tab buttons owned by NotesContent. */
export const NOTES_TAB_IDS = {
    characters: 'notes-tab-characters',
    mysteries: 'notes-tab-mysteries',
} as const;

/**
 * Resolve the tile to restore focus to after a Notes phone detail closes:
 * the tapped button when a click opened the detail, otherwise the selected
 * item's tile found by stable `data-id` (a programmatic View target bypasses
 * the click handler), falling back to the active tab button when absent.
 */
export function notesRestoreTarget(
    scope: ParentNode,
    clicked: HTMLElement | null,
    id: string | null | undefined,
    tabId: string
): HTMLElement | null {
    if (clicked) return clicked;
    if (id) {
        for (const button of scope.querySelectorAll<HTMLElement>(
            'button[data-id]'
        )) {
            if (button.dataset.id === id) return button;
        }
    }
    return document.getElementById(tabId);
}

/**
 * Shared behavior for the Notes views' full-screen phone detail: a native
 * modal with a focus trap, Tab/Escape containment (so the enclosing sheet
 * never sees them) and an automatic close when the viewport leaves the
 * phone breakpoint. Returns the action cleanup.
 */
export function phoneDetailDialog(
    dialog: HTMLDialogElement,
    options: { restoreFocus?: HTMLElement | null; onClose: () => void }
) {
    const trap = focusTrap(dialog, {
        enabled: true,
        restoreFocus: options.restoreFocus ?? null,
    });
    dialog.showModal();
    dialog.querySelector<HTMLButtonElement>('button')?.focus();
    const stopSheetKeys = (event: KeyboardEvent) => {
        if (event.key === 'Tab' || event.key === 'Escape')
            event.stopPropagation();
    };
    const media = window.matchMedia('(max-width: 640px)');
    const onResize = () => {
        if (!media.matches) options.onClose();
    };
    dialog.addEventListener('keydown', stopSheetKeys);
    media.addEventListener?.('change', onResize);
    return () => {
        media.removeEventListener?.('change', onResize);
        dialog.removeEventListener('keydown', stopSheetKeys);
        dialog.close();
        trap.destroy();
        options.onClose();
    };
}
