import type { Locale } from '@aquila/stories';

type NotesText = {
    newNote: string;
    newNotes: { one: string; other: string };
};

/** Shared visible/announced toast headline, so the persistent live region
 *  and the replaceable visual toast cannot drift apart. */
export function noteToastHeadline(
    notes: NotesText,
    locale: Locale,
    count: number,
    single: boolean,
    singleLabel: string
): string {
    if (single) return singleLabel || notes.newNote;
    const template =
        new Intl.PluralRules(locale).select(count) === 'one'
            ? notes.newNotes.one
            : notes.newNotes.other;
    return template.replace('{count}', String(count));
}
