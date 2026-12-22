import type { Locale, Translations } from '@aquila/stories';
import type {
    StoryAccent,
    StoryCatalogEntry,
    StoryEnding,
} from '@aquila/stories/catalog';
import { actLabel, extractActName } from './act-navigation';
import { assetHostUrl } from './asset-host';
import {
    startedStoryCards,
    summarizeProgress,
    type ProgressSummary,
} from './progress-summary';
import type { StoryProgress } from './story-progress-store';
import {
    foundEndingIds,
    readerHref,
    type StoryCardModel,
} from './story-select';

export interface LockedEndingSlot {
    n: number;
    locked: true;
}

export interface FoundEndingSlot {
    n: number;
    locked: false;
    id: string;
    kind: string;
    name: string;
    summary: string | undefined;
    avatarUrl: string | undefined;
    href: string;
}

export type EndingSlot = LockedEndingSlot | FoundEndingSlot;

export interface EndingGalleryStory {
    card: StoryCardModel;
    complete: boolean;
    notStarted: boolean;
    slots: EndingSlot[];
}

export interface EndingGalleryModel {
    summary: ProgressSummary;
    stories: EndingGalleryStory[];
    /** Most recently read story id from the catalog-ordered input cards, so
     *  selection ties match My Progress (`startedStoryCards(cards)[0]`). */
    recentStoryId: string | null;
}

export interface EndingScreenModel {
    ending: FoundEndingSlot; // kind, name, summary, avatarUrl (href unused here)
    accent: StoryAccent; // entry.accent, for the avatar tile and kind color
    /** Listed endings found, or null when this reach was never recorded
     *  (a replay or a failed write), so the dialog does not claim progress
     *  the gallery does not have. */
    found: number | null;
    total: number;
}

/** The unlocked slot for one listed ending, shared by the gallery grid and
 *  the reader's ending dialog so the two cannot disagree. */
export function foundEndingSlot(
    storyId: string,
    ending: StoryEnding,
    n: number,
    locale: Locale,
    t: Translations,
    assetBaseUrl: string | undefined
): FoundEndingSlot {
    return {
        n,
        locked: false,
        id: ending.id,
        kind: actLabel(extractActName(ending.id), t),
        name: ending.title[locale],
        summary: ending.summary?.[locale],
        avatarUrl: assetHostUrl(
            `vn/endings/${storyId}/${ending.id}.webp`,
            assetBaseUrl
        ),
        href: readerHref(
            locale,
            storyId,
            {
                sceneId: ending.id,
                dialogueIndex: 0,
            },
            { replay: true }
        ),
    };
}

function buildStory(
    card: StoryCardModel,
    locale: Locale,
    t: Translations,
    assetBaseUrl: string | undefined
): EndingGalleryStory {
    const storyId = card.entry.id;
    const found = new Set(foundEndingIds(card.entry, card.progress));
    const slots = card.entry.endings.map((ending, index): EndingSlot => {
        const n = index + 1;
        if (!found.has(ending.id)) return { n, locked: true };
        return foundEndingSlot(storyId, ending, n, locale, t, assetBaseUrl);
    });
    return {
        card,
        complete:
            card.endingsTotal > 0 && card.endingsFound >= card.endingsTotal,
        notStarted: card.progress === null,
        slots,
    };
}

/**
 * Achievement-style gallery model for `/[locale]/endings`. Pure: page totals
 * come from `summarizeProgress(cards)` and per-story counts from each card,
 * so the gallery can never disagree with My Progress. Sagas lead the rail,
 * then quick reads, each group in the input (catalog) order.
 */
export function buildEndingGallery(
    cards: StoryCardModel[],
    locale: Locale,
    t: Translations,
    { assetBaseUrl }: { assetBaseUrl?: string } = {}
): EndingGalleryModel {
    const ordered = [
        ...cards.filter(card => card.entry.format === 'saga'),
        ...cards.filter(card => card.entry.format !== 'saga'),
    ];
    return {
        summary: summarizeProgress(cards),
        stories: ordered.map(card => buildStory(card, locale, t, assetBaseUrl)),
        recentStoryId: startedStoryCards(cards)[0]?.entry.id ?? null,
    };
}

/**
 * Ending-screen model for the reader's ending dialog: the reached scene's
 * slot plus how many of the story's listed endings are found. The current
 * scene counts only when the passed progress already records it; otherwise
 * `found` is null so replayed or unsaved reaches do not invent progress.
 * Null when the scene is not on the entry's ending list — the shell then
 * renders the plain ending dialog.
 */
export function buildEndingScreen(
    entry: StoryCatalogEntry | undefined,
    sceneId: string,
    progress: Pick<StoryProgress, 'endings'> | null,
    locale: Locale,
    t: Translations,
    { assetBaseUrl }: { assetBaseUrl?: string } = {}
): EndingScreenModel | null {
    if (!entry) return null;
    const index = entry.endings.findIndex(ending => ending.id === sceneId);
    if (index === -1) return null;
    return {
        ending: foundEndingSlot(
            entry.id,
            entry.endings[index],
            index + 1,
            locale,
            t,
            assetBaseUrl
        ),
        accent: entry.accent,
        found: progress?.endings.includes(sceneId)
            ? foundEndingIds(entry, progress).length
            : null,
        total: entry.endings.length,
    };
}

function firstStory(gallery: EndingGalleryModel): EndingGalleryStory | null {
    return (
        gallery.stories.find(story => story.card.entry.format === 'saga') ??
        gallery.stories[0] ??
        null
    );
}

/** The gallery's selected story: a valid `?story=`, else the most recently
 *  read story, else the first saga. */
export function pickSelectedStory(
    gallery: EndingGalleryModel,
    storyId?: string | null
): EndingGalleryStory | null {
    const requested = storyId
        ? gallery.stories.find(story => story.card.entry.id === storyId)
        : undefined;
    if (requested) return requested;
    if (gallery.recentStoryId) {
        const recent = gallery.stories.find(
            story => story.card.entry.id === gallery.recentStoryId
        );
        if (recent) return recent;
    }
    return firstStory(gallery);
}
