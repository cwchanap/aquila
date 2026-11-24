<script lang="ts">
  /* global HTMLButtonElement, HTMLDialogElement */
  import { untrack } from 'svelte';
  import type { Locale, MysteryIcon } from '@aquila/stories';
  import { getTranslations } from '@aquila/stories/translations';
  import { Check, Eclipse, Hourglass, MapPin, Moon, MoonStar, Orbit, Tornado } from 'lucide-svelte';
  import type { MysteryNotesMysteryView, MysteryNotesView, OpenMysteryView, SolvedMysteryView } from '@/lib/mystery-notes';
  import { fill } from '@/lib/story-select';
  import { NOTES_TAB_IDS, phoneDetailDialog } from '@/lib/phone-detail-dialog';

  let { model, locale, onOpened, target = null, isNew, onMobileDetailChange }: {
    model: MysteryNotesView;
    locale: Locale;
    onOpened?: (id: string) => void;
    target?: { id: string } | null;
    isNew?: (id: string) => boolean;
    onMobileDetailChange?: (open: boolean) => void;
  } = $props();

  const icons: Record<MysteryIcon, typeof Orbit> = {
    orbit: Orbit,
    tornado: Tornado,
    moon: Moon,
    'moon-star': MoonStar,
    eclipse: Eclipse,
    hourglass: Hourglass,
    'map-pin': MapPin,
  };

  const isDiscovered = (mystery: MysteryNotesMysteryView): mystery is OpenMysteryView | SolvedMysteryView =>
    mystery.state !== 'undiscovered';

  let selectedId = $state<string | null>(null);
  let mobileDetail = $state(false);
  let detailAnnounced = false;
  let phone = $state(false);
  let t = $derived(getTranslations(locale).notes);
  let discovered = $derived(model.mysteries.filter(isDiscovered));
  let found = $derived(discovered.length);
  let selected: OpenMysteryView | SolvedMysteryView | null = $derived(
    discovered.find(mystery => mystery.id === selectedId) ?? discovered[0] ?? null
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
      const mystery = model.mysteries.find(m => m.id === request.id && m.state !== 'undiscovered');
      if (!mystery) return;
      selectedId = mystery.id;
      if (window.matchMedia?.('(max-width: 640px)').matches) {
        mobileDetail = true;
        notifyDetail(true);
      }
    });
  });

  // Only a rendered, visible detail counts as opened: the desktop detail at
  // any width, the full-screen dialog on the phone — never the grid, and
  // `selected` is always discovered. Deduplicated by the visible id, so a
  // fresh model object with the same selection does not re-emit; the detail
  // closing ends the episode and selecting it again re-fires.
  let openedId: string | null = null;
  $effect(() => {
    const id = selected && (!phone || mobileDetail) ? selected.id : null;
    if (id === openedId) return;
    openedId = id;
    if (id) onOpened?.(id);
  });

  function select(mystery: MysteryNotesMysteryView, button: HTMLButtonElement) {
    if (mystery.state === 'undiscovered') return;
    selectedId = mystery.id;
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
      // every selectable tile carries.
      findRestoreTarget: () =>
        scope.querySelector<HTMLButtonElement>('button[aria-pressed="true"]') ??
        document.getElementById(NOTES_TAB_IDS.mysteries),
      onClose: back,
    });
  }

  function cancelDetail(event: Event) {
    event.preventDefault();
    event.stopPropagation();
    back();
  }
</script>

{#snippet detail()}
  {#if selected}
    <div class="detail-head">
      <h2>{selected.title}</h2>
      {#if selected.state === 'solved'}<span class="solved-tag"><Check size={16} aria-hidden="true" />{t.solved}</span>{/if}
    </div>
    <p class="question">{selected.question}</p>
    <h3>{t.clues}</h3>
    <ul class="clues">
      {#each selected.clues as clue (clue.id)}
        <li><p>{clue.text}</p><small>{clue.act}</small></li>
      {/each}
      {#each Array(Math.max(0, selected.clueCount - selected.clues.length)), i (i)}
        <li class="locked" aria-label={t.locked}><span></span><span></span></li>
      {/each}
    </ul>
    <h3>{t.answer}</h3>
    {#if selected.state === 'solved'}
      <ul class="clues"><li><p>{selected.answer}</p><small>{selected.answerAct}</small></li></ul>
    {:else}
      <p class="answer-locked">{t.answerLocked}</p>
    {/if}
  {:else}
    <p class="placeholder">{t.selectMystery}</p>
  {/if}
{/snippet}

<section class="mysteries" aria-label={t.mysteriesTab}>
  <div class="rail">
    <div class="rail-heading"><h2>{t.mysteriesTab}</h2><span>{fill(t.mysteries, { count: found })}</span></div>
    <ul>
      {#each model.mysteries as mystery (mystery.id)}
        <li>
          {#if mystery.state === 'undiscovered'}
            <div class="slot" role="img" aria-label={t.unknownMystery}><span class="glyph" aria-hidden="true">?</span></div>
          {:else}
            {@const Icon = icons[mystery.icon]}
            <button type="button" data-id={mystery.id} aria-pressed={selected?.id === mystery.id} class={{ chosen: selected?.id === mystery.id }} onclick={event => select(mystery, event.currentTarget)}>
              <span class="mystery-icon" aria-hidden="true"><Icon size={22} /></span>
              <span class="row-text">
                <strong>{mystery.title}</strong>
                {#if mystery.state === 'solved'}<span class="solved-tag"><Check size={13} aria-hidden="true" />{t.solved}</span>{/if}
              </span>
              {#if isNew?.(mystery.id)}<span class="new">{t.new}</span>{/if}
              <span class="pips" aria-hidden="true">
                {#each Array(mystery.clueCount), i (i)}
                  <span class="pip" class:filled={i < mystery.clues.length}></span>
                {/each}
              </span>
            </button>
          {/if}
        </li>
      {/each}
    </ul>
  </div>
  <div class="desktop-detail">{@render detail()}</div>
  {#if mobileDetail}
    <dialog class="mobile-dialog" aria-modal="true" aria-label={selected ? selected.title : t.unknownMystery} oncancel={cancelDetail} {@attach phoneDialog}>
      <button type="button" class="back" onclick={back}>{t.back}</button>
      <div class="dialog-body">{@render detail()}</div>
    </dialog>
  {/if}
</section>

<style>
  .mysteries { display: grid; grid-template-columns: minmax(230px, 27%) minmax(0, 1fr); gap: 1.5rem; min-height: 32rem; color: #f8fafc; }
  .rail, .desktop-detail { min-width: 0; overflow: hidden; border: 1px solid #ffffff24; border-radius: 1.25rem; background: rgba(2, 6, 23, .65); }
  .rail-heading { padding: 1.25rem; }
  h2, h3, p { margin: 0; }
  .rail-heading h2, .detail-head h2 { font: 600 1.45rem Georgia, serif; }
  .rail-heading span, small { color: #e2e8f0; font-size: .75rem; }
  .rail ul, .clues { list-style: none; margin: 0; padding: 0; }
  .rail ul { max-height: 35rem; overflow-y: auto; padding: 0 .6rem .6rem; scrollbar-width: thin; scrollbar-color: #ffffff80 transparent; }
  .rail button { display: flex; align-items: center; gap: .75rem; text-align: left; width: 100%; min-height: 60px; padding: .5rem; border: 0; border-radius: .8rem; background: transparent; color: inherit; cursor: pointer; }
  .rail button:hover, .rail button.chosen { background: #ffffff18; box-shadow: inset 0 0 0 1px #ffffff90; }
  button:focus-visible { outline: 2px solid #a5f3fc; outline-offset: 2px; }
  .row-text { display: flex; flex: 1; flex-direction: column; min-width: 0; overflow-wrap: anywhere; }
  .row-text strong { font: 700 .94rem Georgia, serif; }
  .mystery-icon { display: flex; flex: none; align-items: center; justify-content: center; width: 2.8rem; height: 2.8rem; border-radius: 50%; background: #61728b; color: white; }
  .slot { display: flex; align-items: center; justify-content: center; min-height: 60px; height: 100%; border: 1.5px dashed #ffffff55; border-radius: .8rem; color: #cbd5e1; }
  .slot .glyph { font: 700 1.1rem Georgia, serif; }
  .new { flex: none; padding: .1rem .45rem; border: 1px solid #67e8f980; border-radius: 999px; background: #67e8f920; color: #a5f3fc; font-size: .7rem; font-weight: 700; }
  .pips { display: flex; flex: none; gap: .3rem; }
  .pip { width: .55rem; height: .55rem; border: 1px solid #ffffff80; border-radius: 50%; }
  .pip.filled { background: #67e8f9; border-color: #67e8f9; }
  .solved-tag { display: inline-flex; align-items: center; gap: .25rem; color: #6ee7b7; font-size: .75rem; font-weight: 600; }
  .desktop-detail { padding: 1.75rem; overflow-y: auto; scrollbar-width: thin; scrollbar-color: #ffffff80 transparent; }
  .detail-head { display: flex; align-items: center; gap: .75rem; overflow-wrap: anywhere; }
  .detail-head h2 { font-size: 2rem; }
  .question { margin-top: .75rem; color: #e2e8f0; line-height: 1.5; }
  h3 { margin: 1.75rem 0 .75rem; font-size: .85rem; text-transform: uppercase; letter-spacing: .1em; }
  .clues li { display: flex; align-items: flex-start; gap: .75rem; padding: .75rem; margin-bottom: .5rem; border: 1px solid #ffffff24; border-radius: .75rem; background: #ffffff14; }
  .clues li:not(.locked)::before { content: ''; flex: 0 0 .375rem; width: .375rem; height: .375rem; margin-top: .5rem; border-radius: 50%; background: #67e8f9; }
  .clues p { flex: 1; min-width: 0; line-height: 1.45; }
  .clues small { flex: none; padding: .1rem .45rem; border: 1px solid #ffffff40; border-radius: 999px; }
  .clues li.locked { background: #0f172a40; border-style: dashed; }
  .locked span { display: block; width: 100%; height: .55rem; margin: .5rem 0; border-radius: 1rem; background: #ffffff20; }
  .locked span + span { width: 60%; }
  .answer-locked { padding: .75rem; border: 1px dashed #ffffff40; border-radius: .75rem; color: #e2e8f0; }
  .placeholder { margin: auto; color: #cbd5e1; }
  .back { display: block; align-self: flex-start; min-width: 44px; min-height: 44px; padding: .5rem 1rem; border: 0; background: transparent; color: white; cursor: pointer; }
  .mobile-dialog { position: fixed; inset: 0; display: flex; flex-direction: column; width: 100%; height: 100%; max-width: none; max-height: none; margin: 0; border: 0; color: white; background: #19243a; overflow-y: auto; padding: env(safe-area-inset-top) 0 env(safe-area-inset-bottom); }
  .dialog-body { flex: 1; padding: 0 1.5rem 1.5rem; }
  .dialog-body h2 { font-size: 1.6rem; }
  @media (min-width: 641px) {
    .slot .glyph { display: none; }
    .row-text { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: .5rem; }
    .row-text strong { grid-column: 1 / -1; }
    .row-text .solved-tag { grid-column: 1; justify-self: start; }
  }
  @media (max-width: 640px) {
    .mysteries { display: block; min-height: 0; }
    .rail { border: 0; background: transparent; }
    .rail-heading h2, .rail-heading span { color: #1e293b; }
    .rail ul { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .5rem; max-height: none; padding: .75rem; }
    .rail li { display: flex; }
    .rail button { flex-direction: column; justify-content: flex-start; align-items: stretch; height: 100%; min-height: 9rem; padding: .5rem; background: rgba(2, 6, 23, .65); text-align: left; }
    .rail button:hover, .rail button.chosen { background: rgba(2, 6, 23, .65); }
    .rail .mystery-icon { width: 100%; height: auto; aspect-ratio: 3 / 4; border-radius: .6rem; }
    .slot { width: 100%; min-height: 9rem; background: rgba(2, 6, 23, .65); }
    .desktop-detail { display: none; }
  }
</style>
