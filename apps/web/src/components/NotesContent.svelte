<script lang="ts">
  import { untrack } from 'svelte';
  import type { Locale } from '@aquila/stories';
  import { getTranslations } from '@aquila/stories/translations';
  import type { CharacterNotesView } from '@/lib/character-notes';
  import type { MysteryNotesView } from '@/lib/mystery-notes';
  import { NOTES_TAB_IDS } from '@/lib/phone-detail-dialog';
  import Characters from './Characters.svelte';
  import Mysteries from './Mysteries.svelte';

  let {
    locale,
    characterModel,
    mysteryModel,
    tab,
    target = null,
    onOpened,
    isNew,
    portraitUrl,
    onMobileDetailChange,
  }: {
    locale: Locale;
    characterModel: CharacterNotesView;
    mysteryModel: MysteryNotesView;
    /** Initial tab, e.g. from the `?tab=mysteries` deep link. */
    tab?: 'characters' | 'mysteries';
    /** One-shot selection request; a new object is a new request. */
    target?: { kind: 'characters' | 'mysteries'; id: string } | null;
    onOpened?: (kind: 'characters' | 'mysteries', id: string) => void;
    isNew?: (kind: 'characters' | 'mysteries', id: string) => boolean;
    portraitUrl?: (characterId: string) => string | null;
    onMobileDetailChange?: (open: boolean) => void;
  } = $props();

  let t = $derived(getTranslations(locale).notes);
  let hasMysteries = $derived(mysteryModel.mysteries.length > 0);
  let activeTab = $state<'characters' | 'mysteries'>(tab ?? 'characters');

  // The Mysteries tab only exists for stories with authored mysteries.
  $effect(() => {
    if (!hasMysteries && activeTab === 'mysteries') activeTab = 'characters';
  });

  // One-shot target: switch tabs once per request identity.
  $effect(() => {
    const request = target;
    if (!request) return;
    untrack(() => {
      if (request.kind === 'mysteries' && !hasMysteries) return;
      activeTab = request.kind;
    });
  });

  const characterTarget = $derived(target?.kind === 'characters' ? target : null);
  const mysteryTarget = $derived(target?.kind === 'mysteries' ? target : null);
  const characterIsNew = isNew ? (id: string) => isNew('characters', id) : undefined;
  const mysteryIsNew = isNew ? (id: string) => isNew('mysteries', id) : undefined;
</script>

<div class="notes-content">
  <div role="tablist" aria-label={t.title} class="tabs">
    <button type="button" role="tab" id={NOTES_TAB_IDS.characters} aria-selected={activeTab === 'characters'} aria-controls="notes-panel-characters" onclick={() => (activeTab = 'characters')}>{t.charactersTab}</button>
    {#if hasMysteries}
      <button type="button" role="tab" id={NOTES_TAB_IDS.mysteries} aria-selected={activeTab === 'mysteries'} aria-controls="notes-panel-mysteries" onclick={() => (activeTab = 'mysteries')}>{t.mysteriesTab}</button>
    {/if}
  </div>
  {#if activeTab === 'characters'}
    <div role="tabpanel" id="notes-panel-characters" aria-labelledby={NOTES_TAB_IDS.characters}>
      <Characters model={characterModel} {locale} {portraitUrl} {onMobileDetailChange} heading={t.charactersTab} target={characterTarget} onOpened={onOpened ? (id) => onOpened('characters', id) : undefined} isNew={characterIsNew} />
    </div>
  {:else if hasMysteries}
    <div role="tabpanel" id="notes-panel-mysteries" aria-labelledby={NOTES_TAB_IDS.mysteries}>
      <Mysteries model={mysteryModel} {locale} {onMobileDetailChange} target={mysteryTarget} onOpened={onOpened ? (id) => onOpened('mysteries', id) : undefined} isNew={mysteryIsNew} />
    </div>
  {/if}
</div>

<style>
  .notes-content { min-width: 0; }
  .tabs { display: flex; gap: .25rem; margin-bottom: .75rem; }
  .tabs button { min-height: 44px; padding: .5rem 1.1rem; border: 0; border-radius: .8rem; background: transparent; color: #334155; font-weight: 700; font-size: .95rem; cursor: pointer; }
  .tabs button[aria-selected='true'] { background: rgba(2, 6, 23, .65); color: #f8fafc; box-shadow: inset 0 0 0 1px #ffffff90; }
  .tabs button:focus-visible { outline: 2px solid #a5f3fc; outline-offset: 2px; }
</style>
