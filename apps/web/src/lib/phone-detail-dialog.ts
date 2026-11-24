import { focusTrap } from './focus-trap';

/** Stable element ids for the Notes tab buttons owned by NotesContent. */
export const NOTES_TAB_IDS = {
    characters: 'notes-tab-characters',
    mysteries: 'notes-tab-mysteries',
} as const;

/**
 * Shared behavior for the Notes views' full-screen phone detail: a native
 * modal with a focus trap, Tab/Escape containment (so the enclosing sheet
 * never sees them) and an automatic close when the viewport leaves the
 * phone breakpoint. On close, focus moves to the tile returned by
 * `findRestoreTarget` — resolved at close time, after the dialog has left
 * the DOM — regardless of which control happened to be focused when a
 * programmatic target opened the detail; each view keys its own tile by a
 * non-spoiling attribute. Returns the action cleanup.
 */
export function phoneDetailDialog(
    dialog: HTMLDialogElement,
    options: {
        findRestoreTarget?: () => HTMLElement | null;
        onClose: () => void;
    }
) {
    const trap = focusTrap(dialog, {
        enabled: true,
        restoreFocus: null,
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
        options.findRestoreTarget?.()?.focus();
        options.onClose();
    };
}
