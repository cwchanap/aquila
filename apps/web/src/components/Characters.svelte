<script lang="ts">
  /* global HTMLButtonElement, HTMLDialogElement */
  import { untrack } from 'svelte';
  import type { Locale } from '@aquila/stories';
  import { getTranslations } from '@aquila/stories/translations';
  import type { CharacterNotesCharacterView, CharacterNotesView } from '@/lib/character-notes';
  import { NOTES_TAB_IDS, phoneDetailDialog } from '@/lib/phone-detail-dialog';
  import { fill } from '@/lib/story-select';

  let { model, locale, portraitUrl, onMobileDetailChange, heading, onOpened, target = null, isNew, isNewFact }: {
    model: CharacterNotesView;
    locale: Locale;
    portraitUrl?: (characterId: string) => string | null;
    onMobileDetailChange?: (open: boolean) => void;
    heading?: string;
    onOpened?: (id: string) => void;
    target?: { id: string } | null;
    isNew?: (id: string) => boolean;
    isNewFact?: (characterId: string, factId: string) => boolean;
  } = $props();
  let selectedId = $state<string | null>(null);
  let mobileDetail = $state(false);
  let detailAnnounced = false;
  let phone = $state(
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(max-width: 640px)').matches)
  );
  let t = $derived(getTranslations(locale).notes);
  let headingText = $derived(heading ?? t.charactersTab);
  let characters = $derived([
    ...model.characters.filter(character => character.met),
    ...model.characters.filter(character => !character.met),
  ]);
  let selected = $derived(
    characters.find(character => character.id === selectedId) ??
    characters.find(character => character.met) ?? null
  );

  $effect(() => {
    const mq = window.matchMedia?.('(max-width: 640px)');
    if (!mq) return;
    const apply = () => { phone = mq.matches; };
    apply();
    mq.addEventListener?.('change', apply);
    return () => mq.removeEventListener?.('change', apply);
  });

  // One-shot target: applies once per prop identity, then never pins.
  $effect(() => {
    const request = target;
    if (!request) return;
    untrack(() => {
      const character = model.characters.find(c => c.id === request.id && c.met);
      if (!character) return;
      selectedId = character.id;
      if (window.matchMedia?.('(max-width: 640px)').matches) {
        mobileDetail = true;
        notifyDetail(true);
      }
    });
  });

  // Only a reached, rendered, visible detail counts as opened: the desktop
  // detail at any width, the full-screen dialog on the phone — never the
  // grid. Deduplicated by the visible reached keys (id, name, fact ids), so
  // a fresh model object with the same visible keys does not re-emit while
  // newly rendered keys under the same selection still mark opened; the
  // detail closing ends the episode and selecting it again re-fires.
  let openedSignature: string | null = null;
  let openedFactSnapshot = $state<{ characterId: string; factIds: ReadonlySet<string> } | null>(null);
  $effect(() => {
    const visible = selected?.met && (!phone || mobileDetail) ? selected : null;
    if (!visible) {
      openedSignature = null;
      openedFactSnapshot = null;
      return;
    }
    const signature = `${visible.id}|${visible.nameKnown ? 'n' : '-'}|${visible.facts.map(fact => fact.id).sort().join(',')}`;
    if (signature === openedSignature) return;
    openedSignature = signature;
    const factIds = untrack(() => new Set([
      ...(openedFactSnapshot?.characterId === visible.id ? openedFactSnapshot.factIds : []),
      ...visible.facts
        .filter(fact => isNewFact?.(visible.id, fact.id))
        .map(fact => fact.id),
    ]));
    openedFactSnapshot = onOpened
      ? { characterId: visible.id, factIds }
      : null;
    onOpened?.(visible.id);
  });

  function factIsNew(characterId: string, factId: string): boolean {
    return Boolean(isNewFact?.(characterId, factId)) || (
      openedFactSnapshot?.characterId === characterId &&
      openedFactSnapshot.factIds.has(factId)
    );
  }

  function label(character: CharacterNotesCharacterView): string {
    return character.met && character.label ? character.label : t.unknown;
  }

  function initials(character: CharacterNotesCharacterView): string {
    if (!character.met || !character.label) return t.unmetLabel;
    return character.label.trim().split(/\s+/u).slice(0, 2).map(word => Array.from(word)[0] ?? '').join('').toUpperCase() || t.unmetLabel;
  }

  function portrait(character: CharacterNotesCharacterView): string | null {
    if (!character.met) return null;
    const url = portraitUrl?.(character.id) ?? null;
    if (!url || character.nameKnown) return url;
    try {
      const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
      const id = normalize(character.id);
      return id && !normalize(decodeURIComponent(url)).includes(id) ? url : null;
    } catch {
      return null;
    }
  }

  function select(character: CharacterNotesCharacterView, button: HTMLButtonElement) {
    selectedId = character.id;
    if (window.matchMedia?.('(max-width: 640px)').matches) {
      button.focus();
      mobileDetail = true;
      notifyDetail(true);
    }
  }

  function back() {
    if (!mobileDetail) return;
    mobileDetail = false;
    notifyDetail(false);
  }

  function notifyDetail(open: boolean) {
    if (detailAnnounced === open) return;
    detailAnnounced = open;
    onMobileDetailChange?.(open);
  }

  function phoneDialog(dialog: HTMLDialogElement) {
    // The rail keeps every tile mounted; capture its scope while the dialog
    // is still attached (at cleanup the dialog is already detached).
    const scope = dialog.parentElement ?? dialog;
    return phoneDetailDialog(dialog, {
      // Resolved at close time: the selected tile via aria-pressed, which
      // every selectable row carries without exposing a spoiler id.
      findRestoreTarget: () =>
        scope.querySelector<HTMLButtonElement>('button[aria-pressed="true"]') ??
        document.getElementById(NOTES_TAB_IDS.characters),
      onClose: back,
    });
  }

  function cancelDetail(event: Event) {
    event.preventDefault();
    event.stopPropagation();
    back();
  }
</script>

{#snippet avatar(character: CharacterNotesCharacterView, large = false)}
  {@const url = portrait(character)}
  <span class={['avatar', { large }]} aria-hidden="true">
    {#if url}
      <img src={url} alt="" />
    {:else}
      {initials(character)}
    {/if}
  </span>
{/snippet}

{#snippet detail()}
  {#if selected}
    <div class="portrait">{@render avatar(selected, true)}</div>
    <div class="details">
      <h2>{selected.met ? label(selected) : t.unknown}</h2>
      {#if selected.met}
        {#if !selected.nameKnown}<p class="unknown-name">{t.nameUnknown}</p>{/if}
        <h3>{t.facts}</h3>
        <ul class="facts">
          {#each selected.facts as fact (fact.id)}
            <li class:fresh={factIsNew(selected.id, fact.id)}>
              <p>{fact.text}</p><small>{fact.act}</small>
              {#if factIsNew(selected.id, fact.id)}<span class="new">{t.new}</span>{/if}
            </li>
          {/each}
          {#each Array(Math.max(0, selected.factCount - selected.facts.length)), i (i)}
            <li class="locked" aria-label={t.locked}><span></span><span></span></li>
          {/each}
        </ul>
      {/if}
    </div>
  {:else}
    <p class="placeholder">{t.select}</p>
  {/if}
{/snippet}

<section class="characters" aria-label={headingText}>
  <div class="cast">
    <div class="cast-heading"><h2>{headingText}</h2><span>{fill(t.met, { count: model.metCount })}</span></div>
    <ul>
      {#each characters as character (character.id)}
        <li>
          <button type="button" data-id={character.met && character.nameKnown ? character.id : undefined} aria-label={!character.met ? t.unknown : undefined} aria-pressed={selected?.id === character.id} class={{ chosen: selected?.id === character.id }} onclick={event => select(character, event.currentTarget)}>
            {@render avatar(character)}
            <span class="row-text">
              <strong>{character.met ? label(character) : t.unmetLabel}</strong>
              {#if character.met && !character.nameKnown}<small class="unknown-name">{t.nameUnknown}</small>{/if}
              {#if character.met}<small>{character.facts.length} {t.facts}</small>{/if}
            </span>
            {#if isNew?.(character.id)}<span class="new">{t.new}</span>{/if}
          </button>
        </li>
      {/each}
    </ul>
  </div>
  <div class="detail desktop-detail">{@render detail()}</div>
  {#if mobileDetail}
    <dialog class="detail mobile-dialog" aria-modal="true" aria-label={selected ? label(selected) : t.unknown} oncancel={cancelDetail} {@attach phoneDialog}>
      <button type="button" class="back" onclick={back}>{t.back}</button>
      {@render detail()}
    </dialog>
  {/if}
</section>

<style>
  .characters { display: grid; grid-template-columns: minmax(230px, 27%) minmax(0, 1fr); gap: 1.5rem; min-height: 32rem; color: #f8fafc; }
  .cast, .desktop-detail { min-width: 0; overflow: hidden; border: 1px solid #ffffff24; border-radius: 1.25rem; background: rgba(2, 6, 23, .65); }
  .cast-heading { padding: 1.25rem; }
  h2, h3, p { margin: 0; }
  .cast-heading h2, .details h2 { font: 600 1.45rem Georgia, serif; }
  .cast-heading span, small { color: #e2e8f0; font-size: .75rem; }
  .cast ul, .facts { list-style: none; margin: 0; padding: 0; }
  .cast ul { max-height: 35rem; overflow-y: auto; padding: 0 .6rem .6rem; scrollbar-width: thin; scrollbar-color: #ffffff80 transparent; }
  .cast button { display: flex; align-items: center; gap: .75rem; text-align: left; width: 100%; min-height: 60px; padding: .5rem; border: 0; border-radius: .8rem; background: transparent; color: inherit; cursor: pointer; }
  .cast button:hover, .cast button.chosen { background: #ffffff18; box-shadow: inset 0 0 0 1px #ffffff90; }
  button:focus-visible { outline: 2px solid #a5f3fc; outline-offset: 2px; }
  .row-text { display: flex; flex: 1; flex-direction: column; min-width: 0; overflow-wrap: anywhere; }
  .row-text strong { font: 700 .94rem Georgia, serif; }
  .new { flex: none; padding: .1rem .45rem; border: 1px solid #67e8f980; border-radius: 999px; background: #67e8f920; color: #a5f3fc; font-size: .7rem; font-weight: 700; }
  .avatar { display: flex; flex: none; align-items: center; justify-content: center; width: 2.8rem; height: 2.8rem; overflow: hidden; border-radius: 50%; background: #61728b; color: white; font-weight: 600; }
  .avatar img { width: 100%; height: 100%; object-fit: cover; }
  .detail { display: flex; min-width: 0; }
  .portrait { display: flex; flex: 0 0 38%; align-items: center; justify-content: center; background: linear-gradient(160deg, #526784, #27354e); min-width: 0; margin: 1.25rem 0 1.25rem 1.25rem; border-radius: 1rem; overflow: hidden; }
  .avatar.large { width: min(75%, 12rem); height: auto; aspect-ratio: 1; font-size: 3rem; background: #ffffff25; }
  .portrait .avatar.large:has(img) { width: 100%; height: 100%; aspect-ratio: auto; align-self: stretch; border-radius: 0; }
  .details { flex: 1; min-width: 0; padding: 1.75rem; overflow-wrap: anywhere; }
  .details h2 { font-size: 2rem; }
  .unknown-name { width: fit-content; margin-top: .5rem; padding: .15rem .5rem; border: 1px solid #fcd34d80; border-radius: 999px; background: #fcd34d20; color: #e2e8f0; font-size: .8rem; }
  .details h3 { margin: 2rem 0 1rem; font-size: .85rem; text-transform: uppercase; letter-spacing: .1em; }
  .facts li { display: flex; align-items: flex-start; gap: .75rem; padding: .75rem; margin-bottom: .5rem; border: 1px solid #ffffff24; border-radius: .75rem; background: #ffffff14; }
  .facts li.fresh { border-color: #fcd34d8c; background: #fcd34d24; }
  .facts li.fresh:not(.locked)::before { background: #fbbf24; }
  .facts li:not(.locked)::before { content: ''; flex: 0 0 .375rem; width: .375rem; height: .375rem; margin-top: .5rem; border-radius: 50%; background: #67e8f9; }
  .facts p { flex: 1; min-width: 0; line-height: 1.45; }
  .facts small { flex: none; padding: .1rem .45rem; border: 1px solid #ffffff40; border-radius: 999px; }
  .facts li.locked { background: #0f172a40; border-style: dashed; }
  .locked span { display: block; width: 100%; height: .55rem; margin: .5rem 0; border-radius: 1rem; background: #ffffff20; }
  .locked span + span { width: 60%; }
  .placeholder { margin: auto; color: #cbd5e1; }
  .back { display: block; align-self: flex-start; min-width: 44px; min-height: 44px; padding: .5rem 1rem; border: 0; background: transparent; color: white; cursor: pointer; }
  .mobile-dialog { position: fixed; inset: 0; display: flex; flex-direction: column; width: 100%; height: 100%; max-width: none; max-height: none; margin: 0; border: 0; color: white; background: #19243a; overflow-y: auto; padding: env(safe-area-inset-top) 0 env(safe-area-inset-bottom); }
  @media (min-width: 641px) {
    .row-text { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: .5rem; }
    .row-text strong { grid-column: 1 / -1; }
    .row-text .unknown-name { margin-top: 0; padding: 0 .4rem; font-size: .7rem; }
    .row-text small:last-child { grid-column: 2; justify-self: end; white-space: nowrap; }
    .cast .avatar { border: 2px solid #ffffff90; }
    .cast .avatar img { object-position: center 12%; transform: scale(1.65); transform-origin: center 12%; }
  }
  @media (max-width: 640px) {
    .characters { display: block; min-height: 0; }
    .cast { border: 0; background: transparent; }
    .cast-heading h2, .cast-heading span { color: #1e293b; }
    .cast ul { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .5rem; max-height: none; padding: .75rem; }
    .cast button { flex-direction: column; justify-content: flex-start; align-items: stretch; height: 100%; min-height: 9rem; padding: .5rem; background: rgba(2, 6, 23, .65); text-align: left; }
    .cast button:hover, .cast button.chosen { background: rgba(2, 6, 23, .65); }
    .cast .avatar { width: 100%; height: auto; aspect-ratio: 3 / 4; border-radius: .6rem; }
    .row-text { font-size: .8rem; }
    .row-text strong { font-size: .8rem; }
    .desktop-detail { display: none; }
    .portrait { flex: none; width: 112px; height: 149px; margin: .5rem 1.5rem 0; }
    .avatar.large { width: 9rem; }
    .details { flex: none; padding: 1.5rem; }
  }
</style>
