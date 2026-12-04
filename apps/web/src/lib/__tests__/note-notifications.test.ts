import { describe, expect, it } from 'vitest';
import type { CharacterNotesView } from '../character-notes';
import type { MysteryNotesView } from '../mystery-notes';
import {
    createNoteNotificationStore,
    diff,
    itemRevealKeys,
    markOpened,
    NOTE_NOTIFICATIONS_KEY,
    revealKeys,
    seed,
    unopened,
} from '../note-notifications';

class FakeStorage implements Storage {
    private readonly map = new Map<string, string>();
    failReads = false;
    failWrites = false;

    get length(): number {
        return this.map.size;
    }

    clear(): void {
        this.map.clear();
    }

    getItem(key: string): string | null {
        if (this.failReads) throw new Error('storage read failed');
        return this.map.get(key) ?? null;
    }

    key(index: number): string | null {
        return [...this.map.keys()][index] ?? null;
    }

    removeItem(key: string): void {
        this.map.delete(key);
    }

    setItem(key: string, value: string): void {
        if (this.failWrites) throw new Error('storage write failed');
        this.map.set(key, value);
    }
}

const characterView: CharacterNotesView = {
    characters: [
        {
            id: 'li_jie',
            hidden: false,
            met: true,
            nameKnown: true,
            label: 'Li Jie',
            facts: [{ id: 'age', text: 'Seventeen', act: 'Act 1' }],
            factCount: 2,
        },
        {
            id: 'emi',
            hidden: false,
            met: false,
            nameKnown: false,
            label: null,
            facts: [],
            factCount: 1,
        },
    ],
    metCount: 1,
};

const mysteryView: MysteryNotesView = {
    mysteries: [
        { id: 'long_tunnel', state: 'undiscovered' },
        {
            id: 'mirror',
            state: 'open',
            title: 'Mirror Mystery',
            icon: 'moon',
            question: 'Who broke the mirror?',
            clues: [{ id: 'shard', text: 'Shard', act: 'Act 2' }],
            clueCount: 2,
        },
        {
            id: 'ring',
            state: 'solved',
            title: 'The Ring',
            icon: 'orbit',
            question: 'Where is the ring?',
            clues: [{ id: 'engraving', text: 'E', act: 'Act 1' }],
            clueCount: 1,
            answer: 'In the book',
            answerAct: 'Final',
        },
    ],
    total: 3,
};

function savedRecord(storage: FakeStorage): {
    version: number;
    announced: string[];
    opened: string[];
} {
    return JSON.parse(storage.getItem(NOTE_NOTIFICATIONS_KEY) ?? '{}');
}

describe('revealKeys', () => {
    it('derives stable keys from the filtered views only', () => {
        expect(
            revealKeys('train_adventure', characterView, mysteryView)
        ).toEqual(
            new Set([
                'train_adventure/c/li_jie/met',
                'train_adventure/c/li_jie/name',
                'train_adventure/c/li_jie/fact/age',
                'train_adventure/m/mirror/open',
                'train_adventure/m/mirror/clue/shard',
                'train_adventure/m/ring/open',
                'train_adventure/m/ring/clue/engraving',
                'train_adventure/m/ring/answer',
            ])
        );
    });

    it('contributes the implied open key for clue-first discoveries', () => {
        const view: MysteryNotesView = {
            mysteries: [
                {
                    id: 'mirror',
                    state: 'open',
                    title: 'Mirror Mystery',
                    icon: 'moon',
                    question: 'Who broke the mirror?',
                    clues: [{ id: 'shard', text: 'Shard', act: 'Act 2' }],
                    clueCount: 2,
                },
            ],
            total: 1,
        };

        expect(
            revealKeys('story', { characters: [], metCount: 0 }, view)
        ).toEqual(
            new Set(['story/m/mirror/open', 'story/m/mirror/clue/shard'])
        );
    });
});

describe('pure set operations', () => {
    it('seeds reached keys into announced silently and idempotently', () => {
        const announced = new Set<string>();
        seed(new Set(['s/c/a/met', 's/m/x/open']), announced);
        expect([...announced].sort()).toEqual(['s/c/a/met', 's/m/x/open']);

        seed(new Set(['s/c/a/met']), announced);
        expect(announced.size).toBe(2);
    });

    it('returns each fresh set exactly once', () => {
        const announced = new Set<string>();
        seed(new Set(['s/c/a/met']), announced);

        const reached = new Set(['s/c/a/met', 's/c/b/met', 's/m/x/open']);
        expect(diff(reached, announced)).toEqual(
            new Set(['s/c/b/met', 's/m/x/open'])
        );
        expect(announced.size).toBe(3);
        expect(diff(reached, announced)).toEqual(new Set());
    });

    it('never replays a note that relocked under a partial scene', () => {
        const announced = new Set<string>();
        seed(new Set(['s/c/a/met', 's/c/a/fact/age']), announced);

        expect(diff(new Set(['s/c/a/met']), announced)).toEqual(new Set());

        expect(
            diff(new Set(['s/c/a/met', 's/c/a/fact/age']), announced)
        ).toEqual(new Set());
    });

    it('marks only the item keys, leaving other items New', () => {
        const announced = new Set<string>();
        const opened = new Set<string>();
        seed(new Set(['s/c/a/met', 's/c/a/fact/age', 's/c/b/met']), announced);

        markOpened(
            itemRevealKeys(new Set(['s/c/a/met', 's/c/a/fact/age']), 's/c/a'),
            opened,
            announced
        );
        expect([...opened].sort()).toEqual(['s/c/a/fact/age', 's/c/a/met']);
        expect(
            unopened(
                new Set(['s/c/a/met', 's/c/a/fact/age', 's/c/b/met']),
                opened
            )
        ).toEqual(new Set(['s/c/b/met']));
    });

    it('treats opened keys as announced', () => {
        const announced = new Set<string>();
        const opened = new Set<string>();

        markOpened(new Set(['s/c/a/met']), opened, announced);
        expect(announced).toEqual(new Set(['s/c/a/met']));
        expect(diff(new Set(['s/c/a/met']), announced)).toEqual(new Set());
    });

    it('unopened is the dot: reached minus opened, mutating nothing', () => {
        const opened = new Set(['s/c/a/met']);
        const reached = new Set(['s/c/a/met', 's/m/x/open']);

        expect(unopened(reached, opened)).toEqual(new Set(['s/m/x/open']));
        expect(opened.size).toBe(1);
    });

    it('filters one item by its stable key prefix', () => {
        const reached = new Set([
            's/c/a/met',
            's/c/a/name',
            's/c/ab/met',
            's/m/x/open',
        ]);
        expect(itemRevealKeys(reached, 's/c/a')).toEqual(
            new Set(['s/c/a/met', 's/c/a/name'])
        );
        expect(itemRevealKeys(reached, 's/m/x')).toEqual(
            new Set(['s/m/x/open'])
        );
    });
});

describe('createNoteNotificationStore', () => {
    it('persists immediately after each operation, recreatable from storage', () => {
        const storage = new FakeStorage();

        createNoteNotificationStore(storage).seed(new Set(['s/c/a/met']));
        const afterSeed = createNoteNotificationStore(storage);
        expect(afterSeed.announced).toEqual(new Set(['s/c/a/met']));
        expect(afterSeed.opened.size).toBe(0);

        const differ = createNoteNotificationStore(storage);
        const fresh = differ.diff(new Set(['s/c/a/met', 's/m/x/open']));
        expect([...fresh]).toEqual(['s/m/x/open']);
        const afterDiff = createNoteNotificationStore(storage);
        expect(afterDiff.announced).toEqual(
            new Set(['s/c/a/met', 's/m/x/open'])
        );
        expect(afterDiff.diff(new Set(['s/c/a/met', 's/m/x/open']))).toEqual(
            new Set()
        );
        // Announcing is not opening: diff alone leaves both keys in the dot.
        expect(
            afterDiff.unopened(new Set(['s/c/a/met', 's/m/x/open']))
        ).toEqual(new Set(['s/c/a/met', 's/m/x/open']));

        createNoteNotificationStore(storage).markOpened(
            new Set(['s/m/x/open'])
        );
        const reloaded = createNoteNotificationStore(storage);
        expect(reloaded.opened).toEqual(new Set(['s/m/x/open']));
        expect(reloaded.announced).toEqual(
            new Set(['s/c/a/met', 's/m/x/open'])
        );
        // Announcing is not opening: the seeded key is still in the dot.
        expect(reloaded.unopened(new Set(['s/c/a/met', 's/m/x/open']))).toEqual(
            new Set(['s/c/a/met'])
        );
        expect(savedRecord(storage).version).toBe(1);
    });

    it('reconciles a stale store with a concurrent store on the same storage', () => {
        const storage = new FakeStorage();
        const active = createNoteNotificationStore(storage);
        const stale = createNoteNotificationStore(storage);

        active.diff(new Set(['s/c/a/met']));

        // The stale store's snapshot predates the active store's write, and
        // its reached set already includes the other tab's announced key: the
        // reconcile must happen BEFORE diff computes fresh, not only at
        // write time.
        const fresh = stale.diff(new Set(['s/c/a/met', 's/m/x/open']));
        expect([...fresh]).toEqual(['s/m/x/open']);

        const record = savedRecord(storage);
        expect(new Set(record.announced)).toEqual(
            new Set(['s/c/a/met', 's/m/x/open'])
        );
        // Nor may the stale store re-announce the active store's key.
        expect(stale.diff(new Set(['s/c/a/met', 's/m/x/open']))).toEqual(
            new Set()
        );
    });

    it('absorbs persisted keys on a page-restore show without dropping in-memory sets', () => {
        const storage = new FakeStorage();
        const store = createNoteNotificationStore(storage);
        store.seed(new Set(['s/c/a/met']));

        // Another document (standalone Notes) grew the persisted record
        // while this page was page-hidden; a BFCache restore brings the old
        // in-memory sets back.
        const other = createNoteNotificationStore(storage);
        other.markOpened(new Set(['s/c/a/met']));
        other.seed(new Set(['s/m/x/open']));

        store.absorbPersisted();
        // Union-only: the other document's keys merged in...
        expect(store.opened).toEqual(new Set(['s/c/a/met']));
        expect(new Set(store.announced)).toEqual(
            new Set(['s/c/a/met', 's/m/x/open'])
        );
        // ...and the fresh diff no longer replays them.
        expect(store.diff(new Set(['s/c/a/met', 's/m/x/open']))).toEqual(
            new Set()
        );
    });

    it('absorbPersisted survives failing storage reads without changes', () => {
        const storage = new FakeStorage();
        const store = createNoteNotificationStore(storage);
        store.seed(new Set(['s/c/a/met']));
        storage.failReads = true;
        expect(() => store.absorbPersisted()).not.toThrow();
        expect(new Set(store.announced)).toEqual(new Set(['s/c/a/met']));
    });

    it('absorbs opened keys into announced when hydrating a legacy record', () => {
        const storage = new FakeStorage();
        storage.setItem(
            NOTE_NOTIFICATIONS_KEY,
            JSON.stringify({
                version: 1,
                announced: [],
                opened: ['s/m/x/open'],
            })
        );

        const store = createNoteNotificationStore(storage);
        expect(store.opened).toEqual(new Set(['s/m/x/open']));
        expect(store.announced).toEqual(new Set(['s/m/x/open']));
        // Opened is announced, so the key cannot replay.
        expect(store.diff(new Set(['s/m/x/open']))).toEqual(new Set());
    });

    it('starts from empty sets on a malformed record and rewrites it', () => {
        const broken = new FakeStorage();
        broken.setItem(NOTE_NOTIFICATIONS_KEY, '{not json');
        const store = createNoteNotificationStore(broken);
        expect(store.announced.size).toBe(0);
        expect(store.opened.size).toBe(0);
        expect(store.diff(new Set(['s/c/a/met']))).toEqual(
            new Set(['s/c/a/met'])
        );
        expect(new Set(savedRecord(broken).announced)).toEqual(
            new Set(['s/c/a/met'])
        );

        const mistyped = new FakeStorage();
        mistyped.setItem(
            NOTE_NOTIFICATIONS_KEY,
            JSON.stringify({ version: 2, announced: 'nope', opened: 7 })
        );
        const other = createNoteNotificationStore(mistyped);
        expect(other.announced.size).toBe(0);
        expect(other.opened.size).toBe(0);
    });

    it('falls back to in-memory sets when reads throw', () => {
        const storage = new FakeStorage();
        storage.failReads = true;

        const store = createNoteNotificationStore(storage);
        expect(store.diff(new Set(['s/c/a/met']))).toEqual(
            new Set(['s/c/a/met'])
        );
        expect(store.announced.has('s/c/a/met')).toBe(true);
    });

    it('does not overwrite stored history while reads fail', () => {
        const storage = new FakeStorage();
        createNoteNotificationStore(storage).seed(new Set(['s/c/a/met']));
        const before = storage.getItem(NOTE_NOTIFICATIONS_KEY);
        const store = createNoteNotificationStore(storage);
        storage.failReads = true;

        expect(store.diff(new Set(['s/c/a/met', 's/m/b/open']))).toEqual(
            new Set(['s/m/b/open'])
        );
        expect(store.announced).toEqual(new Set(['s/c/a/met', 's/m/b/open']));
        storage.failReads = false;
        expect(storage.getItem(NOTE_NOTIFICATIONS_KEY)).toBe(before);

        store.seed(new Set(['s/m/c/open']));
        const record = savedRecord(storage);
        expect(new Set(record.announced)).toEqual(
            new Set(['s/c/a/met', 's/m/b/open', 's/m/c/open'])
        );
    });

    it('keeps working in memory when writes throw', () => {
        const storage = new FakeStorage();
        storage.failWrites = true;

        const store = createNoteNotificationStore(storage);
        expect(() => store.seed(new Set(['s/c/a/met']))).not.toThrow();
        expect(store.announced.has('s/c/a/met')).toBe(true);
        expect(store.diff(new Set(['s/c/a/met']))).toEqual(new Set());
    });

    it('works entirely in memory without storage', () => {
        const store = createNoteNotificationStore(null);
        store.seed(new Set(['s/c/a/met']));
        expect(store.diff(new Set(['s/c/a/met', 's/m/x/open']))).toEqual(
            new Set(['s/m/x/open'])
        );
        store.markOpened(new Set(['s/m/x/open']));
        // Announcing is not opening: the seeded key stays in the dot.
        expect(store.unopened(new Set(['s/c/a/met', 's/m/x/open']))).toEqual(
            new Set(['s/c/a/met'])
        );
    });
});
