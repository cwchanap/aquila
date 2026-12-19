import type { Locale, Translations } from '@aquila/stories';
import { actLabel, extractActName } from './act-navigation';
import { assetHostUrl } from './asset-host';
import {
    startedStoryCards,
    summarizeProgress,
    type ProgressSummary,
} from './progress-summary';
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
