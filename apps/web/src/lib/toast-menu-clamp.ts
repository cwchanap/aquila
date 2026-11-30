/**
 * Shared phone-toast menu-clamp predicate.
 *
 * ReaderShell clamps the active phone text toast to the persistent menu
 * toggle's bottom line ONLY when the toast's horizontal span reaches the
 * trigger; MobileNovelReader's toolbar-window budget must grow to that
 * clamped line on exactly the same condition (and the same rounded line),
 * so the decision lives here once instead of being mirrored in both
 * components.
 */

/**
 * The clamped toast top line, or 0 when the toast stays anchored below
 * the toolbar: a toast whose horizontal span never reaches the menu
 * trigger (wide landscape viewports keep the right-aligned toast beside
 * it) is never clamped, no matter where its top lands numerically.
 */
export function toastMenuClampLine(
    toastRect: { left: number } | null | undefined,
    menuRect: { right: number; bottom: number } | null | undefined
): number {
    return toastRect && menuRect && toastRect.left < menuRect.right
        ? Math.ceil(menuRect.bottom)
        : 0;
}
