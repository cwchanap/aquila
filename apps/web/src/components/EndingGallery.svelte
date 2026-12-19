<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import {
    BookOpen,
    Check,
    Cloud,
    CloudCheck,
    CloudOff,
    Lock,
  } from 'lucide-svelte';
  import type { Locale } from '@aquila/stories';
  import { getTranslations } from '@aquila/stories/translations';
  import { STORY_CATALOG } from '@aquila/stories/catalog';
  import type { AuthState } from '@/lib/auth-utils';
  import { StoryProgressView } from '@/lib/story-progress-view.svelte';
  import {
    progressSyncPresentation,
    type CloudSyncStatus,
  } from '@/lib/sync-presentation';
  import {
    buildEndingGallery,
    pickSelectedStory,
    type EndingGalleryStory,
  } from '@/lib/ending-gallery';
  import {
    STORY_ACCENTS,
    storyIconFor,
  } from '@/lib/story-presentation';
  import { buildCards, fill } from '@/lib/story-select';

  let {
    locale,
    authState: serverAuthState,
    userId: serverUserId,
    storyId = '',
  }: {
    locale: Locale;
    authState: AuthState;
    userId: string | null;
    storyId?: string;
  } = $props();

  const view = new StoryProgressView(
    untrack(() => ({
      locale,
      authState: serverAuthState,
      userId: serverUserId,
    }))
  );

  // `?story=` seeds the first selection only; later clicks stay local.
  let selectedStoryId = $state(untrack(() => storyId));
  // Failed avatars are keyed by URL, not ending id: quick reads share ids
  // such as b1a_act4, so one story's missing avatar must not hide another's.
  let failedAvatars = new SvelteSet<string>();
  let translations = $derived(getTranslations(locale));
  let endingsT = $derived(translations.endings);
  let progressT = $derived(translations.progress);
  let storiesT = $derived(translations.stories);
  let common = $derived(translations.common);
  let cards = $derived(
    buildCards(STORY_CATALOG, view.progress, locale, storiesT)
  );
  let gallery = $derived(buildEndingGallery(cards, locale, translations));
  let sagas = $derived(
    gallery.stories.filter(story => story.card.entry.format === 'saga')
  );
  let quickReads = $derived(
    gallery.stories.filter(story => story.card.entry.format !== 'saga')
  );
  let selected = $derived(pickSelectedStory(gallery, selectedStoryId));
  let cloudState = $derived<CloudSyncStatus>(
    view.syncState === 'idle' ? 'syncing' : view.syncState
  );
  let cloudCard = $derived(progressSyncPresentation(progressT)[cloudState]);
  let pluralRules = $derived(new Intl.PluralRules(locale));

  function storyFoundText(found: number, total: number): string {
    const template =
      pluralRules.select(total) === 'one'
        ? endingsT.storyFound.one
        : endingsT.storyFound.other;
    return fill(template, { found, total });
  }

  // Keep the selected phone chip visible after initial selection, progress
  // hydration, chip clicks and a desktop-to-phone breakpoint resize; only the
  // chip row scrolls, never the page. Reading `selected` here makes the
  // attachment re-run on every selection change, and the ResizeObserver
  // catches the row becoming visible or changing width.
  function centerActiveChip(row: HTMLElement) {
    const activeId = selected?.card.entry.id;
    if (!activeId) return;
    const center = () => {
      const chip = row.querySelector<HTMLElement>('[aria-current="true"]');
      if (!chip) return;
      const rowRect = row.getBoundingClientRect();
      const chipRect = chip.getBoundingClientRect();
      if (rowRect.width === 0 || chipRect.width === 0) return;
      row.scrollLeft +=
        chipRect.left - rowRect.left - (rowRect.width - chipRect.width) / 2;
    };
    center();
    if (typeof window.ResizeObserver === 'undefined') return;
    const observer = new window.ResizeObserver(center);
    observer.observe(row);
    return () => observer.disconnect();
  }

  onMount(() => view.mount());
</script>

{#snippet lockedCard(n: number)}
  <li
    data-testid="ending-card-locked"
    class="flex items-center gap-3 rounded-2xl border border-dashed border-white/25 bg-slate-950/60 p-3 backdrop-blur-xl sm:gap-4 sm:p-4"
  >
    <span
      class="flex h-[4.25rem] w-[4.25rem] shrink-0 items-center justify-center rounded-xl border border-white/15 bg-white/10 text-white/90 sm:h-[5.5rem] sm:w-[5.5rem]"
      aria-hidden="true"
    >
      <Lock class="h-7 w-7 sm:h-9 sm:w-9" />
    </span>
    <span class="flex min-w-0 flex-1 flex-col gap-1">
      <span class="text-[0.65rem] font-medium uppercase tracking-[0.16em] text-white/85">
        {fill(endingsT.slot, { n })}
      </span>
      <span class="font-serif text-base font-semibold text-white/85 sm:text-lg">
        {endingsT.unknown}
      </span>
    </span>
  </li>
{/snippet}

{#snippet railItem(story: EndingGalleryStory)}
  {@const accent = STORY_ACCENTS[story.card.entry.accent]}
  {@const Icon = storyIconFor(story.card.entry.id)}
  {@const active = selected?.card.entry.id === story.card.entry.id}
  <li>
    <button
      type="button"
      onclick={() => (selectedStoryId = story.card.entry.id)}
      aria-current={active ? 'true' : undefined}
      class="flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors {active
        ? 'border-white/40 bg-white/15 text-white'
        : 'border-transparent text-white/90 hover:bg-white/10 hover:text-white'}"
    >
      <span
        class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-linear-to-br text-white {accent.cover}"
      >
        <Icon class="h-4 w-4" aria-hidden="true" />
      </span>
      <span class="min-w-0 flex-1 font-serif text-sm font-semibold leading-snug">
        {story.card.title}
      </span>
      <span
        class="shrink-0 text-xs tabular-nums {story.complete
          ? 'text-emerald-50'
          : 'text-white/90'}"
      >
        {story.card.endingsFound}/{story.card.endingsTotal}
      </span>
      {#if story.complete}
        <span
          data-testid="complete-badge"
          class="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-emerald-300 text-slate-950"
          aria-hidden="true"
        >
          <Check class="h-3 w-3" />
        </span>
      {/if}
    </button>
  </li>
{/snippet}

{#snippet chipItem(story: EndingGalleryStory)}
  {@const Icon = storyIconFor(story.card.entry.id)}
  {@const accent = STORY_ACCENTS[story.card.entry.accent]}
  {@const active = selected?.card.entry.id === story.card.entry.id}
  <button
    type="button"
    onclick={() => (selectedStoryId = story.card.entry.id)}
    aria-current={active ? 'true' : undefined}
    class="inline-flex shrink-0 snap-start items-center gap-2 rounded-full border px-3 py-2 text-xs font-semibold transition-colors {active
      ? 'border-white bg-white text-blue-900'
      : 'border-white/25 bg-slate-950/65 text-white/90 backdrop-blur-xl hover:bg-slate-950/80'}"
  >
    <Icon class="h-3.5 w-3.5 {active ? '' : accent.text}" aria-hidden="true" />
    <span>{story.card.title}</span>
    <span
      class="shrink-0 tabular-nums {active
        ? 'text-blue-900/80'
        : 'text-white/80'}"
    >
      {story.card.endingsFound}/{story.card.endingsTotal}
    </span>
  </button>
{/snippet}

<div class="mx-auto flex w-full flex-col gap-6" data-testid="endings">
  {#if view.authState === 'signed-in'}
    <section
      data-testid="save-card"
      class="flex flex-col gap-3 rounded-2xl border border-white/25 bg-slate-950/65 p-4 backdrop-blur-xl sm:flex-row sm:items-center sm:gap-4 sm:p-5"
    >
      <div class="flex min-w-0 items-start gap-3 sm:flex-1 sm:items-center sm:gap-4">
        <span
          class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl sm:h-12 sm:w-12 {cloudCard.iconBoxClass}"
        >
          {#if cloudCard.icon === 'check'}
            <CloudCheck class="h-5 w-5 sm:h-6 sm:w-6" aria-hidden="true" />
          {:else if cloudCard.icon === 'syncing'}
            <Cloud class="h-5 w-5 sm:h-6 sm:w-6" aria-hidden="true" />
          {:else}
            <CloudOff class="h-5 w-5 sm:h-6 sm:w-6" aria-hidden="true" />
          {/if}
        </span>
        <div class="min-w-0 flex-1">
          <h2 class="font-serif text-base font-semibold text-white sm:text-lg">
            {progressT.cloudSaveTitle}
          </h2>
          <p class="text-sm text-white/85">{cloudCard.body}</p>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-2 sm:shrink-0">
        {#if cloudState === 'failed'}
          <button
            type="button"
            onclick={() => void view.retry()}
            class="min-h-9 rounded-full border border-white/25 bg-white/10 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-white/15"
          >
            {common.retry}
          </button>
        {/if}
        <span
          role="status"
          class="flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs text-white"
        >
          <span
            class="h-1.5 w-1.5 rounded-full {cloudCard.dotClass}"
            aria-hidden="true"
          ></span>{cloudCard.chip}
        </span>
      </div>
    </section>
  {/if}

  {#if view.localReadFailed}
    <div
      data-testid="read-error"
      role="status"
      class="flex flex-col items-center gap-3 rounded-2xl border border-amber-300/50 bg-slate-950/65 px-6 py-10 text-center backdrop-blur-xl"
    >
      <CloudOff class="h-8 w-8 text-amber-200" aria-hidden="true" />
      <h2 class="font-serif text-lg font-semibold text-white">
        {progressT.readErrorTitle}
      </h2>
      <p class="text-sm text-white/85">{progressT.readErrorBody}</p>
    </div>
  {:else}
    <section
      data-testid="endings-summary"
      class="rounded-2xl border border-white/20 bg-slate-950/65 p-4 backdrop-blur-xl sm:p-6"
    >
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div class="min-w-0">
          <p class="font-serif text-2xl font-semibold text-white sm:text-3xl">
            {gallery.summary.endingsFound} <span class="text-base text-white/80 sm:text-xl">/ {gallery.summary.endingsTotal}</span>
          </p>
          <p class="mt-1 text-[0.65rem] text-white/85 sm:text-xs sm:uppercase sm:tracking-[0.16em]">
            {progressT.endingsFoundLabel}
          </p>
        </div>
        <p class="min-w-0 max-w-lg text-sm text-white/85">{endingsT.blurb}</p>
      </div>
      <div
        class="mt-4 flex gap-0.5 sm:gap-1"
        role="progressbar"
        aria-label={progressT.endingsFoundLabel}
        aria-valuemin="0"
        aria-valuemax={gallery.summary.endingsTotal}
        aria-valuenow={gallery.summary.endingsFound}
      >
        {#each Array.from({ length: gallery.summary.endingsTotal }, (_, index) => index) as index (index)}
          <span
            class="h-1.5 flex-1 rounded-full {index < gallery.summary.endingsFound
              ? 'bg-cyan-300'
              : 'bg-white/20'}"
            aria-hidden="true"
          ></span>
        {/each}
      </div>
    </section>

    <div class="grid gap-6 lg:grid-cols-[18rem_minmax(0,1fr)] lg:items-start">
      <nav
        data-testid="endings-rail"
        aria-label={endingsT.railLabel}
        class="hidden flex-col gap-5 rounded-2xl border border-white/20 bg-slate-950/65 p-4 backdrop-blur-xl lg:sticky lg:top-6 lg:flex"
      >
        <div class="flex flex-col gap-1.5">
          <h2 class="px-3 text-[0.65rem] font-medium uppercase tracking-[0.16em] text-white/80">
            {endingsT.sagas}
          </h2>
          <ul class="flex flex-col gap-1">
            {#each sagas as story (story.card.entry.id)}
              {@render railItem(story)}
            {/each}
          </ul>
        </div>
        <div class="flex flex-col gap-1.5">
          <h2 class="px-3 text-[0.65rem] font-medium uppercase tracking-[0.16em] text-white/80">
            {endingsT.quickReads}
          </h2>
          <ul class="flex flex-col gap-1">
            {#each quickReads as story (story.card.entry.id)}
              {@render railItem(story)}
            {/each}
          </ul>
        </div>
      </nav>

      <div class="flex min-w-0 flex-col gap-6">
        <nav
          data-testid="endings-chips"
          aria-label={endingsT.chipsLabel}
          {@attach centerActiveChip}
          class="-mx-4 flex snap-x items-center gap-2 overflow-x-auto px-4 pb-1 lg:hidden"
        >
          <span class="shrink-0 text-[0.65rem] font-semibold uppercase tracking-[0.16em] text-slate-900">
            {endingsT.sagas}
          </span>
          {#each sagas as story (story.card.entry.id)}
            {@render chipItem(story)}
          {/each}
          <span class="ml-2 shrink-0 text-[0.65rem] font-semibold uppercase tracking-[0.16em] text-slate-900">
            {endingsT.quickReads}
          </span>
          {#each quickReads as story (story.card.entry.id)}
            {@render chipItem(story)}
          {/each}
        </nav>

        {#if selected}
          {@const accent = STORY_ACCENTS[selected.card.entry.accent]}
          {@const Icon = storyIconFor(selected.card.entry.id)}
          <header
            data-testid="ending-header"
            class="flex flex-col gap-3 rounded-2xl border border-white/20 bg-slate-950/65 p-4 backdrop-blur-xl sm:flex-row sm:items-center sm:gap-4 sm:p-5"
          >
            <div class="flex min-w-0 items-center gap-3 sm:flex-1 sm:gap-4">
              <span
                class="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-linear-to-br text-white {accent.cover}"
              >
                <Icon class="h-6 w-6" aria-hidden="true" />
              </span>
              <div class="min-w-0 flex-1">
                <h2 class="font-serif text-xl font-semibold text-white sm:text-2xl">
                  {selected.card.title}
                </h2>
                <p class="mt-1 text-sm text-white/85">
                  {storyFoundText(
                    selected.card.endingsFound,
                    selected.card.endingsTotal
                  )} · {selected.card.entry.format === 'saga'
                    ? progressT.formatSaga
                    : progressT.formatShort}
                </p>
              </div>
            </div>
            <a
              href={selected.card.href}
              class="inline-flex min-h-11 w-fit shrink-0 items-center rounded-full border border-white/25 bg-white/10 px-4 text-sm font-semibold text-white transition-colors hover:bg-white/15"
            >
              {endingsT.openStory}
            </a>
          </header>

          {#if selected.complete}
            <div
              class="flex items-center gap-3 rounded-2xl border border-emerald-300/50 bg-emerald-950/70 px-4 py-3 text-sm font-semibold text-emerald-50 backdrop-blur-xl"
            >
              <Check class="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{storiesT.allEndingsFound}</span>
            </div>
          {:else if selected.notStarted}
            <a
              href={selected.card.href}
              class="flex min-h-12 items-center justify-center gap-2 rounded-2xl border border-white/20 bg-white px-4 py-3 text-sm font-semibold text-blue-900 transition-colors hover:bg-sky-50"
            >
              <BookOpen class="h-4 w-4" aria-hidden="true" />
              <span>{storiesT.start}</span>
            </a>
          {/if}

          <ul class="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {#each selected.slots as slot (`${selected.card.entry.id}-${slot.n}`)}
              {@const accent = STORY_ACCENTS[selected.card.entry.accent]}
              {@const Icon = storyIconFor(selected.card.entry.id)}
              {@const avatarUrl = slot.locked ? undefined : slot.avatarUrl}
              {#if slot.locked}
                {@render lockedCard(slot.n)}
              {:else}
                <li
                  data-testid="ending-card-found"
                  class="flex items-center gap-3 rounded-2xl border border-white/20 bg-slate-950/65 p-3 backdrop-blur-xl transition-colors duration-300 sm:gap-4 sm:p-4 {accent.ring}"
                >
                  {#if avatarUrl && !failedAvatars.has(avatarUrl)}
                    <img
                      src={avatarUrl}
                      alt=""
                      width="256"
                      height="256"
                      loading="lazy"
                      decoding="async"
                      data-testid="ending-avatar-img"
                      class="h-[4.25rem] w-[4.25rem] shrink-0 rounded-xl border border-white/20 object-cover sm:h-[5.5rem] sm:w-[5.5rem]"
                      onerror={() => failedAvatars.add(avatarUrl)}
                    />
                  {:else}
                    <span
                      data-testid="ending-avatar-fallback"
                      class="flex h-[4.25rem] w-[4.25rem] shrink-0 items-center justify-center rounded-xl bg-linear-to-br text-white sm:h-[5.5rem] sm:w-[5.5rem] {accent.cover}"
                    >
                      <Icon class="h-7 w-7 sm:h-9 sm:w-9" aria-hidden="true" />
                    </span>
                  {/if}
                  <div class="flex min-w-0 flex-1 flex-col gap-1">
                    <span class="text-[0.65rem] font-medium uppercase tracking-[0.16em] {accent.text}">
                      {slot.kind}
                    </span>
                    <h3 class="font-serif text-base font-semibold leading-snug text-white sm:text-lg">
                      {slot.name}
                    </h3>
                    {#if slot.summary}
                      <p data-ending-summary class="text-xs leading-relaxed text-white/85 sm:text-sm">
                        {slot.summary}
                      </p>
                    {/if}
                    <a
                      href={slot.href}
                      aria-label="{storiesT.readAgain} — {slot.name}"
                      class="mt-1 inline-flex min-h-9 w-fit items-center rounded-full border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-white/15"
                    >
                      {storiesT.readAgain}
                    </a>
                  </div>
                </li>
              {/if}
            {/each}
          </ul>
        {/if}
      </div>
    </div>
  {/if}
</div>
