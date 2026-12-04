import type { CharacterNotesView } from './character-notes';
import type { MysteryNotesView } from './mystery-notes';
import { getBrowserStorage } from './reader-mode';

/** Persistent record key; stable reveal keys already scope by story. */
export const NOTE_NOTIFICATIONS_KEY = 'aquila:note-notifications:v1';

/**
 * Notification reveal keys derived from the already spoiler-filtered views,
 * never raw events. Stable formats:
 *
 * - `storyId/c/<id>/met`, `storyId/c/<id>/name`, `storyId/c/<id>/fact/<factId>`
 * - `storyId/m/<id>/open`, `storyId/m/<id>/clue/<clueId>`, `storyId/m/<id>/answer`
 *
 * A clue-first or answer-first discovery contributes the implied open key
 * plus the reached clue/answer; repeated events deduplicate through the Set.
 */
export function revealKeys(
    storyId: string,
    characterView: CharacterNotesView,
    mysteryView: MysteryNotesView
): Set<string> {
    const keys = new Set<string>();
    for (const character of characterView.characters) {
        if (!character.met) continue;
        keys.add(`${storyId}/c/${character.id}/met`);
        if (character.nameKnown) {
            keys.add(`${storyId}/c/${character.id}/name`);
        }
        for (const fact of character.facts) {
            keys.add(`${storyId}/c/${character.id}/fact/${fact.id}`);
        }
    }
    for (const mystery of mysteryView.mysteries) {
        if (mystery.state === 'undiscovered') continue;
        keys.add(`${storyId}/m/${mystery.id}/open`);
        for (const clue of mystery.clues) {
            keys.add(`${storyId}/m/${mystery.id}/clue/${clue.id}`);
        }
        if (mystery.state === 'solved') {
            keys.add(`${storyId}/m/${mystery.id}/answer`);
        }
    }
    return keys;
}

/** The keys of one note item (`storyId/c/<id>` or `storyId/m/<id>`), so
 *  markOpened can clear a single item while others stay New. */
export function itemRevealKeys(
    reached: ReadonlySet<string>,
    item: string
): Set<string> {
    const prefix = `${item}/`;
    const keys = new Set<string>();
    for (const key of reached) {
        if (key.startsWith(prefix)) keys.add(key);
    }
    return keys;
}

/** Silent initialization: reached keys become announced without any toast. */
export function seed(
    reached: ReadonlySet<string>,
    announced: Set<string>
): void {
    for (const key of reached) announced.add(key);
}

/** fresh = reached − announced; announced absorbs the fresh set. */
export function diff(
    reached: ReadonlySet<string>,
    announced: Set<string>
): Set<string> {
    const fresh = new Set<string>();
    for (const key of reached) {
        if (!announced.has(key)) fresh.add(key);
    }
    for (const key of fresh) announced.add(key);
    return fresh;
}

/** Opening a detail marks its currently reached keys opened and announced. */
export function markOpened(
    itemReached: ReadonlySet<string>,
    opened: Set<string>,
    announced: Set<string>
): void {
    for (const key of itemReached) {
        opened.add(key);
        announced.add(key);
    }
}

/** The dot: reached minus opened. Never mutates. */
export function unopened(
    reached: ReadonlySet<string>,
    opened: ReadonlySet<string>
): Set<string> {
    const pending = new Set<string>();
    for (const key of reached) {
        if (!opened.has(key)) pending.add(key);
    }
    return pending;
}

export interface NoteNotificationStore {
    /** Reveal keys already observed or silently seeded. Monotonic. */
    readonly announced: Set<string>;
    /** Reveal keys whose details were actually viewed. Monotonic. */
    readonly opened: Set<string>;
    seed(reached: ReadonlySet<string>): void;
    diff(reached: ReadonlySet<string>): Set<string>;
    markOpened(itemReached: ReadonlySet<string>): void;
    unopened(reached: ReadonlySet<string>): Set<string>;
    /** Union-only re-read of the persisted record, for a page-restore
     *  (BFCache) show: another document's newer keys merge in; a failed
     *  read changes nothing and the in-memory sets stay. */
    absorbPersisted(): void;
}

interface NoteNotificationRecord {
    version: 1;
    announced: string[];
    opened: string[];
}

function readKeys(value: unknown): string[] {
    return Array.isArray(value)
        ? value.filter((key): key is string => typeof key === 'string')
        : [];
}

/** Malformed storage reads as empty; a failed read is distinguishable so a
 *  later write cannot replace existing keys with an incomplete snapshot. */
function readRecord(storage: Storage | null): NoteNotificationRecord | null {
    const empty: NoteNotificationRecord = {
        version: 1,
        announced: [],
        opened: [],
    };
    if (!storage) return empty;
    let raw: string;
    try {
        raw = storage.getItem(NOTE_NOTIFICATIONS_KEY) ?? '';
    } catch {
        return null;
    }
    try {
        const parsed = JSON.parse(
            raw
        ) as Partial<NoteNotificationRecord> | null;
        if (!parsed || parsed.version !== 1) return empty;
        return {
            version: 1,
            announced: readKeys(parsed.announced),
            opened: readKeys(parsed.opened),
        };
    } catch {
        return empty;
    }
}

/**
 * Persistent adapter over the pure set operations: one versioned JSON record
 * under NOTE_NOTIFICATIONS_KEY, degrading to in-memory sets for the session
 * on any read/parse/write failure.
 */
export function createNoteNotificationStore(
    storage: Storage | null = getBrowserStorage()
): NoteNotificationStore {
    const announced = new Set<string>();
    const opened = new Set<string>();

    // Opened is announced too; a legacy record may predate that invariant.
    const absorb = (saved: NoteNotificationRecord | null): void => {
        if (!saved) return;
        for (const key of saved.announced) announced.add(key);
        for (const key of saved.opened) {
            opened.add(key);
            announced.add(key);
        }
    };
    absorb(readRecord(storage));
    /** Re-read the persisted record before comparing or writing, so a
     *  concurrent tab's newer sets are unioned in (never removed): a stale
     *  snapshot can neither erase another tab's keys nor replay them. */
    // shortcut: simultaneous read–merge–write across two live tabs can drop one tab's keys, localStorage has no transaction primitive; upgrade to Web Locks only if multi-tab reading becomes a supported flow
    const reconcile = (): boolean => {
        const saved = readRecord(storage);
        if (!saved) return false;
        absorb(saved);
        return true;
    };

    const persist = (): void => {
        if (!reconcile()) return;
        if (!storage) return;
        try {
            const record: NoteNotificationRecord = {
                version: 1,
                announced: [...announced],
                opened: [...opened],
            };
            storage.setItem(NOTE_NOTIFICATIONS_KEY, JSON.stringify(record));
        } catch {
            // Keep the in-memory sets for this session.
        }
    };

    return {
        announced,
        opened,
        seed(reached) {
            const before = announced.size;
            seed(reached, announced);
            if (announced.size !== before) persist();
        },
        diff(reached) {
            reconcile();
            const fresh = diff(reached, announced);
            if (fresh.size > 0) persist();
            return fresh;
        },
        markOpened(itemReached) {
            const beforeAnnounced = announced.size;
            const beforeOpened = opened.size;
            markOpened(itemReached, opened, announced);
            if (
                announced.size !== beforeAnnounced ||
                opened.size !== beforeOpened
            ) {
                persist();
            }
        },
        unopened(reached) {
            return unopened(reached, opened);
        },
        absorbPersisted() {
            absorb(readRecord(storage));
        },
    };
}
