<script lang="ts">
  /* global setTimeout, clearTimeout */
  import { onMount } from 'svelte';
  import type { Locale, MysteryIcon } from '@aquila/stories';
  import { getTranslations } from '@aquila/stories/translations';
  import { noteToastHeadline } from '@/lib/note-toast-text';
  import { Eclipse, Hourglass, MapPin, Moon, MoonStar, Orbit, Tornado, X } from 'lucide-svelte';

  /** One toast for the whole fresh group; replaces any active toast and
   *  resets its timer. Dismissal is a plain setTimeout(4 000 ms) so fake
   *  clocks drive it; the bar may animate via CSS but never drives it. */
  let {
    locale,
    count,
    single = null,
    singleLabel = '',
    singleIcon = null,
    reducedMotion = false,
    onView,
    onClose,
  }: {
    locale: Locale;
    /** Number of fresh reveal keys in this group (>= 1). */
    count: number;
    /** The item behind a single-key toast, for the View target. */
    single?: { kind: 'characters' | 'mysteries'; id: string } | null;
    /** Safe visible label (met character label / discovered mystery title). */
    singleLabel?: string;
    singleIcon?: MysteryIcon | null;
    reducedMotion?: boolean;
    onView: () => void;
    onClose: () => void;
  } = $props();

  let t = $derived(getTranslations(locale).notes);
  let headline = $derived(
    noteToastHeadline(t, locale, count, single !== null, singleLabel)
  );

  const icons: Record<MysteryIcon, typeof Orbit> = {
    orbit: Orbit,
    tornado: Tornado,
    moon: Moon,
    'moon-star': MoonStar,
    eclipse: Eclipse,
    hourglass: Hourglass,
    'map-pin': MapPin,
  };

  let initials = $derived.by(() => {
    if (single?.kind !== 'characters' || !singleLabel) return '';
    return singleLabel.trim().split(/\s+/u).slice(0, 2).map(word => Array.from(word)[0] ?? '').join('').toUpperCase();
  });

  const TOAST_MS = 4000;
  // Plain setTimeout so Playwright's page.clock controls dismissal; the CSS
  // bar above is decoration only. Cleanup cancels on unmount; a replacement
  // toast remounts this component ({#key}), which resets the timer.
  onMount(() => {
    const timer = setTimeout(() => onClose(), TOAST_MS);
    return () => clearTimeout(timer);
  });
</script>

<aside
  data-testid="note-toast"
  data-reader-toast
  class="toast-card pointer-events-none overflow-hidden rounded-2xl bg-slate-950/90 text-left text-white shadow-2xl backdrop-blur-sm"
>
  <div class="toast-row flex min-h-[4.75rem] items-center gap-3 px-3 py-4">
    {#if single}
      <span class="toast-icon flex h-12 w-12 flex-none items-center justify-center rounded-full border border-sky-300/60 bg-[#61728b] text-sm font-semibold shadow-inner" aria-hidden="true">
        {#if single.kind === 'mysteries' && singleIcon}
          {@const Icon = icons[singleIcon]}
          <Icon size={18} aria-hidden="true" />
        {:else}
          {initials || t.unmetLabel}
        {/if}
      </span>
    {/if}
    <div class="min-w-0 flex-1" aria-hidden="true">
      {#if single}<p class="toast-badge m-0 text-[0.65rem] font-bold uppercase tracking-[0.16em] text-sky-300">{t.newNote}</p>{/if}
      <p class="toast-headline m-0 text-base font-semibold">{headline}</p>
    </div>
    <button
      type="button"
      class="toast-view pointer-events-auto flex h-11 min-w-11 items-center justify-center rounded-lg bg-sky-400/15 px-3 text-sm font-semibold text-sky-100 hover:bg-sky-400/25"
      onclick={onView}
    >{t.view}</button>
    <button
      type="button"
      class="toast-dismiss pointer-events-auto flex h-11 w-11 flex-none items-center justify-center rounded-lg text-white/70 hover:bg-white/10"
      aria-label={t.dismiss}
      onclick={onClose}
    ><X size={18} aria-hidden="true" /></button>
  </div>
  {#if !reducedMotion}
    <div class="toast-timer toast-timer-bar h-[3px] bg-sky-300" aria-hidden="true"></div>
  {:else}
    <div class="toast-timer h-[3px] bg-sky-300" aria-hidden="true"></div>
  {/if}
</aside>

<style>
  /* Bar only; dismissal is the setTimeout in the host effect. */
  .toast-timer-bar {
    transform-origin: left;
    animation: toast-timer-shrink 4000ms linear forwards;
  }
  /* Plan: no clipped text. The headline wraps when it does not fit (single
     line whenever it does, so the compact reference card is preserved);
     a taller toast is absorbed by the host's reserved toast gap. */
  .toast-headline {
    white-space: normal;
    text-overflow: clip;
    overflow-wrap: anywhere;
  }
  @keyframes toast-timer-shrink {
    from { transform: scaleX(1); }
    to { transform: scaleX(0); }
  }
  @media (max-height: 520px) and (max-width: 1023px) {
    .toast-row { min-height: 2.5rem; gap: .25rem; padding: .25rem .375rem; }
    .toast-icon { width: 2.25rem; height: 2.25rem; font-size: .7rem; }
    .toast-view { padding-left: .5rem; padding-right: .5rem; }
  }
  @media (max-height: 520px) and (max-width: 640px) {
    .toast-card { width: min(100%, calc(100vw - 4.75rem)); margin-left: auto; }
  }
  @media (max-width: 320px) {
    :global(.note-toast-shell) { width: min(190px, calc(100vw - 1.5rem)) !important; }
    .toast-card { width: 100%; margin-left: 0; }
    .toast-row { gap: 1px; padding-left: 2px; padding-right: 2px; }
    .toast-icon { width: 32px; height: 32px; }
    .toast-view { width: 44px; min-width: 44px; height: 44px; padding: 0 .25rem; font-size: .75rem; }
    .toast-dismiss { width: 44px; min-width: 44px; height: 44px; }
    .toast-badge { font-size: .5rem; letter-spacing: .06em; }
    .toast-headline { font-size: .875rem; line-height: 1.25rem; }
  }
  /* Keep enlarged text and controls capped at 200% zoom so the toast does
     not crowd out the dialogue. The name already identifies the note without
     its icon. */
  @media (max-width: 800px), (max-height: 520px) {
    :global(#reader-toast-anchor.visual-mode) .toast-row { min-height: 48px; padding: 2px 4px; gap: 4px; }
    :global(#reader-toast-anchor.visual-mode) .toast-icon { display: none; }
    :global(#reader-toast-anchor.visual-mode) .toast-badge { font-size: min(.65rem, 12px); }
    :global(#reader-toast-anchor.visual-mode) .toast-headline { font-size: min(1rem, 16px); line-height: 1.25; }
    :global(#reader-toast-anchor.visual-mode) .toast-view,
    :global(#reader-toast-anchor.visual-mode) .toast-dismiss { height: 44px; min-width: 44px; width: 44px; padding: 0; font-size: min(.875rem, 14px); }
  }
</style>
