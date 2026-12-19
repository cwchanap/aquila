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

  onMount(() => view.mount());
</script>

{#snippet lockedCard(n: number)}
  <li
    data-testid="ending-card-locked"
    class="flex items-center gap-3 rounded-2xl border border-white/10 bg-slate-950/20 p-3 backdrop-blur-xl sm:gap-4 sm:p-4"
  >
    <span
      class="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-white/40 sm:h-20 sm:w-20"
      aria-hidden="true"
    >
      <Lock class="h-6 w-6 sm:h-7 sm:w-7" />
    </span>
    <span class="flex min-w-0 flex-1 flex-col gap-1">
      <span class="text-[0.65rem] font-medium uppercase tracking-[0.16em] text-white/45">
        {fill(endingsT.slot, { n })}
      </span>
      <span class="font-serif text-base font-semibold text-white/55 sm:text-lg">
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
        ? 'border-white/30 bg-white/15 text-white'
        : 'border-transparent text-white/75 hover:bg-white/10 hover:text-white'}"
    >
      <span
        class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-linear-to-br text-white {accent.cover}"
      >
        <Icon class="h-4 w-4" aria-hidden="true" />
      </span>
      <span class="min-w-0 flex-1 truncate font-serif text-sm font-semibold">
        {story.card.title}
      </span>
      <span
        class="shrink-0 text-xs tabular-nums {story.complete
          ? 'text-emerald-200'
          : 'text-white/60'}"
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
      ? 'border-white/40 bg-white text-blue-900'
      : 'border-white/20 bg-slate-950/35 text-white/80 backdrop-blur-xl hover:bg-white/10'}"
  >
    <Icon class="h-3.5 w-3.5 {active ? '' : accent.text}" aria-hidden="true" />
    {story.card.title}
  </button>
{/snippet}

<div class="mx-auto flex w-full flex-col gap-6" data-testid="endings">
  {#if view.authState === 'signed-in'}
    <section
      data-testid="save-card"
      class="flex items-center gap-4 rounded-2xl border border-white/25 bg-slate-950/30 p-4 backdrop-blur-xl sm:p-5"
    >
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
        <p class="text-sm text-white/75">{cloudCard.body}</p>
      </div>
      <div class="flex shrink-0 items-center gap-2">
        {#if cloudState === 'failed'}
          <button
            type="button"
            onclick={() => void view.retry()}
            class="rounded-full border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-white/20"
          >
            {common.retry}
          </button>
        {/if}
        <span
          role="status"
          class="flex shrink-0 items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-xs text-white/85"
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
      class="flex flex-col items-center gap-3 rounded-2xl border border-amber-300/40 bg-slate-950/25 px-6 py-10 text-center backdrop-blur-xl"
    >
      <CloudOff class="h-8 w-8 text-amber-200" aria-hidden="true" />
      <h2 class="font-serif text-lg font-semibold text-white">
        {progressT.readErrorTitle}
      </h2>
      <p class="text-sm text-white/75">{progressT.readErrorBody}</p>
    </div>
  {:else}
    <section
      data-testid="endings-summary"
      class="rounded-2xl border border-white/15 bg-slate-950/30 p-4 backdrop-blur-xl sm:p-6"
    >
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p class="font-serif text-2xl font-semibold text-white sm:text-3xl">
            {gallery.summary.endingsFound} <span class="text-base text-white/60 sm:text-xl">/ {gallery.summary.endingsTotal}</span>
          </p>
          <p class="mt-1 text-[0.65rem] text-white/75 sm:text-xs sm:uppercase sm:tracking-[0.16em]">
            {progressT.endingsFoundLabel}
          </p>
        </div>
        <p class="max-w-lg text-sm text-white/75">{endingsT.blurb}</p>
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
              ? 'bg-cyan-300/80'
              : 'bg-white/15'}"
            aria-hidden="true"
          ></span>
        {/each}
      </div>
    </section>

    <div class="grid gap-6 lg:grid-cols-[16rem_minmax(0,1fr)] lg:items-start">
      <nav
        data-testid="endings-rail"
        aria-label={endingsT.railLabel}
        class="hidden flex-col gap-5 rounded-2xl border border-white/15 bg-slate-950/25 p-4 backdrop-blur-xl lg:sticky lg:top-6 lg:flex"
      >
        <div class="flex flex-col gap-1.5">
          <h2 class="px-3 text-[0.65rem] font-medium uppercase tracking-[0.16em] text-white/50">
            {endingsT.sagas}
          </h2>
          <ul class="flex flex-col gap-1">
            {#each sagas as story (story.card.entry.id)}
              {@render railItem(story)}
            {/each}
          </ul>
        </div>
        <div class="flex flex-col gap-1.5">
          <h2 class="px-3 text-[0.65rem] font-medium uppercase tracking-[0.16em] text-white/50">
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
          class="-mx-4 flex snap-x items-center gap-2 overflow-x-auto px-4 pb-1 lg:hidden"
        >
          <span class="shrink-0 text-[0.65rem] font-medium uppercase tracking-[0.16em] text-white/50">
            {endingsT.sagas}
          </span>
          {#each sagas as story (story.card.entry.id)}
            {@render chipItem(story)}
          {/each}
          <span class="ml-2 shrink-0 text-[0.65rem] font-medium uppercase tracking-[0.16em] text-white/50">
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
            class="flex flex-wrap items-start gap-4 rounded-2xl border border-white/15 bg-slate-950/30 p-4 backdrop-blur-xl sm:items-center sm:p-5"
          >
            <span
              class="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-linear-to-br text-white {accent.cover}"
            >
              <Icon class="h-6 w-6" aria-hidden="true" />
            </span>
            <div class="min-w-0 flex-1">
              <h2 class="font-serif text-xl font-semibold text-white sm:text-2xl">
                {selected.card.title}
              </h2>
              <p class="mt-1 text-sm text-white/75">
                {fill(endingsT.storyFound, {
                  found: selected.card.endingsFound,
                  total: selected.card.endingsTotal,
                })} · {selected.card.entry.format === 'saga'
                  ? progressT.formatSaga
                  : progressT.formatShort}
              </p>
            </div>
            <a
              href={selected.card.href}
              class="inline-flex min-h-11 shrink-0 items-center rounded-full border border-white/25 bg-white/10 px-4 text-sm font-semibold text-white transition-colors hover:bg-white/20"
            >
              {endingsT.openStory}
            </a>
          </header>

          {#if selected.complete}
            <div
              class="flex items-center gap-3 rounded-2xl border border-emerald-300/35 bg-emerald-400/10 px-4 py-3 text-sm font-semibold text-emerald-100 backdrop-blur-xl"
            >
              <Check class="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{storiesT.allEndingsFound}</span>
            </div>
          {:else if selected.notStarted}
            <a
              href={selected.card.href}
              class="flex min-h-12 items-center justify-center gap-2 rounded-2xl border border-white/20 bg-white/10 px-4 py-3 text-sm font-semibold text-white backdrop-blur-xl transition-colors hover:bg-white/20"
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
                  class="flex items-center gap-3 rounded-2xl border border-white/15 bg-slate-950/35 p-3 backdrop-blur-xl transition-colors duration-300 sm:gap-4 sm:p-4 {accent.ring}"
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
                      class="h-16 w-16 shrink-0 rounded-xl border border-white/15 object-cover sm:h-20 sm:w-20"
                      onerror={() => failedAvatars.add(avatarUrl)}
                    />
                  {:else}
                    <span
                      data-testid="ending-avatar-fallback"
                      class="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-linear-to-br text-white sm:h-20 sm:w-20 {accent.cover}"
                    >
                      <Icon class="h-6 w-6 sm:h-7 sm:w-7" aria-hidden="true" />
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
                      <p data-ending-summary class="text-xs leading-relaxed text-white/75 sm:text-sm">
                        {slot.summary}
                      </p>
                    {/if}
                    <a
                      href={slot.href}
                      class="mt-1 inline-flex min-h-9 w-fit items-center rounded-full border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-white/20"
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
