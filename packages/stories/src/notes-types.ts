import type { FlowConfig } from './flow-types';
import type { Locale } from './translations';

/** A note string filled for every reading locale at compile time (zh fallback). */
export type StoryNoteText = Record<Locale, string>;

export type StoryNoteEventKind = 'speech' | 'met' | 'name' | 'fact';

/**
 * A compact, compiled unlock event. Notes never carry source paths; source
 * locations stay in compiler diagnostics.
 */
export interface StoryNoteEvent {
    sceneId: string;
    /** Zero-based index of the dialogue entry the marker applies to. */
    entryIndex: number;
    characterId: string;
    /**
     * `speech`: the first implicit spoken meet for this character in this
     * scene. `met`/`name`/`fact`: an explicit unlock fence.
     */
    kind: StoryNoteEventKind;
    /** `speech`: visible speaker labels from that entry in each locale. */
    labels?: StoryNoteText;
    /** `fact`: the unlocked fact id. */
    factId?: string;
}

export interface StoryNoteFact {
    id: string;
    text: StoryNoteText;
}

export interface StoryNoteCharacter {
    id: string;
    hidden: boolean;
    /** Canonical name. Reveal it only once a `name` event is reached. */
    name: StoryNoteText;
    /**
     * Authored label for a character met by an explicit `.met` marker before
     * speaking. Speech-derived labels live on `speech` events instead; when
     * neither exists the UI shows its generic anonymous label.
     */
    knownAs?: StoryNoteText;
    facts: StoryNoteFact[];
}

export interface StoryNotes {
    storyId: string;
    characters: StoryNoteCharacter[];
    events: StoryNoteEvent[];
    /** Compiled mystery cards; empty when the story defines none. */
    mysteries: StoryMystery[];
    /** Compiled mystery unlock events; empty when the story has none. */
    mysteryEvents: StoryMysteryEvent[];
}

/** Icons a mystery card may use; web maps them exhaustively to components. */
export const MYSTERY_ICONS = [
    'orbit',
    'tornado',
    'moon',
    'moon-star',
    'eclipse',
    'hourglass',
    'map-pin',
] as const;

export type MysteryIcon = (typeof MYSTERY_ICONS)[number];

export type StoryMysteryEventKind = 'open' | 'clue' | 'answer';

/** A compact mystery unlock event; mystery events never carry a characterId. */
export interface StoryMysteryEvent {
    sceneId: string;
    /** Zero-based index of the dialogue entry the marker applies to. */
    entryIndex: number;
    mysteryId: string;
    kind: StoryMysteryEventKind;
    /** `clue`: the unlocked clue id. */
    clueId?: string;
}

export interface StoryMystery {
    id: string;
    icon: MysteryIcon;
    title: StoryNoteText;
    question: StoryNoteText;
    /** Present only when the mystery has an authored answer. */
    answer?: StoryNoteText;
    clues: StoryNoteFact[];
}

/** What the lazy notes importer resolves: the small notes payload plus the
 *  locale-independent flow used by the spoiler-safe selector. */
export interface StoryNotesPayload {
    notes: StoryNotes;
    flow: FlowConfig;
}
