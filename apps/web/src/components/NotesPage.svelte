<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import type { Locale, StoryNotesPayload } from '@aquila/stories';
  import { hasStoryNotes, isRegisteredStoryId, loadStoryNotes } from '@aquila/stories/async';
  import { getTranslations } from '@aquila/stories/translations';
  import type { AuthState } from '@/lib/auth-utils';
  import { StoryProgressView } from '@/lib/story-progress-view.svelte';
  import { selectCharacterNotes } from '@/lib/character-notes';
  import { selectMysteryNotes } from '@/lib/mystery-notes';
  import { itemRevealKeys, revealKeys } from '@/lib/note-notifications';
  import {
    absorbPersistedNoteNotifications,
    getNoteNotifications,
    markNoteOpened,
    noteOpenedVersion,
  } from '@/lib/note-notifications-store.svelte';
  import NotesContent from './NotesContent.svelte';

  let { storyId, locale, authState, userId, tab }: {
    storyId: string; locale: Locale; authState: AuthState; userId: string | null;
    tab?: 'characters' | 'mysteries';
  } = $props();
  const progress = new StoryProgressView(untrack(() => ({ locale, authState, userId })));
  let supported = $derived(isRegisteredStoryId(storyId) && hasStoryNotes(storyId));
  let t = $derived(getTranslations(locale));
  let payload = $state.raw<StoryNotesPayload | null>(null);
  let failed = $state(false);
  onMount(() => {
    if (!supported) return;
    // A page-restore (BFCache) show must merge the persisted record back in,
    // so New tags reflect what the reader sheet opened meanwhile.
    const handlePageShow = (event: PageTransitionEvent): void => {
      if (event.persisted) absorbPersistedNoteNotifications();
    };
    window.addEventListener('pageshow', handlePageShow);
    const cleanup = progress.mount();
    let active = true;
    loadStoryNotes(storyId).then(value => {
      if (active) payload = value;
    }).catch(() => {
      if (active) failed = true;
    });
    return () => {
      active = false;
      window.removeEventListener('pageshow', handlePageShow);
      cleanup();
    };
  });
  let model = $derived(payload ? selectCharacterNotes({
    ...payload, progress: progress.progress[storyId], locale, t,
  }) : null);
  let mysteryModel = $derived(payload ? selectMysteryNotes({
    ...payload, progress: progress.progress[storyId], locale, t,
  }) : null);

  // Same persisted per-device store as the reader: New tags and viewed keys
  // stay in sync across the standalone page and the reader sheet.
  const item = (kind: 'characters' | 'mysteries', id: string): string | null => {
    if (!model || !mysteryModel) return null;
    return `${storyId}/${kind === 'characters' ? 'c' : 'm'}/${id}`;
  };

  function isNew(kind: 'characters' | 'mysteries', id: string): boolean {
    void noteOpenedVersion();
    const key = item(kind, id);
    if (!key || !model || !mysteryModel) return false;
    const reached = revealKeys(storyId, model, mysteryModel);
    return getNoteNotifications().unopened(itemRevealKeys(reached, key)).size > 0;
  }

  /** Per-fact New: the key must be reached AND still unopened. */
  function isNewFact(characterId: string, factId: string): boolean {
    void noteOpenedVersion();
    if (!model || !mysteryModel) return false;
    const reached = revealKeys(storyId, model, mysteryModel);
    return getNoteNotifications().unopened(reached).has(
      `${storyId}/c/${characterId}/fact/${factId}`
    );
  }

  /** Per-clue New: the key must be reached AND still unopened. */
  function isNewClue(mysteryId: string, clueId: string): boolean {
    void noteOpenedVersion();
    if (!model || !mysteryModel) return false;
    const reached = revealKeys(storyId, model, mysteryModel);
    return getNoteNotifications().unopened(reached).has(
      `${storyId}/m/${mysteryId}/clue/${clueId}`
    );
  }

  function onOpened(kind: 'characters' | 'mysteries', id: string): void {
    const key = item(kind, id);
    if (!key || !model || !mysteryModel) return;
    const reached = revealKeys(storyId, model, mysteryModel);
    markNoteOpened(itemRevealKeys(reached, key));
  }
</script>

{#if !supported}
  <div class="rounded-2xl border border-white/20 bg-slate-950/40 p-8 text-center text-white">
    <p>{t.notes.chooseStory}</p>
    <a class="mt-4 inline-block rounded-full bg-white px-5 py-3 font-semibold text-slate-900" href={`/${locale}/stories`}>{t.notes.browseStories}</a>
  </div>
{:else if failed}
  <p role="alert" class="text-white">{t.notes.error}</p>
{:else if model && mysteryModel}
  <NotesContent {locale} characterModel={model} {mysteryModel} {tab} {onOpened} {isNew} {isNewFact} {isNewClue} />
{:else}
  <p role="status" class="text-white">{t.notes.loading}</p>
{/if}
