import {
    createNoteNotificationStore,
    type NoteNotificationStore,
} from './note-notifications';

/**
 * One lazily created, per-device notification store shared by the reader
 * shell and the standalone Notes page, so announced/opened sets stay in
 * sync across both surfaces without a reload. Created on first use so an
 * SSR/test import never touches localStorage.
 */
let instance: NoteNotificationStore | null = null;

export function getNoteNotifications(): NoteNotificationStore {
    if (!instance) instance = createNoteNotificationStore();
    return instance;
}

// Reactive counter bumped after every markOpened, so derived readers of the
// shared sets (dot, New tags) recompute even when the marking happened from
// another component (reader sheet vs standalone page).
let openedVersion = $state(0);

/** Read inside any reactive context that derives from `opened`. */
export function noteOpenedVersion(): number {
    return openedVersion;
}

/** Marks one note item's currently reached keys opened and announced. */
export function markNoteOpened(itemReached: ReadonlySet<string>): void {
    getNoteNotifications().markOpened(itemReached);
    openedVersion++;
}

/** Union-only re-read of the persisted record for a page-restore show
 *  (BFCache): another document's newer keys merge in, in-memory sets stay;
 *  bumps the version so dot/New derivations recompute. */
export function absorbPersistedNoteNotifications(): void {
    getNoteNotifications().absorbPersisted();
    openedVersion++;
}
