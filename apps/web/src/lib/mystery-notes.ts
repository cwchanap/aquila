import type {
    Locale,
    MysteryIcon,
    StoryNotes,
    Translations,
} from '@aquila/stories';
import { actLabel, extractActName } from './act-navigation';
import {
    reachedEvents,
    type CharacterNotesLivePosition,
    type Flow,
    type Progress,
    type ReachedEvents,
} from './character-notes';

export interface MysteryNotesClueView {
    id: string;
    text: string;
    /** Localized act provenance from the deterministic unlocking scene. */
    act: string;
}

/** Safe card fields shared by the open and solved states. */
export interface DiscoveredMysteryView {
    id: string;
    state: 'open' | 'solved';
    title: string;
    icon: MysteryIcon;
    question: string;
    /** Reached clues only; unreached clues stay hidden even when solved. */
    clues: MysteryNotesClueView[];
    /** Total authored clue count, so the UI can render anonymous pips. */
    clueCount: number;
}

export interface OpenMysteryView extends DiscoveredMysteryView {
    state: 'open';
}

export interface SolvedMysteryView extends DiscoveredMysteryView {
    state: 'solved';
    answer: string;
    answerAct: string;
}

/** An undiscovered mystery exposes nothing spoiler-bearing, not even a count. */
export interface UndiscoveredMysteryView {
    id: string;
    state: 'undiscovered';
}

export type MysteryNotesMysteryView =
    UndiscoveredMysteryView | OpenMysteryView | SolvedMysteryView;

export interface MysteryNotesView {
    mysteries: MysteryNotesMysteryView[];
    /** Every mystery in the story, so the UI can render anonymous slots. */
    total: number;
}

/**
 * Spoiler-safe mystery notes for one reading position, mirroring
 * `selectCharacterNotes`. Undiscovered mysteries carry only their id; open
 * ones expose the safe card (title, question, reached clues, act labels) but
 * never the answer; solved ones add the answer and its act. A clue-first or
 * answer-first branch immediately exposes the mystery — an explicit open
 * event is not required — and an unanswered mystery stays open. Pure; no
 * storage or dialogue imports.
 */
export function selectMysteryNotes({
    notes,
    flow,
    progress,
    live,
    locale,
    t,
    gate,
}: {
    notes: StoryNotes;
    flow: Flow;
    progress?: Progress | null;
    live?: CharacterNotesLivePosition | null;
    locale: Locale;
    t: Translations;
    /** Pre-computed spoiler boundary; see selectCharacterNotes. */
    gate?: ReachedEvents | null;
}): MysteryNotesView {
    const { isReached, byDepth } = gate ?? reachedEvents(flow, progress, live);

    const mysteries: MysteryNotesMysteryView[] = [];
    for (const mystery of notes.mysteries) {
        const reached = notes.mysteryEvents.filter(
            event => event.mysteryId === mystery.id && isReached(event)
        );
        if (reached.length === 0) {
            mysteries.push({ id: mystery.id, state: 'undiscovered' });
            continue;
        }

        const clues: MysteryNotesClueView[] = [];
        for (const clue of mystery.clues) {
            const unlock = reached
                .filter(
                    event => event.kind === 'clue' && event.clueId === clue.id
                )
                .sort(byDepth)[0];
            if (!unlock) continue;
            clues.push({
                id: clue.id,
                text: clue.text[locale],
                act: actLabel(extractActName(unlock.sceneId), t),
            });
        }

        const safe: Omit<DiscoveredMysteryView, 'state'> = {
            id: mystery.id,
            title: mystery.title[locale],
            icon: mystery.icon,
            question: mystery.question[locale],
            clues,
            clueCount: mystery.clues.length,
        };

        const answerEvent = reached
            .filter(event => event.kind === 'answer')
            .sort(byDepth)[0];
        // An answer marker without authored answer text stays open.
        if (answerEvent && mystery.answer) {
            mysteries.push({
                ...safe,
                state: 'solved',
                answer: mystery.answer[locale],
                answerAct: actLabel(extractActName(answerEvent.sceneId), t),
            });
        } else {
            mysteries.push({ ...safe, state: 'open' });
        }
    }

    return { mysteries, total: mysteries.length };
}
