<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import type { DialogueEntry, MysteryIcon, StoryNotesPayload } from '@aquila/stories';
  import type { AudioAssetType } from '@aquila/stories/runtime-assets';
  import type { Locale } from '@aquila/stories';
  import { getTranslations, localeLangTag } from '@aquila/stories/translations';
  import { getCatalogEntry } from '@aquila/stories/catalog';
  import {
    hasCastInclusiveBackgrounds,
    hasStoryText,
    hasStoryNotes,
    isRegisteredStoryId,
    loadStoryContent,
    loadStoryNotes,
    resolveStoryTextLocale,
    supportsVisualMode,
    type AsyncStoryLoaderResult,
  } from '@aquila/stories/async';
  import { readerState } from '@/lib/reader-state.svelte';
  import { logger } from '@/lib/logger';
  import type { StoryProgress } from '@/lib/story-progress-store';
  import { actLabel, extractActName } from '@/lib/act-navigation';
  import { buildEndingScreen } from '@/lib/ending-gallery';
  import { fill } from '@/lib/story-select';
  import { STORY_ACCENTS } from '@/lib/story-presentation';
  import { buildHistoryLines, updateReaderHistory, type ReaderHistory } from '@/lib/reader-history';
  import { focusTrap } from '@/lib/focus-trap';
  import {
      selectCharacterNotes,
      reachedEvents,
      type ReachedEvents,
  } from '@/lib/character-notes';
  import { selectMysteryNotes } from '@/lib/mystery-notes';
  import { toastMenuClampLine } from '@/lib/toast-menu-clamp';
  import { itemRevealKeys, revealKeys } from '@/lib/note-notifications';
  import {
    getNoteNotifications,
    absorbPersistedNoteNotifications,
    markNoteOpened,
    noteOpenedVersion,
  } from '@/lib/note-notifications-store.svelte';
  import {
    readReaderMode,
    writeReaderMode,
    type ReaderMode,
  } from '@/lib/reader-mode';
  import {
    alignSecondDialogue,
    readSecondLanguage,
    secondChoiceLabels,
    secondLanguageOptions,
    writeSecondLanguage,
    type SecondLanguage,
  } from '@/lib/reader-second-language';
  import { readFurigana, writeFurigana } from '@/lib/reader-furigana';
  import { readTypingSpeed, writeTypingSpeed, resolveTypingDelay, type TypingSpeed } from '@/lib/reader-typing-speed';
  import {
    createSfxPlayer as createDefaultSfxPlayer,
  } from '@/lib/audio/sfx-player';
  import {
    createAudioRuntime as createDefaultAudioRuntime,
    type AudioReaderRuntime,
  } from '@/lib/audio/audio-runtime';
  import { readSfxEnabled, writeSfxEnabled } from '@/lib/audio/sfx-preference';
  import {
    createBgmPlayer as createDefaultBgmPlayer,
  } from '@/lib/audio/bgm-player';
  import { readBgmEnabled, writeBgmEnabled } from '@/lib/audio/bgm-preference';
  import {
    createVoicePlayer as createDefaultVoicePlayer,
  } from '@/lib/audio/voice-player';
  import {
    readVoiceEnabled,
    writeVoiceEnabled,
  } from '@/lib/audio/voice-preference';
  import {
    nextBgmSelection,
  } from '@/lib/audio/bgm-transition';
  import {
    isChoicePosition,
    isReaderInteractiveTarget,
    isReaderProgressionTarget,
  } from '@/lib/reader-interaction';
  import {
    nextSfxCommand,
    pendingSfxAfterTransition,
    sameLinePosition,
    type LinePosition,
  } from '@/lib/audio/sfx-transition';
  import {
    createVisualRuntime as createDefaultVisualRuntime,
    type RuntimeReleaseIdentity,
    type VisualReleaseIdentity,
    type VisualSnapshot,
    type VisualReaderRuntime,
  } from '@/lib/visual-assets';
  import {
    hasRealDecision,
    visibleSceneIds,
  } from '@/lib/story-map';
  import NovelReader from '@/components/NovelReader.svelte';
  import CrossroadsDialog from '@/components/CrossroadsDialog.svelte';
  import EndingAvatar from '@/components/EndingAvatar.svelte';
  import MobileNovelReader from '@/components/MobileNovelReader.svelte';
  import ReaderSettingsMenu from '@/components/ReaderSettingsMenu.svelte';
  import StoryMapSheet from '@/components/StoryMapSheet.svelte';
  import VisualNovelReader from '@/components/VisualNovelReader.svelte';
  import NotesContent from '@/components/NotesContent.svelte';
  import NoteToast from '@/components/NoteToast.svelte';
  import Button from '@/components/ui/Button.svelte';
  import { Star, Users, X } from 'lucide-svelte';
  import { isEndingPosition } from '@/lib/reader-interaction';
  import { noteToastHeadline } from '@/lib/note-toast-text';

  function defaultOnNext(): void {
    if (
      isEndingPosition(
        readerState.activeFlow,
        readerState.currentSceneId,
        readerState.dialogueIndex,
        readerState.dialogue.length,
        Boolean(readerState.choice)
      )
    ) {
      readerState.endingOpen = true;
    }
  }

  let {
    onChoice = () => {},
    onBookmark = () => {},
    onNext = defaultOnNext,
    onNavigate = () => {},
    onIndexChange = () => {},
    getSceneDialogue = () => null,
    getCurrentStoryProgressSnapshot = () => null,
    createVisualRuntime = createDefaultVisualRuntime,
    createSfxPlayer = createDefaultSfxPlayer,
    createBgmPlayer = createDefaultBgmPlayer,
    createVoicePlayer = createDefaultVoicePlayer,
    createAudioRuntime = createDefaultAudioRuntime,
    onRetry = () => {},
    showBookmarkButton = true,
    backUrl = '/',
    loadSecondLanguageContent = loadStoryContent,
  }: {
    onChoice?: (nextScene: string) => void;
    onBookmark?: (dialogueNumber: number) => void;
    onNext?: () => void;
    onNavigate?: (sceneId: string, at?: 'start' | 'end') => void;
    onIndexChange?: (index: number) => void;
    getSceneDialogue?: (
      storyId: string,
      sceneId: string
    ) => readonly DialogueEntry[] | null;
    getCurrentStoryProgressSnapshot?: () => StoryProgress | null;
    createVisualRuntime?: typeof createDefaultVisualRuntime;
    createSfxPlayer?: typeof createDefaultSfxPlayer;
    createBgmPlayer?: typeof createDefaultBgmPlayer;
    createVoicePlayer?: typeof createDefaultVoicePlayer;
    createAudioRuntime?: (
      storyId: string,
      origin: string
    ) => AudioReaderRuntime | null;
    onRetry?: () => void;
    showBookmarkButton?: boolean;
    backUrl?: string;
    loadSecondLanguageContent?: (
      storyId: string,
      locale: Locale
    ) => Promise<AsyncStoryLoaderResult>;
  } = $props();

  // Full reactive store->props bridge: every progressive field is derived here.
  let dialogue = $derived(readerState.dialogue);
  let choice = $derived(readerState.choice);
  let storyId = $derived(readerState.storyId);
  let currentSceneId = $derived(readerState.currentSceneId);
  let canGoNext = $derived(readerState.canGoNext);
  let locale = $derived(readerState.locale);
  let dialogueIndex = $derived(readerState.dialogueIndex);
  let activeFlow = $derived(readerState.activeFlow);
  let loadStatus = $derived(readerState.loadStatus);
  let loadError = $derived(readerState.loadError);
  let hasActivePayload = $derived(readerState.hasActivePayload);
  let isBlocking = $derived(
    loadStatus === 'loading' || loadStatus === 'error'
  );
  let t = $derived(getTranslations(locale));
  let readerReadyElement: HTMLElement | null = $state(null);
  // The saved choice applies to every story that has visuals; a text-only
  // story reads as text without overwriting it.
  let preferredMode = $state(readReaderMode());
  let visualModeAvailable = $derived(supportsVisualMode(storyId));
  let readerMode: ReaderMode = $derived(
    visualModeAvailable ? preferredMode : 'text'
  );
  // Second language for learners: a translation line under every story line.
  // The text is read in the page locale when the story has it, otherwise in
  // its zh source; the second language is any other language the story has.
  let secondLanguage = $state<SecondLanguage>(readSecondLanguage());
  let textLocale: Locale = $derived(
    isRegisteredStoryId(storyId)
      ? resolveStoryTextLocale(storyId, locale)
      : locale
  );
  // Offered only when the story has text in at least one other language.
  let secondLanguageChoices = $derived.by(() => {
    const choices = secondLanguageOptions(textLocale).map(option => ({
      locale: option,
      available: hasStoryText(storyId, option),
    }));
    return choices.some(option => option.available) ? choices : [];
  });
  let activeSecondLocale: Locale | null = $derived(
    secondLanguage !== 'off' &&
      secondLanguage !== textLocale &&
      hasStoryText(storyId, secondLanguage)
      ? secondLanguage
      : null
  );
  let secondStory = $state<{
    key: string;
    content: AsyncStoryLoaderResult;
  } | null>(null);
  let secondStoryKey = $derived(
    activeSecondLocale ? `${storyId}:${activeSecondLocale}` : null
  );
  let secondContent = $derived(
    secondStory && secondStory.key === secondStoryKey
      ? secondStory.content
      : null
  );
  let secondDialogue = $derived(
    secondContent
      ? alignSecondDialogue(
          dialogue,
          secondContent.dialogue[currentSceneId]
        )
      : null
  );
  let history: ReaderHistory = { storyId: '', current: null, segments: [] };
  let historySegments = $state.raw<ReaderHistory['segments']>([]);
  $effect(() => {
    const position = {
      storyId,
      sceneId: currentSceneId,
      lastIndex: dialogueIndex,
      ready: loadStatus === 'ready' && hasActivePayload && activeFlow !== null && dialogue.length > 0,
    };
    const next = updateReaderHistory(history, position);
    if (next.segments !== history.segments) historySegments = next.segments;
    history = next;
  });
  let historyLines = $derived.by(() => {
    const segments = [...historySegments, { sceneId: currentSceneId, lastIndex: dialogueIndex }];
    return buildHistoryLines(
      segments,
      sceneId => sceneId === currentSceneId ? dialogue : getSceneDialogue(storyId, sceneId),
      secondContent?.dialogue,
      t
    );
  });
  let secondChoice = $derived.by(() => {
    if (!secondContent || !choice || !activeFlow) return null;
    const next = activeFlow.nodes.find(
      node => node.kind === 'scene' && node.sceneId === currentSceneId
    )?.next;
    if (!next?.startsWith('choice:')) return null;
    return secondChoiceLabels(
      choice,
      secondContent.choices[next.slice('choice:'.length)]
    );
  });
  let textLang = $derived(localeLangTag(textLocale));
  let secondLang = $derived(
    activeSecondLocale ? localeLangTag(activeSecondLocale) : undefined
  );

  $effect(() => {
    const key = secondStoryKey;
    const second = activeSecondLocale;
    const activeStoryId = storyId;
    if (!key || !second || secondStory?.key === key) return;
    void loadSecondLanguageContent(activeStoryId, second)
      .then(content => {
        if (!destroyed && secondStoryKey === key) {
          secondStory = { key, content };
        }
      })
      .catch(error => {
        // The main text stays readable; only the translation line is missing.
        logger.warn('Second-language text unavailable', {
          storyId: activeStoryId,
          locale: second,
          error: error instanceof Error ? error.message : String(error),
        });
      });
  });

  function setSecondLanguage(value: SecondLanguage): void {
    if (secondLanguage === value) return;
    secondLanguage = value;
    writeSecondLanguage(value);
  }

  // Furigana over Japanese text, whether it is the story text or the
  // second language.
  let furigana = $state(readFurigana());
  let typingPreference = $state<TypingSpeed | null>(readTypingSpeed());
  let prefersReducedMotion = $state(
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );
  let typingDelay = $derived(resolveTypingDelay(typingPreference, prefersReducedMotion));
  let typingSpeed: TypingSpeed = $derived(typingDelay === 0 ? 'instant' : typingDelay === 10 ? 'fast' : 'normal');

  function setTypingSpeed(value: TypingSpeed): void {
    typingPreference = value;
    writeTypingSpeed(value);
  }
  let furiganaAvailable = $derived(
    textLocale === 'ja' || activeSecondLocale === 'ja'
  );

  function setFurigana(on: boolean): void {
    furigana = on;
    writeFurigana(on);
  }

  let audioRuntime: AudioReaderRuntime | null = $state(null);
  let audioReleaseIdentity: RuntimeReleaseIdentity | null = $state(null);
  let audioRuntimeStoryId: string | null = $state(null);
  let audioRuntimeAttempted = $state(false);
  let audioInitialLoadPending = $state(false);
  let sfxEnabled = $state(readSfxEnabled());
  let bgmEnabled = $state(readBgmEnabled());
  const sfxPlayer = createSfxPlayer(
    undefined,
    cueKey => resolveAudioPlayerUrl('sfx', cueKey)
  );
  const bgmPlayer = createBgmPlayer(
    undefined,
    cueKey => resolveAudioPlayerUrl('bgm', cueKey)
  );
  let voiceEnabled = $state(readVoiceEnabled());
  const voicePlayer = createVoicePlayer();
  // The story whose voice index has loaded. History only offers a replay
  // once it knows which lines have a take.
  let voiceLoadedStoryId = $state<string | null>(null);
  let historyVoice = $derived(
    voiceEnabled && voiceLoadedStoryId === storyId ? voicePlayer : null
  );
  let selectedBgmKey: string | null = null;
  let bgmActivated = false;
  let visualRuntime: VisualReaderRuntime | null = $state(null);
  let visualStatus = $state<VisualSnapshot['status']>(null);
  // Identity of the validated release serving visuals. Held in shell state
  // (not in the visual leaf) so the data-asset-* attributes on the reader-ready
  // host survive text-mode switches and responsive leaf remounts.
  let visualIdentity = $state<VisualReleaseIdentity | null>(null);
  let visualRuntimeStoryId: string | null = $state(null);
  let visualRuntimeAttempted = $state(false);
  let runtimeTransitioning = $state(false);
  let runtimeGeneration = 0;
  let destroyed = false;
  let removeVisibilityListener = () => {};
  let removePageShowListener = () => {};
  let visualStatusText = $derived(
    readerMode !== 'visual'
      ? null
      : visualStatus === 'stale'
        ? t.reader.visualStaleRelease
        : visualStatus === 'fallback'
          ? t.reader.visualAssetFallback
          : visualStatus === 'unavailable'
            ? t.reader.visualUnavailable
            : null
  );

  function setReaderMode(mode: ReaderMode): void {
    if (readerMode === mode) return;
    if (mode === 'visual' && !visualModeAvailable) return;
    if (mode === 'text') {
      sfxPlayer.stop();
      voicePlayer.stop();
      bgmPlayer.stop();
      bgmActivated = false;
    }
    const retainedRuntime =
      mode === 'visual' &&
      visualRuntimeStoryId === storyId
        ? visualRuntime
        : null;
    const retainedAudioRuntime =
      mode === 'visual' &&
      audioRuntimeStoryId === storyId
        ? audioRuntime
        : null;
    preferredMode = mode;
    writeReaderMode(mode);
    if (retainedRuntime) void retainedRuntime.softRevalidate();
    if (retainedAudioRuntime && !audioInitialLoadPending) {
      softRevalidateAudioRuntime();
    }
  }

  function runtimeOrigin(): string {
    return globalThis.location?.origin ?? 'http://localhost';
  }

  function handleVisualStatusChange(
    status: VisualSnapshot['status']
  ): void {
    visualStatus = status;
  }

  function resolveAudioPlayerUrl(
    type: AudioAssetType,
    cueKey: string
  ): string | undefined {
    const runtime = audioRuntime;
    if (!runtime) {
      logger.warn('Visual-novel audio unavailable', {
        type,
        cueKey,
        reason: 'runtime-unavailable',
      });
      return undefined;
    }
    const result = runtime.resolve(type, cueKey);
    if (result.status === 'unavailable') {
      logger.warn('Visual-novel audio cue unavailable', {
        type,
        cueKey,
        reason: result.reason,
      });
      return undefined;
    }
    return result.url;
  }

  function ensureVisualRuntime(activeStoryId: string): void {
    if (
      destroyed ||
      runtimeTransitioning ||
      (visualRuntimeAttempted &&
        visualRuntimeStoryId === activeStoryId)
    ) {
      return;
    }
    visualRuntimeStoryId = activeStoryId;
    visualRuntimeAttempted = true;
    visualRuntime = createVisualRuntime(
      activeStoryId,
      runtimeOrigin(),
      getSceneDialogue
    );
  }

  function currentLinePosition(): LinePosition {
    return {
      storyId,
      sceneId: currentSceneId,
      index: dialogueIndex,
    };
  }

  function finishInitialAudioLoad(
    activeStoryId: string,
    generation: number,
    identity: RuntimeReleaseIdentity | null
  ): void {
    if (
      destroyed ||
      generation !== runtimeGeneration ||
      audioRuntimeStoryId !== activeStoryId
    ) {
      return;
    }

    audioReleaseIdentity = identity;
    audioInitialLoadPending = false;
    // Drop any SFX that was queued while the release was loading — replaying
    // it here would call HTMLAudioElement.play() outside the user gesture that
    // caused the transition, which WebKit rejects (and the players swallow the
    // rejection). BGM is not replayed either; the next eligible reader
    // interaction (pointerdown on the reader-ready host) calls activateBgm(),
    // which starts armed BGM now that audioInitialLoadPending is false.
  }

  function ensureAudioRuntime(activeStoryId: string): void {
    if (
      destroyed ||
      runtimeTransitioning ||
      (audioRuntimeAttempted && audioRuntimeStoryId === activeStoryId)
    ) {
      return;
    }
    audioRuntimeStoryId = activeStoryId;
    audioRuntimeAttempted = true;
    const runtime = createAudioRuntime(activeStoryId, runtimeOrigin());
    audioRuntime = runtime;
    audioReleaseIdentity = null;
    if (!runtime) {
      audioInitialLoadPending = false;
      return;
    }

    audioInitialLoadPending = true;
    const generation = runtimeGeneration;
    void runtime
      .loadActiveRelease()
      .then(identity =>
        finishInitialAudioLoad(activeStoryId, generation, identity)
      )
      .catch(() => {
        if (
          !destroyed &&
          generation === runtimeGeneration &&
          audioRuntimeStoryId === activeStoryId
        ) {
          audioInitialLoadPending = false;
        }
      });
  }

  function softRevalidateAudioRuntime(): void {
    const runtime = audioRuntime;
    if (!runtime) return;
    const activeStoryId = audioRuntimeStoryId;
    const generation = runtimeGeneration;
    void runtime
      .softRevalidate()
      .then(identity => {
        if (
          !destroyed &&
          generation === runtimeGeneration &&
          activeStoryId !== null &&
          audioRuntimeStoryId === activeStoryId &&
          storyId === activeStoryId
        ) {
          audioReleaseIdentity = identity;
        }
      })
      .catch(() => {
        // Soft revalidation is best-effort; retain the accepted identity.
      });
  }

  async function disposeRuntimesForStoryChange(
    nextStoryId: string
  ): Promise<void> {
    const generation = ++runtimeGeneration;
    const visual = visualRuntime;
    const audio = audioRuntime;
    visualRuntime = null;
    audioRuntime = null;
    visualIdentity = null;
    audioReleaseIdentity = null;
    visualRuntimeStoryId = nextStoryId;
    audioRuntimeStoryId = nextStoryId;
    visualRuntimeAttempted = false;
    audioRuntimeAttempted = false;
    audioInitialLoadPending = false;
    runtimeTransitioning = true;
    try {
      audio?.dispose();
    } catch {
      // Swallow disposal errors — the runtime is being replaced regardless.
    }
    try {
      await visual?.dispose();
    } catch {
      // Swallow disposal errors — fire-and-forget must not produce
      // unhandled rejections. The runtime is being replaced regardless.
    }
    if (destroyed || generation !== runtimeGeneration) return;
    runtimeTransitioning = false;
  }

  $effect(() => {
    const activeStoryId = storyId;
    const wantsVisualRuntime =
      readerMode === 'visual' &&
      hasActivePayload &&
      activeFlow !== null;
    const wantsAudioRuntime =
      wantsVisualRuntime && (sfxEnabled || bgmEnabled);
    if (runtimeTransitioning) return;
    if (
      (visualRuntimeStoryId !== null &&
        visualRuntimeStoryId !== activeStoryId) ||
      (audioRuntimeStoryId !== null && audioRuntimeStoryId !== activeStoryId)
    ) {
      void disposeRuntimesForStoryChange(activeStoryId);
      return;
    }
    if (wantsVisualRuntime) ensureVisualRuntime(activeStoryId);
    if (wantsAudioRuntime) ensureAudioRuntime(activeStoryId);
  });

  // Track the validated release identity on the shell itself: the visual leaf
  // subscribes for its layers, but it unmounts on text-mode switches and
  // responsive remounts, so the identity must live here and be rendered on the
  // stable `reader-ready` host. Clearing the runtime clears the identity.
  $effect(() => {
    const runtime = visualRuntime;
    if (!runtime) {
      visualIdentity = null;
      return;
    }
    return runtime.controller.subscribe((snapshot) => {
      visualIdentity = snapshot.releaseIdentity;
    });
  });

  let lastActivePosition: LinePosition | null = $state(null);
  $effect(() => {
    const nextPosition = currentLinePosition();
    const previous = lastActivePosition;
    if (sameLinePosition(previous, nextPosition)) return;
    lastActivePosition = nextPosition;

    if (
      previous !== null &&
      readerMode === 'visual' &&
      visualRuntime &&
      visualRuntimeStoryId === storyId
    ) {
      void visualRuntime.softRevalidate();
    }

    const command = nextSfxCommand(
      previous,
      nextPosition,
      dialogue[dialogueIndex]?.sfx,
      { mode: readerMode, enabled: sfxEnabled, flow: activeFlow }
    );
    const delayed = pendingSfxAfterTransition(
      command,
      nextPosition,
      audioInitialLoadPending
    );
    if (!delayed) {
      if (command.type === 'play') {
        sfxPlayer.play(command.cueKey);
      } else if (command.type === 'stop') {
        sfxPlayer.stop();
      }
    }

    // Voice follows the line on screen; one dub plays for every language.
    if (readerMode === 'visual' && voiceEnabled) {
      voicePlayer.play(nextPosition.sceneId, dialogueIndex);
    } else {
      voicePlayer.stop();
    }

    const storyChanged =
      previous !== null && previous.storyId !== nextPosition.storyId;

    if (storyChanged) {
      bgmPlayer.stop();
      selectedBgmKey = null;
      bgmActivated = false;
    }

    const previousBgmKey = selectedBgmKey;
    const previousSceneLength =
      previous && previous.sceneId !== nextPosition.sceneId
        ? getSceneDialogue(previous.storyId, previous.sceneId)?.length ?? null
        : null;
    const nextBgmKey = nextBgmSelection(
      previous,
      nextPosition,
      dialogue,
      selectedBgmKey,
      activeFlow,
      previousSceneLength
    );
    selectedBgmKey = nextBgmKey;

    if (!storyChanged && previousBgmKey !== null && nextBgmKey === null) {
      bgmPlayer.stop();
    } else if (
      nextBgmKey !== null &&
      nextBgmKey !== previousBgmKey &&
      bgmActivated &&
      bgmEnabled &&
      !audioInitialLoadPending
    ) {
      bgmPlayer.play(nextBgmKey);
    }
  });

  $effect(() => {
    if (readerMode === 'visual' && voiceEnabled && storyId) {
      const loadingStoryId = storyId;
      // The player drops the old story's index when another story loads, so
      // that story's ready flag must not survive a return to it.
      if (untrack(() => voiceLoadedStoryId) !== loadingStoryId) {
        voiceLoadedStoryId = null;
      }
      void voicePlayer.load(loadingStoryId).then(ready => {
        // Only the story still on screen may publish readiness.
        if (!ready || destroyed || storyId !== loadingStoryId) return;
        voiceLoadedStoryId = loadingStoryId;
        // Speak the line on screen: it may have tried before the index
        // arrived, or Voice / Visual mode was just turned back on.
        if (readerMode === 'visual' && voiceEnabled) {
          voicePlayer.play(currentSceneId, dialogueIndex);
        }
      });
    }
  });

  // Svelte updates `inert` as a DOM property, which does not reflect to an
  // attribute in every runtime. Keep the actual attribute synchronized so
  // assistive technology, CSS selectors, and the inert polyfill all observe
  // the blocking state without replacing the mounted reader subtree.
  $effect(() => {
    if (!readerReadyElement) return;
    if (leafDisabled) readerReadyElement.setAttribute('inert', '');
    else readerReadyElement.removeAttribute('inert');
  });

  function loadErrorMessage(): string {
    if (loadError?.code === 'unknown-story') return t.reader.unknownStory;
    if (loadError?.code === 'unsupported-locale') {
      return t.reader.unsupportedLocale;
    }
    return t.reader.storyLoadFailed;
  }

  const MOBILE_QUERY = '(max-width: 1023px)';
  function readMatch(): boolean {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return false;
    }
    return window.matchMedia(MOBILE_QUERY).matches;
  }
  let isMobile = $state(readMatch());
  let settingsOpen = $state(false);
  let leafOverlayOpen = $state(false);
  let storyMapOpen = $state(false);
  let notesOpen = $state(false);
  let notesStoryId = $state<string | null>(null);
  let mobileDetailOpen = $state(false);
  let notesPayload = $state.raw<{ storyId: string; data: StoryNotesPayload } | null>(null);
  let notesFailedStoryId = $state<string | null>(null);
  let storyMapProgress = $state<StoryProgress | null>(null);
  // The story/scene/silent-sequence the snapshot was taken for, so the
  // notification effect waits for the matching refreshed snapshot instead of
  // diffing an intermediate stale view (never snapshot on every line).
  let storyMapProgressKey = $state<string | null>(null);
  let notesAvailable = $derived(hasStoryNotes(storyId) && hasActivePayload && activeFlow !== null);
  let notesModel = $derived(
    notesPayload?.storyId === storyId
      ? selectCharacterNotes({
          ...notesPayload.data, progress: storyMapProgress,
          live: { sceneId: currentSceneId, dialogueIndex }, locale, t,
        })
      : null
  );
  let mysteryModel = $derived(
    notesPayload?.storyId === storyId
      ? selectMysteryNotes({
          ...notesPayload.data, progress: storyMapProgress,
          live: { sceneId: currentSceneId, dialogueIndex }, locale, t,
        })
      : null
  );
  let notesReachedKeys = $derived(
    notesModel && mysteryModel
      ? revealKeys(storyId, notesModel, mysteryModel)
      : new Set<string>()
  );
  let notesUnopenedKeys = $derived.by(() => {
    void noteOpenedVersion();
    return getNoteNotifications().unopened(notesReachedKeys);
  });
  // One-shot selection request for a toast View; Task 4 produces it.
  let notesTarget = $state<{ kind: 'characters' | 'mysteries'; id: string } | null>(null);
  let notesPortraitUrl = $derived.by(() => {
    const runtime = readerMode === 'visual' && visualRuntimeStoryId === storyId ? visualRuntime : null;
    void visualIdentity;
    return runtime ? (characterId: string) => runtime.resolvePortraitUrl(characterId) : undefined;
  });
  let endingTitleElement = $state<HTMLElement | null>(null);
  let endingOpen = $derived(readerState.endingOpen && !isBlocking);
  let endingTitle = $derived.by(() => {
    const act = extractActName(currentSceneId);
    const label = act ? actLabel(act, t) : currentSceneId;
    return t.reader.storyMap.endingLabel.replace('{label}', label);
  });
  // Snapshot taken as the dialog opens so the found-count reflects the
  // progress that was just recorded for this reach.
  let endingProgress = $state<StoryProgress | null>(null);
  $effect.pre(() => {
    void readerState.endingProgressSeq;
    if (endingOpen)
      endingProgress = untrack(() => getCurrentStoryProgressSnapshot());
  });
  let endingScreen = $derived(
    endingOpen
      ? buildEndingScreen(
          getCatalogEntry(storyId),
          currentSceneId,
          endingProgress,
          locale,
          t
        )
      : null
  );
  let endingIsNew = $derived(
    readerState.newEnding?.storyId === storyId &&
      readerState.newEnding?.sceneId === currentSceneId
  );
  let restoreMobileMenuFocus = $state(false);
  let settingsAvailable = $derived(
    readerMode === 'visual' || !isMobile || isBlocking
  );
  let crossroadsPositionKey = $state<string | null>(null);
  let crossroadsKey = $derived(
    `${storyId ?? ''}\n${currentSceneId ?? ''}\n${dialogueIndex}\n${locale}\n${readerMode}`
  );
  let crossroadsOpen = $derived(
    crossroadsPositionKey !== null &&
      crossroadsPositionKey === crossroadsKey &&
      !isBlocking &&
      isChoicePosition(dialogueIndex, dialogue.length, choice !== null)
  );
  let leafDisabled = $derived(
    isBlocking ||
      settingsOpen ||
      storyMapOpen ||
      notesOpen ||
      endingOpen ||
      crossroadsOpen
  );
  let activeChoices = $derived(readerState.activeChoices);
  let storyMapAvailable = $derived(
    activeFlow !== null && hasRealDecision(activeFlow)
  );
  let storyTitle = $derived.by(() => {
    const id = readerState.storyId;
    if (id === null) return '';
    const key = getCatalogEntry(id)?.translationKey;
    return (
      (t.stories as unknown as Record<string, string>)[key ?? ''] ?? id
    );
  });
  let storyMapVisibleIds = $derived.by(
    (): ReadonlySet<string> | undefined => {
      if (!storyMapAvailable || !activeFlow) return undefined;
      return visibleSceneIds(activeFlow, storyMapProgress, currentSceneId);
    }
  );
  let overlayFocusTarget = $derived.by((): HTMLElement | null => {
    if (
      !(storyMapOpen || notesOpen || endingOpen || crossroadsOpen) ||
      typeof document === 'undefined'
    ) {
      return null;
    }
    const id =
      readerMode === 'text' && isMobile && !isBlocking
        ? 'mobile-reader-menu-trigger'
        : notesOpen ? 'reader-notes-trigger' : 'reader-settings-trigger';
    return document.getElementById(id);
  });

  async function changeReaderMode(mode: ReaderMode): Promise<void> {
    leafOverlayOpen = false;
    setReaderMode(mode);
    await tick();
    const triggerId =
      mode === 'text' && isMobile && !isBlocking
        ? 'mobile-reader-menu-trigger'
        : 'reader-settings-trigger';
    document.getElementById(triggerId)?.focus();
  }

  function setSfxEnabled(enabled: boolean): void {
    if (sfxEnabled === enabled) return;
    sfxEnabled = enabled;
    writeSfxEnabled(enabled);
    if (!enabled) {
      sfxPlayer.stop();
    }
  }

  function setVoiceEnabled(enabled: boolean): void {
    if (voiceEnabled === enabled) return;
    voiceEnabled = enabled;
    writeVoiceEnabled(enabled);
    if (!enabled) {
      voicePlayer.stop();
    }
  }

  function activateVisualAudio(): void {
    if (readerMode !== 'visual' || isBlocking) return;
    bgmActivated = true;
    voicePlayer.resume();
    if (bgmEnabled && selectedBgmKey && !audioInitialLoadPending) {
      bgmPlayer.play(selectedBgmKey);
    }
  }

  function activateBgm(event?: PointerEvent | KeyboardEvent): void {
    if (readerMode !== 'visual' || leafDisabled) return;
    if (
      event &&
      isReaderInteractiveTarget(event.target) &&
      !isReaderProgressionTarget(event.target)
    ) {
      return;
    }
    activateVisualAudio();
  }

  function handleBgmActivationKey(event: KeyboardEvent): void {
    if (readerMode !== 'visual' || leafDisabled) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const target = event.target ?? document.activeElement;
    if (
      isReaderInteractiveTarget(target) &&
      !isReaderProgressionTarget(target)
    ) {
      return;
    }
    activateBgm();
  }

  function setBgmEnabled(enabled: boolean): void {
    if (bgmEnabled === enabled) return;
    bgmEnabled = enabled;
    writeBgmEnabled(enabled);

    if (!enabled) {
      bgmActivated = false;
      bgmPlayer.stop();
      return;
    }

    if (readerMode === 'visual' && selectedBgmKey) {
      bgmActivated = true;
      if (!audioInitialLoadPending) bgmPlayer.play(selectedBgmKey);
    }
  }

  function handleVisualOverlayChange(open: boolean): void {
    leafOverlayOpen = open;
  }

  $effect.pre(() => {
    if (
      crossroadsPositionKey !== null &&
      (crossroadsPositionKey !== crossroadsKey ||
        isBlocking ||
        !isChoicePosition(dialogueIndex, dialogue.length, choice !== null))
    ) {
      crossroadsPositionKey = null;
    }
  });

  function openCrossroads(): void {
    if (
      leafDisabled ||
      !isChoicePosition(dialogueIndex, dialogue.length, choice !== null)
    ) {
      return;
    }
    crossroadsPositionKey = crossroadsKey;
  }

  function closeCrossroads(): void {
    if (crossroadsPositionKey === null) return;
    crossroadsPositionKey = null;
  }

  function handleCrossroadsSelect(nextScene: string): void {
    crossroadsPositionKey = null;
    activateVisualAudio();
    onChoice(nextScene);
  }

  $effect.pre(() => {
    if (
      readerState.endingOpen &&
      !isEndingPosition(
        activeFlow,
        currentSceneId,
        dialogueIndex,
        dialogue.length,
        Boolean(choice)
      )
    ) {
      readerState.endingOpen = false;
    }
  });

  $effect.pre(() => {
    if (storyMapOpen && !(storyMapAvailable && activeChoices !== null)) {
      storyMapOpen = false;
    }
  });

  $effect(() => {
    void readerState.storyId;
    void readerState.currentSceneId;
    // Silent navigation (same-scene history restore included) changes the
    // consumed view without changing the scene id, so the sequence is part
    // of the refresh key. dialogueIndex is intentionally NOT tracked.
    void readerState.silentPositionSeq;
    untrack(() => {
      storyMapProgress = getCurrentStoryProgressSnapshot();
      storyMapProgressKey = `${readerState.storyId}\n${readerState.currentSceneId}\n${readerState.silentPositionSeq}`;
    });
  });

  function refreshStoryMapSnapshot(): void {
    storyMapProgress = getCurrentStoryProgressSnapshot();
    storyMapProgressKey = `${readerState.storyId}\n${readerState.currentSceneId}\n${readerState.silentPositionSeq}`;
  }

  function openStoryMap(): void {
    if (!storyMapAvailable || leafDisabled) return;
    refreshStoryMapSnapshot();
    storyMapOpen = true;
  }

  // Cached notes load eagerly once the supported story is ready, so the
  // notification seed/diff has a payload before Notes is ever opened.
  // Nonblocking; a failed load is retried on the next explicit open or on
  // the story's next ready activation (a new silent-navigation sequence).
  let notesLoadingStoryId = $state<string | null>(null);
  // Request ownership: a completion that is not the newest request may
  // neither write payload/error over it nor clear its in-flight marker.
  let notesLoadToken = 0;
  // The silent-navigation sequence the failure was keyed to, so a same-story
  // ready activation (new sequence) retries the load without any user open.
  let notesFailedSeq = $state<number | null>(null);
  function requestNotesLoad(id: string): void {
    if (notesLoadingStoryId === id) return;
    notesFailedStoryId = null;
    notesFailedSeq = null;
    notesLoadingStoryId = id;
    const token = ++notesLoadToken;
    const requestSeq = readerState.silentPositionSeq;
    loadStoryNotes(id).then(data => {
      if (token !== notesLoadToken) return;
      notesLoadingStoryId = null;
      if (!destroyed && storyId === id) notesPayload = { storyId: id, data };
    }).catch(() => {
      if (token !== notesLoadToken) return;
      notesLoadingStoryId = null;
      // Failure state is keyed to the current activation: a stale
      // completion cannot flag the story that is active now.
      if (!destroyed && storyId === id) {
        notesFailedStoryId = id;
        notesFailedSeq = requestSeq;
      }
    });
  }
  $effect(() => {
    if (!notesAvailable) return;
    const id = storyId;
    if (notesPayload?.storyId === id || notesLoadingStoryId === id) return;
    if (
      notesFailedStoryId === id &&
      notesFailedSeq === readerState.silentPositionSeq
    )
      return;
    requestNotesLoad(id);
  });

  function notesOpenable(): boolean {
    return notesAvailable && !leafDisabled && !leafOverlayOpen && !isBlocking;
  }

  function openNotes(): void {
    if (!notesOpenable()) return;
    refreshStoryMapSnapshot();
    notesStoryId = storyId;
    notesOpen = true;
    if (notesFailedStoryId === storyId && notesPayload?.storyId !== storyId) {
      requestNotesLoad(storyId);
    }
  }

  // --- Note notifications (the single effect; see the plan's "Toast and
  // unread lifecycle"). Toast/timer presentation lives in NoteToast.svelte. ---
  let activeToast = $state<{ keys: Set<string>; items: { kind: 'characters' | 'mysteries'; id: string }[] } | null>(null);
  let hasUnreadNotes = $state(false);
  let mobileChromeVisible = $state(false);
  // Plain (non-reactive) mirrors so reading them in the effect below creates
  // no extra dependencies.
  let toastStoryId: string | null = null;
  let unreadStoryId: string | null = null;

  function dismissNotesToast(): void {
    activeToast = null;
    toastStoryId = null;
  }

  function showNotesToast(fresh: Set<string>, story: string): void {
    activeToast = { keys: fresh, items: orderedToastItems(fresh) };
    toastStoryId = story;
  }

  /** Fresh items in safe view order: characters before mysteries, then the
   *  order within each view. Grouped View lands on the first one. */
  function orderedToastItems(fresh: Set<string>): { kind: 'characters' | 'mysteries'; id: string }[] {
    const items: { kind: 'characters' | 'mysteries'; id: string }[] = [];
    if (notesModel) {
      for (const character of notesModel.characters) {
        if (itemHasFreshKeys(fresh, 'characters', character.id)) {
          items.push({ kind: 'characters', id: character.id });
        }
      }
    }
    if (mysteryModel) {
      for (const mystery of mysteryModel.mysteries) {
        if (itemHasFreshKeys(fresh, 'mysteries', mystery.id)) {
          items.push({ kind: 'mysteries', id: mystery.id });
        }
      }
    }
    return items;
  }

  function itemHasFreshKeys(fresh: ReadonlySet<string>, kind: 'characters' | 'mysteries', id: string): boolean {
    const prefix = `${storyId}/${kind === 'characters' ? 'c' : 'm'}/${id}/`;
    for (const key of fresh) {
      if (key.startsWith(prefix)) return true;
    }
    return false;
  }

  /** The item behind a one-key toast, from the stable key format. */
  function toastSingleItem(fresh: Set<string>): { kind: 'characters' | 'mysteries'; id: string } | null {
    if (fresh.size !== 1) return null;
    const parts = [...fresh][0].split('/');
    if (parts.length < 4) return null;
    if (parts[1] === 'c') return { kind: 'characters', id: parts[2] };
    if (parts[1] === 'm') return { kind: 'mysteries', id: parts[2] };
    return null;
  }

  /** Safe label/icon for a single-key toast: met character label or
   *  discovered mystery title — never a hidden canonical name. */
  function toastPresentation(single: { kind: 'characters' | 'mysteries'; id: string } | null): { label: string; icon: MysteryIcon | null } {
    if (!single) return { label: '', icon: null };
    if (single.kind === 'characters' && notesModel) {
      const character = notesModel.characters.find(c => c.id === single.id);
      if (character?.met && character.label) return { label: character.label, icon: null };
    }
    if (single.kind === 'mysteries' && mysteryModel) {
      const mystery = mysteryModel.mysteries.find(m => m.id === single.id);
      if (mystery && mystery.state !== 'undiscovered') return { label: mystery.title, icon: mystery.icon };
    }
    return { label: '', icon: null };
  }

  function viewNotesToast(): void {
    const first = activeToast?.items[0];
    // A rejected View (overlay open, blocking load, story mismatch) must
    // never dismiss the toast: dismissal is part of the accepted open only.
    if (!first || !notesOpenable()) return;
    dismissNotesToast();
    // One-shot target: only an accepted open may set it; the effect below
    // clears it on close so a later ordinary open never replays it.
    notesTarget = { kind: first.kind, id: first.id };
    openNotes();
  }

  function handleNotesOpened(kind: 'characters' | 'mysteries', id: string): void {
    if (!notesModel || !mysteryModel) return;
    const item = `${storyId}/${kind === 'characters' ? 'c' : 'm'}/${id}`;
    markNoteOpened(itemRevealKeys(notesReachedKeys, item));
  }

  function notesIsNew(kind: 'characters' | 'mysteries', id: string): boolean {
    const prefix = `${storyId}/${kind === 'characters' ? 'c' : 'm'}/${id}/`;
    for (const key of notesUnopenedKeys) {
      if (key.startsWith(prefix)) return true;
    }
    return false;
  }

  /** Per-fact New: the key must be reached AND still unopened. */
  function notesIsNewFact(characterId: string, factId: string): boolean {
    return notesUnopenedKeys.has(
      `${storyId}/c/${characterId}/fact/${factId}`
    );
  }

  /** Per-clue New: the key must be reached AND still unopened. */
  function notesIsNewClue(mysteryId: string, clueId: string): boolean {
    return notesUnopenedKeys.has(
      `${storyId}/m/${mysteryId}/clue/${clueId}`
    );
  }

  // The silent-navigation consume marker. Plain lets on purpose: the effect
  // below re-runs on the reactive reads and only compares them to the current
  // sequence. It exists to consume the destination view before diffing, so a
  // silent jump never toasts but the next real reveal does.
  let seenSilentSeq: number | null = null;
  // Keep the destination position and its matching shared snapshot's
  // spoiler boundary together; later progress refreshes must not widen it.
  let pendingSeedPosition: {
    sceneId: string;
    dialogueIndex: number;
  } | null = null;
  // The destination's frozen isReached/byDepth boundary, computed once from
  // the ONE shared snapshot at capture time. Closures over derived sets —
  // no StoryProgress object is retained, so this is not a second snapshot.
  let pendingSeedGate: { key: string; gate: ReachedEvents } | null = null;

  let activeToastSingle = $derived(activeToast ? toastSingleItem(activeToast.keys) : null);
  let activeToastPresentation = $derived(toastPresentation(activeToastSingle));
  let activeToastAnnouncement = $derived(
    activeToast
      ? noteToastHeadline(
          t.notes,
          locale,
          activeToast.keys.size,
          activeToastSingle !== null,
          activeToastPresentation.label
        )
      : ''
  );

  // Re-measure the phone placement while the toolbar's box changes; only
  // mounted while the expanded-toolbar branch of the anchor is live.
  let toolbarResizeVersion = $state(0);
  let toastAnchorStyle = $derived.by(() => {
    // A within-breakpoint resize can rewrap the toolbar without any
    // reactive change; the ResizeObserver effect below bumps this version.
    void toolbarResizeVersion;
    // When the phone text toolbar is expanded, sit below it so controls stay
    // unobstructed; otherwise just below the floating Notes/menu trigger.
    // That trigger is rem-scaled (h-11 = 2.75rem at a 0.75rem top, so its
    // bottom is 3.5rem at every zoom) — anchoring at 3.5rem keeps the stack
    // tight against it at high zoom (a fixed px offset would ride up under
    // the trigger). The VN reserve measures this real position for the
    // dialogue box's max-height.
    if (activeToast && isMobile && readerMode === 'text' && mobileChromeVisible) {
      const toolbar = typeof document === 'undefined' ? null : document.getElementById('mobile-reader-toolbar');
      if (toolbar) {
        // The persistent menu toggle floats above the toolbar's top-left
        // corner at every zoom (rem-scaled, same 3.5rem line the collapsed
        // anchor uses): a capped toolbar can end above it, and the toast
        // must never paint over it. Clamp to the trigger's real bottom —
        // the same line the collapsed anchor produces — but only when the
        // toast's horizontal span actually reaches the trigger (wide
        // landscape viewports keep the right-aligned toast beside it, where
        // clamping would push it into the dialogue for no reason). The
        // decision reads only the toast's left/width: both are independent
        // of this style's own top, so the write cannot feed back into it.
        // The predicate is shared with MobileNovelReader's toolbar-window
        // budget (toastMenuClampLine), so both decide clamping from the
        // same horizontal-overlap condition and the same rounded line.
        const trigger = document.getElementById('mobile-reader-menu-trigger');
        const menuRect = trigger?.getBoundingClientRect();
        const toastRect = toastAnchorElement
          ?.querySelector('[data-testid="note-toast"]')
          ?.getBoundingClientRect();
        const clampToMenu = toastMenuClampLine(toastRect, menuRect);
        return `top: ${Math.max(
          Math.ceil(toolbar.getBoundingClientRect().bottom + 8),
          clampToMenu
        )}px;`;
      }
    }
    return 'top: calc(3.5rem + env(safe-area-inset-top));';
  });

  // A keyed replacement still lets the derived style read the outgoing
  // toast's rect during the activeToast update; re-measure after the new
  // toast has committed.
  $effect(() => {
    if (!activeToast || !isMobile || readerMode !== 'text' || !mobileChromeVisible) return;
    const version = untrack(() => toolbarResizeVersion);
    toolbarResizeVersion = version + 1;
  });

  $effect(() => {
    if (!activeToast || !isMobile || readerMode !== 'text' || !mobileChromeVisible) return;
    if (
      typeof document === 'undefined' ||
      typeof window === 'undefined' ||
      typeof window.ResizeObserver === 'undefined'
    ) return;
    const toolbar = document.getElementById('mobile-reader-toolbar');
    if (!toolbar) return;
    const observer = new window.ResizeObserver(() => {
      toolbarResizeVersion += 1;
    });
    observer.observe(toolbar);
    // A viewport resize re-lays the toolbar out synchronously, but the RO
    // notification is delivered a frame later; on a busy main thread the toast
    // would otherwise sit on the old toolbar edge for that frame. Re-anchor
    // in the resize task itself as well.
    const onResize = () => {
      toolbarResizeVersion += 1;
    };
    window.addEventListener('resize', onResize);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', onResize);
    };
  });

  // Measured clearance the VN dialogue box must leave below the fixed
  // toast/status stack — the same reservation approach the phone text
  // reader uses for its toolbar gap, so a short-viewport VN never has the
  // stack intersecting the dialogue (visual mode only: text modes reserve
  // their own gaps).
  let vnAnchorReserve = $state(0);
  let vnAnchorTop = $state(0);
  let toastAnchorElement: HTMLElement | null = $state(null);
  $effect(() => {
    if (readerMode !== 'visual' || (!activeToast && !visualStatusText)) {
      vnAnchorReserve = 0;
      vnAnchorTop = 0;
      return;
    }
    const anchor = toastAnchorElement;
    if (
      !anchor ||
      typeof window === 'undefined' ||
      typeof window.ResizeObserver === 'undefined'
    )
      return; // keep the last measurement while the stack is suppressed
    const measure = () => {
      const rect = anchor.getBoundingClientRect();
      const height = Math.ceil(rect.height);
      const top = Math.ceil(rect.top);
      const next = height > 0 ? height + 4 : 0;
      if (untrack(() => vnAnchorReserve) !== next) vnAnchorReserve = next;
      if (untrack(() => vnAnchorTop) !== top) vnAnchorTop = top;
    };
    measure();
    const observer = new window.ResizeObserver(measure);
    observer.observe(anchor);
    return () => observer.disconnect();
  });

  /** Reveal keys as of the consumed navigation destination: the selectors
   *  consume the boundary captured when the position was pinned (or the
   *  destination position alone when no boundary was captured), so an
   *  ordinary advance or a shared-snapshot refresh under the same key
   *  cannot silently absorb the destination's own keys — while the shared
   *  snapshot stays the ONE progress snapshot. */
  function destinationRevealKeys(
    id: string,
    at: { sceneId: string; dialogueIndex: number },
    gate: ReachedEvents | null
  ): Set<string> | null {
    const payload = notesPayload;
    if (!payload || payload.storyId !== id) return null;
    const characterView = selectCharacterNotes({
      ...payload.data, gate, live: at, locale, t,
    });
    const mysteryView = selectMysteryNotes({
      ...payload.data, gate, live: at, locale, t,
    });
    return revealKeys(id, characterView, mysteryView);
  }

  /** Whether a toast's target item is still available in the matched view —
   *  the same predicate NotesContent uses (met character / discovered
   *  mystery). A visibility check on the current view, not a classifier. */
  function toastItemAvailable(
    kind: 'characters' | 'mysteries',
    id: string
  ): boolean {
    if (kind === 'characters') {
      const character = notesModel?.characters.find(c => c.id === id);
      return Boolean(character?.met);
    }
    const mystery = mysteryModel?.mysteries.find(m => m.id === id);
    return Boolean(mystery && mystery.state !== 'undiscovered');
  }

  function capturePendingSeedGate(id: string, seq: number): void {
    if (pendingSeedPosition === null || pendingSeedGate !== null) return;
    if (pendingSeedPosition.sceneId === null || activeFlow === null) return;
    const key = `${id}\n${pendingSeedPosition.sceneId}\n${seq}`;
    if (storyMapProgressKey !== key) return;
    // Freeze the destination's spoiler boundary from the already available
    // shared snapshot: later refreshes replace storyMapProgress, but the
    // captured isReached/byDepth closures keep the destination's gate.
    pendingSeedGate = {
      key,
      gate: reachedEvents(activeFlow, storyMapProgress, pendingSeedPosition),
    };
  }

  $effect(() => {
    const id = storyId;
    const seq = readerState.silentPositionSeq;
    void storyMapProgress;
    void storyMapProgressKey;
    void dialogueIndex;
    void locale;
    void noteOpenedVersion();
    // A blocking load (async history jump, story switch) supersedes the old
    // position: the stale toast must not survive it, actionable or not.
    if (isBlocking && activeToast) dismissNotesToast();
    if (seenSilentSeq !== seq) {
      seenSilentSeq = seq;
      pendingSeedPosition = { sceneId: currentSceneId, dialogueIndex };
      pendingSeedGate = null;
    }
    capturePendingSeedGate(id, seq);
    if (
      notesModel === null ||
      mysteryModel === null ||
      storyMapProgressKey !== `${id}\n${currentSceneId}\n${seq}`
    ) {
      // Payload or matching snapshot not ready: seed the captured
      // destination later, even if late. Capture here too, so the first
      // load pins its destination; an ordinary advance or a manual snapshot
      // refresh under the same key must not replace the capture.
      if (pendingSeedPosition === null) {
        pendingSeedPosition = { sceneId: currentSceneId, dialogueIndex };
        pendingSeedGate = null;
      }
      capturePendingSeedGate(id, seq);
      // A toast never survives a story switch: its targets are gone.
      if (toastStoryId !== null && toastStoryId !== id) dismissNotesToast();
      if (unreadStoryId !== id) {
        hasUnreadNotes = false;
        unreadStoryId = id;
      }
      return;
    }
    // A toast never outlives its View target: backing up can relock it while
    // other grouped items remain available in the current view.
    const toastTarget = activeToast?.items[0];
    if (
      toastTarget &&
      !toastItemAvailable(toastTarget.kind, toastTarget.id)
    ) {
      dismissNotesToast();
    }
    const reached = revealKeys(id, notesModel, mysteryModel);
    if (pendingSeedPosition !== null) {
      // First payload load or a silent navigation: seed the DESTINATION
      // view (position captured at the sequence bump) and clear any stale
      // toast; announced/opened keys stay. Seeding the live view instead
      // would swallow an ordinary reveal made while the payload loaded or
      // the snapshot was refreshed under the same key.
      const destination = pendingSeedPosition;
      const destinationKey = `${id}\n${destination.sceneId}\n${seq}`;
      const destinationGate =
        pendingSeedGate?.key === destinationKey ? pendingSeedGate.gate : null;
      pendingSeedPosition = null;
      pendingSeedGate = null;
      const seeded = destinationRevealKeys(
        id,
        destination,
        destinationGate
      );
      if (seeded) getNoteNotifications().seed(seeded);
      dismissNotesToast();
    }
    const fresh = getNoteNotifications().diff(reached);
    if (fresh.size > 0) showNotesToast(fresh, id);
    unreadStoryId = id;
    hasUnreadNotes = getNoteNotifications().unopened(reached).size > 0;
  });

  function keepNotesFocus(node: HTMLElement) {
    // Touching non-focusable sheet content—or clicking a button in browsers
    // that do not focus buttons on click—can leave focus on the document body.
    const focusIfLost = () => {
      if (notesOpen && node.isConnected && document.activeElement === document.body) {
        node.focus();
      }
    };
    void tick().then(focusIfLost);
    node.addEventListener('click', focusIfLost);
    return () => node.removeEventListener('click', focusIfLost);
  }

  function handleNotesEscape(event: KeyboardEvent): void {
    if (!notesOpen || mobileDetailOpen || event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    notesOpen = false;
  }

  $effect.pre(() => {
    if (notesOpen && (!notesAvailable || isBlocking || notesStoryId !== storyId)) notesOpen = false;
  });

  // One-shot target lifecycle: cleared whenever the sheet is closed, so a
  // later ordinary Notes open never replays a consumed toast selection.
  $effect(() => {
    if (!notesOpen) notesTarget = null;
  });

  function closeEnding(): void {
    readerState.endingOpen = false;
  }

  function handleNext(): void {
    if (leafDisabled) return;
    if (
      canGoNext ||
      isEndingPosition(
        activeFlow,
        currentSceneId,
        dialogueIndex,
        dialogue.length,
        Boolean(choice)
      )
    ) {
      onNext();
    }
  }

  async function openMapFromEnding(): Promise<void> {
    closeEnding();
    await tick();
    openStoryMap();
  }

  async function closeStoryMap(): Promise<void> {
    if (!storyMapOpen) return;
    storyMapOpen = false;
    await tick();
  }

  function handleStoryMapJump(sceneId: string, at?: 'start' | 'end'): void {
    if (!hasActivePayload || isBlocking) return;
    onNavigate(sceneId, at);
    if (storyMapOpen) void closeStoryMap();
  }

  $effect.pre(() => {
    if (settingsAvailable) return;
    const focusWasInSettings =
      document.activeElement?.closest('[data-reader-settings]') !== null;
    if (focusWasInSettings) restoreMobileMenuFocus = true;
    if (settingsOpen) settingsOpen = false;
  });

  $effect(() => {
    if (settingsAvailable || !restoreMobileMenuFocus) return;
    restoreMobileMenuFocus = false;
    void tick().then(() => {
      document.getElementById('mobile-reader-menu-trigger')?.focus();
    });
  });

  // Tracks whether ANY leaf reader has ever mounted in this ReaderShell
  // instance. The first leaf to mount sees `isInitialMount=true` (a genuine
  // fresh scene start — animate line 0 per spec). On a responsive-breakpoint
  // swap, the old leaf unmounts and a NEW leaf mounts; that new leaf sees
  // `isInitialMount=false` and snaps the current line instead of re-typing it,
  // even at index 0. Without this signal the leaf cannot distinguish a
  // breakpoint remount at index 0 from a fresh scene start at index 0.
  //
  // The flip waits for the first payload-backed leaf's mount effects to flush,
  // rather than ReaderShell's own mount. Task 7 mounts the shell before its
  // initial async payload exists; flipping on the shell mount would make that
  // eventual first leaf look like a responsive remount and incorrectly snap.
  let everMounted = $state(false);
  let isInitialMount = $derived(!everMounted);

  $effect(() => {
    if (everMounted || !hasActivePayload || !activeFlow) return;
    void tick().then(() => {
      if (readerState.hasActivePayload && readerState.activeFlow) {
        everMounted = true;
      }
    });
  });

  onMount(() => {
    // A page-restore (BFCache) show brings the JS singleton back with its
    // old in-memory sets while another document (standalone Notes) may have
    // grown the persisted record: union the persisted sets in so the dot and
    // New tags reflect the shared per-device state.
    const handlePageShow = (event: PageTransitionEvent): void => {
      if (event.persisted) absorbPersistedNoteNotifications();
    };
    window.addEventListener('pageshow', handlePageShow);
    removePageShowListener = () =>
      window.removeEventListener('pageshow', handlePageShow);
    const handleVisibility = (): void => {
      if (
        document.visibilityState === 'visible' &&
        readerMode === 'visual' &&
        visualRuntime &&
        visualRuntimeStoryId === storyId
      ) {
        void visualRuntime.softRevalidate();
      }
      if (
        document.visibilityState === 'visible' &&
        readerMode === 'visual' &&
        audioRuntime &&
        audioRuntimeStoryId === storyId &&
        !audioInitialLoadPending
      ) {
        softRevalidateAudioRuntime();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    removeVisibilityListener = () =>
      document.removeEventListener('visibilitychange', handleVisibility);

    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return;
    }
    const mql = window.matchMedia(MOBILE_QUERY);
    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const updateMotion = (e: globalThis.MediaQueryListEvent) => {
      prefersReducedMotion = e.matches;
    };
    prefersReducedMotion = motionQuery.matches;
    motionQuery.addEventListener('change', updateMotion);
    const update = (e: globalThis.MediaQueryListEvent) => {
      isMobile = e.matches;
    };
    isMobile = mql.matches;
    mql.addEventListener('change', update);
    return () => {
      mql.removeEventListener('change', update);
      motionQuery.removeEventListener('change', updateMotion);
    };
  });

  onDestroy(() => {
    destroyed = true;
    runtimeGeneration += 1;
    removeVisibilityListener();
    removePageShowListener();
    const audio = audioRuntime;
    audioRuntime = null;
    audioReleaseIdentity = null;
    audioRuntimeStoryId = null;
    audioRuntimeAttempted = false;
    audioInitialLoadPending = false;
    sfxPlayer.dispose();
    voicePlayer.dispose();
    bgmPlayer.dispose();
    try {
      audio?.dispose();
    } catch {
      // Swallow disposal errors on destroy — component is gone regardless.
    }
    const runtime = visualRuntime;
    visualRuntime = null;
    void runtime?.dispose().catch(() => {
      // Swallow disposal errors on destroy — component is gone regardless.
    });
  });
</script>

<svelte:window onkeydown={handleBgmActivationKey} onkeydowncapture={handleNotesEscape} />

{#snippet loadSurface()}
  {#if loadStatus === 'error'}
    <div
      role="alert"
      class="flex flex-col items-center gap-4 rounded-2xl bg-slate-950/90 p-8 text-center text-white shadow-2xl"
    >
      <p>{loadErrorMessage()}</p>
      {#if loadError?.code === 'load-failed'}
        <button
          type="button"
          class="rounded-lg bg-white px-5 py-2 font-semibold text-slate-900 transition-colors hover:bg-slate-100"
          onclick={onRetry}
        >
          {t.reader.retry}
        </button>
      {:else}
        <a
          class="rounded-lg bg-white px-5 py-2 font-semibold text-slate-900 transition-colors hover:bg-slate-100"
          href={`/${locale}/stories`}
        >
          {t.reader.backToStories}
        </a>
      {/if}
    </div>
  {:else}
    <div
      role="status"
      class="rounded-2xl bg-slate-950/90 p-8 text-center text-white shadow-2xl"
    >
      {t.reader.loadingStory}
    </div>
  {/if}
{/snippet}

{#if settingsAvailable}
  {#if notesAvailable}
    <button
      id="reader-notes-trigger"
      type="button"
      class="fixed z-[90] flex h-11 w-11 items-center justify-center rounded-full bg-white/80 text-slate-700 shadow backdrop-blur-sm hover:bg-white disabled:pointer-events-none disabled:opacity-50"
      style="top: calc(0.75rem + env(safe-area-inset-top)); right: calc(4.25rem + env(safe-area-inset-right));"
      aria-label={hasUnreadNotes ? `${t.notes.title}, ${t.notes.unread}` : t.notes.title}
      title={t.notes.title}
      disabled={leafDisabled || leafOverlayOpen}
      onclick={openNotes}
    ><Users size={20} aria-hidden="true" />
      {#if hasUnreadNotes}
        <!-- Persistent unread dot (desktop text + VN): reached minus opened. -->
        <span aria-hidden="true" data-testid="reader-notes-dot" class="absolute right-1 top-1 h-2.5 w-2.5 rounded-full bg-rose-500"></span>
      {/if}
    </button>
  {/if}
  <ReaderSettingsMenu
    bind:open={settingsOpen}
    {locale}
    mode={readerMode}
    {visualModeAvailable}
    onModeChange={changeReaderMode}
    {sfxEnabled}
    onSfxEnabledChange={setSfxEnabled}
    {bgmEnabled}
    onBgmEnabledChange={setBgmEnabled}
    {voiceEnabled}
    onVoiceEnabledChange={setVoiceEnabled}
    {secondLanguage}
    secondLanguageOptions={secondLanguageChoices}
    onSecondLanguageChange={setSecondLanguage}
    {typingSpeed}
    onTypingSpeedChange={setTypingSpeed}
    {furigana}
    {furiganaAvailable}
    onFuriganaChange={setFurigana}
    onBookmark={() => onBookmark(dialogueIndex + 1)}
    {showBookmarkButton}
    {backUrl}
    bookmarkDisabled={isBlocking}
    triggerUnavailable={endingOpen || storyMapOpen || notesOpen || crossroadsOpen || (leafOverlayOpen && !isBlocking)}
    {storyMapAvailable}
    storyMapDisabled={isBlocking}
    onOpenStoryMap={openStoryMap}
  />
{/if}

<!-- Persistent announcement region: the visual toast is replaceable, but
     the live region itself stays mounted so each discovery is a text change
     instead of initial content in a newly-created region. The keyed span
     re-inserts even an identical replacement message. -->
<div
  role="status"
  aria-live="polite"
  class="sr-only"
  data-testid="note-toast-live"
>
  {#if activeToast}
    {#key activeToast}<span>{activeToastAnnouncement}</span>{/key}
  {/if}
</div>

{#if visualStatusText || activeToast}
  <!-- VN leaf overlays (History backlog, act panel) open over this fixed
       anchor: while one is open the stack must not render above it,
       obstruct it, or stay operable (pointer/keyboard). The anchor stays
       mounted but visibility-hidden — visibility removes it from hit
       testing, focus and the accessibility tree while the toast's own 4 s
       deadline keeps running (unmounting would cancel the timer and
       resurrect the expired toast on close). A replacement still remounts
       the NoteToast via {#key} and resets its timer. -->
  <div
    id="reader-toast-anchor"
    class:beside-scene={readerMode === 'visual' && hasCastInclusiveBackgrounds(storyId)}
    bind:this={toastAnchorElement}
    class="pointer-events-none fixed z-[85] flex flex-col items-end gap-2"
    style="{toastAnchorStyle} right: calc(0.75rem + env(safe-area-inset-right));{leafOverlayOpen ? ' visibility: hidden;' : ''}"
  >
    {#if activeToast}
      {#key activeToast}
        <div class="note-toast-shell w-[min(22.5rem,calc(100vw-2.75rem))]">
          <NoteToast
            {locale}
            count={activeToast.keys.size}
            single={activeToastSingle}
            singleLabel={activeToastPresentation.label}
            singleIcon={activeToastPresentation.icon}
            reducedMotion={prefersReducedMotion}
            onView={viewNotesToast}
            onClose={dismissNotesToast}
          />
        </div>
      {/key}
    {/if}
    {#if visualStatusText}
      <p
        data-testid="visual-status"
        class="pointer-events-auto m-0 max-w-[min(32rem,calc(100vw-2rem))] rounded-full bg-amber-900/90 px-4 py-2 text-center text-amber-100 shadow-lg backdrop-blur-sm"
        role="status"
        aria-live="polite"
      >
        {visualStatusText}
      </p>
    {/if}
  </div>
{/if}

{#if hasActivePayload && activeFlow}
  <div class="relative min-h-screen">
    <div
      bind:this={readerReadyElement}
      data-testid="reader-ready"
      onpointerdown={activateBgm}
      data-asset-environment={visualIdentity?.assetEnvironment}
      data-asset-preview-id={visualIdentity?.previewId ?? undefined}
      data-asset-release-id={visualIdentity?.releaseId}
      data-asset-manifest-sha256={visualIdentity?.manifestSha256}
      data-audio-environment={audioReleaseIdentity?.assetEnvironment}
      data-audio-preview-id={audioReleaseIdentity?.previewId ?? undefined}
      data-audio-release-id={audioReleaseIdentity?.releaseId}
      data-audio-manifest-sha256={audioReleaseIdentity?.manifestSha256}
      aria-hidden={leafDisabled ? 'true' : undefined}
      inert={leafDisabled}
    >
      {#if readerMode === 'visual'}
        <VisualNovelReader
          anchorReserve={vnAnchorReserve}
          anchorTop={vnAnchorTop}
          {historyLines}
          {historyVoice}
          {typingDelay}
          {secondDialogue}
          {textLang}
          {secondLang}
          {furigana}
          controller={visualRuntimeStoryId === storyId
            ? visualRuntime?.controller ?? null
            : null}
          flow={activeFlow}
          {dialogueIndex}
          {onIndexChange}
          {dialogue}
          {choice}
          {storyId}
          {currentSceneId}
          {canGoNext}
          {locale}
          onOpenChoice={openCrossroads}
          onNext={handleNext}
          {onNavigate}
          onVisualStatusChange={handleVisualStatusChange}
          onOverlayChange={handleVisualOverlayChange}
          {isInitialMount}
          interactionDisabled={leafDisabled}
          visibleSceneIds={storyMapVisibleIds}
          {backUrl}
        />
      {:else if isMobile}
        <MobileNovelReader
          {historyLines}
          {typingDelay}
          {typingSpeed}
          onTypingSpeedChange={setTypingSpeed}
          {secondDialogue}
          {textLang}
          {secondLang}
          {furigana}
          flow={activeFlow}
          {dialogueIndex}
          {onIndexChange}
          {dialogue}
          {choice}
          {storyId}
          {currentSceneId}
          {canGoNext}
          {locale}
          onOpenChoice={openCrossroads}
          {onBookmark}
          onNext={handleNext}
          {onNavigate}
          {backUrl}
          {showBookmarkButton}
          onModeChange={changeReaderMode}
          {visualModeAvailable}
          {secondLanguage}
          {secondLanguageChoices}
          onSecondLanguageChange={setSecondLanguage}
          {furiganaAvailable}
          onFuriganaChange={setFurigana}
          {isInitialMount}
          interactionDisabled={leafDisabled}
          visibleSceneIds={storyMapVisibleIds}
          {storyMapAvailable}
          onOpenStoryMap={openStoryMap}
          {notesAvailable}
          onOpenNotes={openNotes}
          {hasUnreadNotes}
          hasActiveToast={activeToast !== null}
          onChromeVisibleChange={(visible) => (mobileChromeVisible = visible)}
          onOverlayChange={handleVisualOverlayChange}
        />
      {:else}
        <NovelReader
          {typingDelay}
          {secondDialogue}
          {textLang}
          {secondLang}
          {furigana}
          flow={activeFlow}
          {dialogueIndex}
          {onIndexChange}
          {dialogue}
          {choice}
          {storyId}
          {currentSceneId}
          {canGoNext}
          {locale}
          onOpenChoice={openCrossroads}
          onNext={handleNext}
          {onNavigate}
          {isInitialMount}
          interactionDisabled={leafDisabled}
          visibleSceneIds={storyMapVisibleIds}
          {backUrl}
        />
      {/if}
    </div>

    {#if isBlocking}
      <div class="absolute inset-0 z-[60] flex items-center justify-center bg-slate-950/45 p-6">
        {@render loadSurface()}
      </div>
    {/if}
  </div>
{:else}
  <div class="flex min-h-screen items-center justify-center bg-slate-950 p-6">
    {@render loadSurface()}
  </div>
{/if}

{#if notesOpen}
  <button
    type="button"
    data-testid="notes-scrim"
    class="fixed inset-0 z-[95] bg-slate-950/45 backdrop-blur-[2px]"
    aria-hidden="true"
    tabindex="-1"
    onclick={() => notesOpen = false}
  ></button>
  <div class="pointer-events-none fixed inset-0 z-[96] flex items-center justify-center">
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="reader-notes-title"
      tabindex="-1"
      use:focusTrap={{ enabled: true, restoreFocus: overlayFocusTarget }}
      {@attach keepNotesFocus}
      class="pointer-events-auto flex h-full w-full flex-col overflow-hidden bg-gradient-to-b from-sky-200 to-blue-400 p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] focus:outline-none lg:h-[85vh] lg:w-[95vw] lg:rounded-3xl lg:shadow-2xl"
    >
      <div class="flex shrink-0 items-center justify-between gap-4">
        <h2 id="reader-notes-title" class="text-xl font-bold text-slate-800">{t.notes.title}</h2>
        <button type="button" class="flex h-11 w-11 items-center justify-center rounded-full bg-white/85 text-slate-700" aria-label={t.notes.close} onclick={() => notesOpen = false}>
          <X size={20} aria-hidden="true" />
        </button>
      </div>
      <div class="min-h-0 flex-1 overflow-auto">
        {#if notesModel && mysteryModel}
          <NotesContent {locale} characterModel={notesModel} {mysteryModel} target={notesTarget} portraitUrl={notesPortraitUrl} onMobileDetailChange={(open) => mobileDetailOpen = open} onOpened={handleNotesOpened} isNew={notesIsNew} isNewFact={notesIsNewFact} isNewClue={notesIsNewClue} />
        {:else if notesFailedStoryId === storyId}
          <p role="alert">{t.notes.error}</p>
        {:else}
          <p role="status">{t.notes.loading}</p>
        {/if}
      </div>
    </div>
  </div>
{/if}

{#if endingOpen}
  <div class="fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto bg-slate-950/90 p-6 backdrop-blur-md">
    <button
      type="button"
      data-testid="reader-ending-backdrop"
      class="fixed inset-0 -z-10 h-full w-full cursor-default bg-transparent"
      aria-label={t.reader.closeEnding}
      tabindex="-1"
      onclick={closeEnding}
    ></button>
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="reader-ending-title"
      tabindex="-1"
      use:focusTrap={{
        enabled: true,
        restoreFocus: overlayFocusTarget,
        initialFocus: () => endingTitleElement,
      }}
      onkeydown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          closeEnding();
        }
      }}
      class="relative my-auto w-full max-w-lg rounded-3xl border border-white/20 bg-white/10 p-8 text-center text-white shadow-2xl backdrop-blur-xl"
    >
      <button
        type="button"
        class="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full text-white/70 hover:bg-white/10 hover:text-white"
        aria-label={t.reader.closeEnding}
        onclick={closeEnding}
      >
        <X size={20} aria-hidden="true" />
      </button>
      <p class="mb-3 text-sm text-white/70">{storyTitle}</p>
      {#if endingScreen}
        <EndingAvatar
          avatarUrl={endingScreen.ending.avatarUrl}
          storyId={storyId}
          accent={endingScreen.accent}
          class="mx-auto mt-2 h-[5.5rem] w-[5.5rem] rounded-3xl sm:h-28 sm:w-28"
          iconClass="h-9 w-9 sm:h-12 sm:w-12"
        />
        <p
          class="mb-1 mt-4 text-xs font-medium uppercase tracking-[0.16em] {STORY_ACCENTS[
            endingScreen.accent
          ].text}"
        >{endingScreen.ending.kind}</p>
      {/if}
      <h1
        id="reader-ending-title"
        bind:this={endingTitleElement}
        tabindex="-1"
        class="font-serif text-3xl font-semibold outline-none focus:outline-none"
      >{endingScreen ? endingScreen.ending.name : endingTitle}</h1>
      {#if endingScreen && endingScreen.ending.summary}
        <p class="mt-2 text-sm text-white/80">{endingScreen.ending.summary}</p>
      {/if}
      {#if endingScreen && endingScreen.found !== null}
        <div class="mt-4 flex items-center justify-center gap-2">
          {#if endingIsNew}
            <span
              data-testid="reader-ending-new"
              class="rounded-full bg-amber-300 px-2 py-0.5 text-[0.65rem] font-bold uppercase tracking-[0.16em] text-slate-950"
            >{t.notes.new}</span>
          {/if}
          <span data-testid="reader-ending-count" class="text-sm text-white/80"
            >{fill(t.reader.endingFoundCount, {
              found: endingScreen.found,
              total: endingScreen.total,
            })}</span
          >
        </div>
      {/if}
      <p class="mt-4 text-white/80">{t.reader.endOfStory}</p>
      <div class="mt-8 flex flex-col gap-3">
        {#if endingScreen}
          <a
            href={`/${locale}/endings?story=${encodeURIComponent(storyId)}`}
            class="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-white px-4 py-3 text-sm font-semibold text-blue-900 transition-colors hover:bg-sky-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/75"
          >
            <Star class="h-4 w-4" aria-hidden="true" />
            <span>{t.reader.viewAllEndings}</span>
          </a>
        {/if}
        {#if storyMapAvailable}
          <Button
            variant="menu"
            className="h-auto px-5 py-3 text-base normal-case tracking-normal hover:translate-y-0 hover:scale-100"
            onclick={() => void openMapFromEnding()}
          >{t.reader.storyMap.title}</Button>
        {/if}
        <Button
          variant="menu"
          className="h-auto px-5 py-3 text-base normal-case tracking-normal hover:translate-y-0 hover:scale-100"
          onclick={() => {
            closeEnding();
            onNavigate(currentSceneId, 'start');
          }}
        >{t.reader.storyMap.jumpToEnding}</Button>
        <Button
          variant="menu"
          href={`/${locale}/stories`}
          className="h-auto px-5 py-3 text-base normal-case tracking-normal hover:translate-y-0 hover:scale-100"
        >{t.reader.backToStories}</Button>
      </div>
    </div>
  </div>
{/if}

{#if choice}
  <!-- Choice options -->
  <CrossroadsDialog
    open={crossroadsOpen}
    {choice}
    {secondChoice}
    actName={extractActName(currentSceneId ?? '')}
    {textLang}
    {secondLang}
    {furigana}
    {t}
    restoreFocusTarget={overlayFocusTarget}
    onSelect={handleCrossroadsSelect}
    onClose={closeCrossroads}
  />
{/if}

{#if hasActivePayload && activeFlow && activeChoices}
  <StoryMapSheet
    open={storyMapOpen}
    flow={activeFlow}
    choices={activeChoices}
    {storyTitle}
    currentSceneId={currentSceneId ?? ''}
    {dialogueIndex}
    lineCount={dialogue.length}
    progress={storyMapProgress}
    {t}
    onJump={handleStoryMapJump}
    onClose={() => void closeStoryMap()}
    restoreFocusTarget={overlayFocusTarget}
    visibleSceneIds={storyMapVisibleIds}
  />
{/if}

<style>
  @media (orientation: landscape) {
    :global(#reader-container) {
      --vn-notice-max-width: min(55vw, clamp(min(15rem, 260px), 21vw, 22.5rem));
    }

    .beside-scene .note-toast-shell,
    .beside-scene [data-testid='visual-status'] {
      max-width: var(--vn-notice-max-width);
    }
  }

  /* Short viewports: keep the fixed toast/status stack small enough that the
     VN dialogue box keeps its readable floor below it (see the shell's
     measured --vn-anchor-reserve reservation). */
  @media (max-height: 520px) and (max-width: 1023px) {
    #reader-toast-anchor {
      row-gap: 0.25rem;
    }
    #reader-toast-anchor [data-testid='visual-status'] {
      padding-top: 0.25rem;
      padding-bottom: 0.25rem;
      font-size: 0.875rem;
      line-height: 1rem;
    }
  }

  @media (max-width: 800px), (max-height: 520px) {
    #reader-toast-anchor.beside-scene [data-testid='visual-status'] {
      font-size: min(0.875rem, 16px);
      line-height: 1.25;
      padding: 4px 12px;
    }
  }
</style>
