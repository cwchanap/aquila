<script lang="ts">
  import { SvelteSet } from 'svelte/reactivity';
  import type { StoryAccent } from '@aquila/stories/catalog';
  import { STORY_ACCENTS, storyIconFor } from '@/lib/story-presentation';

  let {
    avatarUrl,
    storyId,
    accent,
    class: className,
    iconClass,
    failedUrls = new SvelteSet<string>(),
  }: {
    avatarUrl: string | undefined;
    storyId: string;
    accent: StoryAccent;
    class: string;
    iconClass: string;
    failedUrls?: SvelteSet<string>;
  } = $props();

  const Icon = $derived(storyIconFor(storyId));
</script>

{#if avatarUrl && !failedUrls.has(avatarUrl)}
  <img
    src={avatarUrl}
    alt=""
    width="256"
    height="256"
    loading="lazy"
    decoding="async"
    data-testid="ending-avatar-img"
    class="shrink-0 border border-white/20 object-cover {className}"
    onerror={() => failedUrls.add(avatarUrl)}
  />
{:else}
  <span
    data-testid="ending-avatar-fallback"
    class="flex shrink-0 items-center justify-center bg-linear-to-br text-white {STORY_ACCENTS[accent].cover} {className}"
  >
    <Icon class={iconClass} aria-hidden="true" />
  </span>
{/if}
