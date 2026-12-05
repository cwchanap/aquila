<script lang="ts">
  /* global queueMicrotask */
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
    isNewFact,
    isNewClue,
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
    isNewFact?: (characterId: string, factId: string) => boolean;
    isNewClue?: (mysteryId: string, clueId: string) => boolean;
    portraitUrl?: (characterId: string) => string | null;
    onMobileDetailChange?: (open: boolean) => void;
  } = $props();

  let t = $derived(getTranslations(locale).notes);
  let hasMysteries = $derived(mysteryModel.mysteries.length > 0);
  let activeTab = $state<'characters' | 'mysteries'>(
    // Deliberate one-shot initialization from the deep-link prop: later
    // tab changes go through selectTab, not this prop. untrack expresses
    // the intent and silences state_referenced_locally.
    untrack(() => tab) ?? 'characters'
  );
  let pendingSelect = $state<{ kind: 'characters' | 'mysteries'; id: string } | null>(null);

  // The Mysteries tab only exists for stories with authored mysteries.
  $effect(() => {
    if (!hasMysteries && activeTab === 'mysteries') activeTab = 'characters';
  });

  // One-shot target owned by the host: validate that the requested item is
  // available (met character / discovered mystery), switch to its tab and
  // hand the child a consumed request exactly once, then clear it — an
  // unavailable target does nothing at all, and a consumed one never
  // replays when its tab is re-entered.
  $effect(() => {
    const request = target;
    if (!request) return;
    untrack(() => {
      const available =
        request.kind === 'characters'
          ? characterModel.characters.some(character => character.id === request.id && character.met)
          : mysteryModel.mysteries.some(mystery => mystery.id === request.id && mystery.state !== 'undiscovered');
      if (!available) return;
      activeTab = request.kind;
      pendingSelect = { kind: request.kind, id: request.id };
      queueMicrotask(() => { pendingSelect = null; });
    });
  });

  const characterSelect = $derived(pendingSelect?.kind === 'characters' ? pendingSelect : null);
  const mysterySelect = $derived(pendingSelect?.kind === 'mysteries' ? pendingSelect : null);
  // Read the live prop at call time, so a callback registered after mount
  // takes effect and a removed one simply reports false.
  const characterIsNew = (id: string) => isNew?.('characters', id) ?? false;
  const mysteryIsNew = (id: string) => isNew?.('mysteries', id) ?? false;
  const characterIsNewFact = (characterId: string, factId: string) =>
    isNewFact?.(characterId, factId) ?? false;
  const mysteryIsNewClue = (mysteryId: string, clueId: string) =>
    isNewClue?.(mysteryId, clueId) ?? false;

  // ARIA tablist pattern: roving tabindex (only the active tab is tabbable)
  // and Arrow Left/Right to move — with two tabs each arrow selects the
  // other one and moves focus onto it.
  const TAB_ORDER = ['characters', 'mysteries'] as const;
  type TabKey = (typeof TAB_ORDER)[number];
  function selectTab(next: TabKey): void {
    if (next === 'mysteries' && !hasMysteries) return;
    activeTab = next;
    document.getElementById(NOTES_TAB_IDS[next])?.focus();
  }
  function handleTablistKeys(event: KeyboardEvent): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const enabled = TAB_ORDER.filter(
      key => key !== 'mysteries' || hasMysteries
    );
    const at = enabled.indexOf(activeTab);
    const step = event.key === 'ArrowRight' ? 1 : -1;
    selectTab(enabled[(at + step + enabled.length) % enabled.length]);
  }
</script>

<div class="notes-content">
  <div role="tablist" aria-label={t.title} class="tabs">
    <button type="button" role="tab" id={NOTES_TAB_IDS.characters} aria-selected={activeTab === 'characters'} aria-controls={activeTab === 'characters' ? 'notes-panel-characters' : undefined} tabindex={activeTab === 'characters' ? 0 : -1} onclick={() => (activeTab = 'characters')} onkeydown={handleTablistKeys}>{t.charactersTab}</button>
    {#if hasMysteries}
      <button type="button" role="tab" id={NOTES_TAB_IDS.mysteries} aria-selected={activeTab === 'mysteries'} aria-controls={activeTab === 'mysteries' ? 'notes-panel-mysteries' : undefined} tabindex={activeTab === 'mysteries' ? 0 : -1} onclick={() => (activeTab = 'mysteries')} onkeydown={handleTablistKeys}>{t.mysteriesTab}</button>
    {/if}
  </div>
  {#if activeTab === 'characters'}
    <div role="tabpanel" id="notes-panel-characters" aria-labelledby={NOTES_TAB_IDS.characters}>
      <Characters model={characterModel} {locale} {portraitUrl} {onMobileDetailChange} heading={t.charactersTab} target={characterSelect} onOpened={onOpened ? (id) => onOpened('characters', id) : undefined} isNew={characterIsNew} isNewFact={characterIsNewFact} />
    </div>
  {:else if hasMysteries}
    <div role="tabpanel" id="notes-panel-mysteries" aria-labelledby={NOTES_TAB_IDS.mysteries}>
      <Mysteries model={mysteryModel} {locale} {onMobileDetailChange} target={mysterySelect} onOpened={onOpened ? (id) => onOpened('mysteries', id) : undefined} isNew={mysteryIsNew} isNewClue={mysteryIsNewClue} />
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
