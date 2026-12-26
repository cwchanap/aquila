<script lang="ts">
  import RubyText from '@/components/RubyText.svelte';
  import type {
    ChoiceDefinition,
    DialogueEntry,
    Locale,
    StoryFlowConfig,
  } from '@aquila/stories';
  import { hasCastInclusiveBackgrounds } from '@aquila/stories/async';
  import { getTranslations } from '@aquila/stories/translations';
  import ActPanel from '@/components/ActPanel.svelte';
  import VisualBacklog from '@/components/VisualBacklog.svelte';
  import Button from '@/components/ui/Button.svelte';
  import type { VoicePlayer } from '@/lib/audio/voice-player';
  import { resolveCharacterName } from '@/lib/character-name';
  import { sceneHistoryLines, type HistoryLine } from '@/lib/reader-history';
  import {
    getReaderAdvanceDecision,
    getReaderAdvanceLabel,
    isReaderInteractiveTarget,
  } from '@/lib/reader-interaction';
  import { hideStageDirections } from '@/lib/reader-stage-directions';
  import { typeText } from '@/lib/typewriter';
  import type {
    VisualSnapshot,
    VisualStateController,
  } from '@/lib/visual-assets';
  import { Eye, EyeOff } from 'lucide-svelte';
  import { onDestroy, onMount, tick, untrack } from 'svelte';

  type Props = {
    controller: VisualStateController | null;
    flow: StoryFlowConfig;
    dialogue: DialogueEntry[];
    dialogueIndex: number;
    storyId: string;
    currentSceneId: string;
    canGoNext: boolean;
    choice: ChoiceDefinition | null;
    locale: Locale;
    onOpenChoice?: () => void;
    onNext: () => void;
    onNavigate: (sceneId: string) => void;
    onIndexChange: (index: number) => void;
    onVisualStatusChange?: (status: VisualSnapshot['status']) => void;
    onOverlayChange?: (open: boolean) => void;
    isInitialMount: boolean;
    interactionDisabled: boolean;
    /** Second-language lines aligned 1:1 with `dialogue`, or null when off. */
    secondDialogue?: DialogueEntry[] | null;
    textLang?: string;
    secondLang?: string;
    /** Show furigana over Japanese text that has it. */
    furigana?: boolean;
    typingDelay?: number;
    visibleSceneIds?: ReadonlySet<string>;
    backUrl?: string;
    historyLines?: HistoryLine[];
    /** Set while voice is on and loaded, so history can replay a line. */
    historyVoice?: Pick<VoicePlayer, 'has' | 'play'> | null;
    /** Measured px the dialogue box must leave below the fixed toast/status
     *  stack (0 = no stack). Shrinks the box; the body scrolls. */
    anchorReserve?: number;
    /** Measured px of the stack's viewport top (0 = unknown). The box's
     *  max-height needs the stack's real position, not a zoom-scaled guess. */
    anchorTop?: number;
  };

  const emptyLayer = {
    state: 'omitted' as const,
    identity: null,
    objectUrl: null,
    width: null,
    height: null,
  };

  const emptySnapshot: VisualSnapshot = {
    release: 'idle',
    activeBackground: emptyLayer,
    stagingBackground: emptyLayer,
    portraits: { left: emptyLayer, right: emptyLayer },
    activePortraitSlot: null,
    releaseIdentity: null,
    status: null,
  };

  let {
    controller,
    flow,
    dialogue,
    dialogueIndex,
    storyId,
    currentSceneId,
    canGoNext,
    choice,
    locale,
    onOpenChoice = () => {},
    onNext,
    onNavigate,
    onIndexChange,
    onVisualStatusChange = () => {},
    onOverlayChange = () => {},
    isInitialMount,
    interactionDisabled,
    secondDialogue = null,
    textLang = undefined,
    secondLang = undefined,
    furigana = true,
    typingDelay = 30,
    visibleSceneIds,
    backUrl,
    historyLines,
    historyVoice = null,
    anchorReserve = 0,
    anchorTop = 0,
  }: Props = $props();

  let snapshot = $state<VisualSnapshot>(emptySnapshot);
  let framed = $derived(hasCastInclusiveBackgrounds(storyId));
  let stagingImage = $state<globalThis.HTMLImageElement>();
  let reducedMotion = $state(false);
  let isTyping = $state(false);
  let skipTyping = $state(false);
  let typingText = $state('');
  let sceneVersion = $state(0);
  let backlogOpen = $state(false);
  let actPanelOpen = $state(false);
  let historyButton: HTMLElement | null = $state(null);
  let dialogueBody: globalThis.HTMLDivElement | null = $state(null);
  // Hides the dialogue box and acts rail so the full CG shows. Not persisted.
  let dialogueHidden = $state(false);
  let contentElement: globalThis.HTMLDivElement | null = $state(null);
  let hideButton: HTMLElement | null = $state(null);
  let showButton: HTMLElement | null = $state(null);
  let dialogueBoxElement: globalThis.HTMLElement | null = $state(null);
  let dialogueFooterElement: globalThis.HTMLElement | null = $state(null);
  // Measured compact controls: when the height-capped box is too short to
  // clear the floating control row above the footer (short-viewport zoom
  // envelopes like 568x320/125%), the row's hit region would reach into the
  // footer's Continue button and, with the row's higher stacking order,
  // steal its taps. The compact styling hugs the row into the top-right
  // corner and drops the row buttons to the 44px floor so both hit regions
  // stay separate and ≥44px. Measured quantities are unchanged by the
  // compact styling (the row is out of flow), so the decision cannot
  // oscillate through the ResizeObserver.
  let controlsCompact = $state(false);
  let panelHeight = $state(0);
  let panelOverflow = $state(0);

  $effect(() => {
    const box = dialogueBoxElement;
    const footer = dialogueFooterElement;
    if (
      !box ||
      !footer ||
      typeof window === 'undefined' ||
      typeof window.ResizeObserver === 'undefined'
    )
      return;
    const measure = () => {
      // A hidden (dialogueHidden) box measures to zero; keep the last
      // decision until it is shown again and the observer re-fires.
      if (box.getClientRects().length === 0) return;
      if (framed && dialogueBody) {
        panelHeight = box.offsetHeight;
        panelOverflow = dialogueBody.scrollHeight - dialogueBody.clientHeight;
      }
      // Non-compact reach of the row below the box's padding edge:
      // top-3 (0.75rem) + the row's 2.75rem button height = 3.5rem.
      const rowReachLine =
        parseFloat(window.getComputedStyle(box).borderTopWidth) +
        3.5 *
          parseFloat(
            window.getComputedStyle(document.documentElement).fontSize
          );
      const compact =
        footer.getBoundingClientRect().top - box.getBoundingClientRect().top <
        rowReachLine;
      if (untrack(() => controlsCompact) !== compact) controlsCompact = compact;
    };
    measure();
    const observer = new window.ResizeObserver(measure);
    observer.observe(box);
    observer.observe(footer);
    // A new passage can change the overflow without resizing the capped panel.
    const passage = box.querySelector('.dialogue-passage');
    if (framed && passage) observer.observe(passage);
    return () => observer.disconnect();
  });

  // Dark glassmorphism control styling for the dialogue-box buttons, inlined
  // so it applies through Button.svelte (scoped CSS cannot reach a child
  // component internal element). The menu-variant gradient/transform/type
  // treatments are overridden by the later utilities (tailwind-merge resolves
  // conflicts in favour of the className passed to Button).
  const controlBase =
    'min-h-11 px-4 py-[0.65rem] text-inherit text-base tracking-normal normal-case font-bold font-sans bg-slate-900/[0.78] border border-white/30 shadow-[0_0.5rem_1.5rem_rgb(0,0,0,0.25)] backdrop-blur-[0.75rem] cursor-pointer hover:scale-100 hover:translate-y-0 focus:ring-sky-300';

  let t = $derived(getTranslations(locale));
  let currentDialogue = $derived(dialogue[dialogueIndex]);
  // The reader shows the lines without their bracketed stage directions.
  let currentLine = $derived(
    currentDialogue ? hideStageDirections(currentDialogue) : null
  );
  let secondLine = $derived(
    secondDialogue?.[dialogueIndex]
      ? hideStageDirections(secondDialogue[dialogueIndex])
      : null
  );
  let currentName = $derived(resolveCharacterName(currentDialogue, t));
  let backlogLines = $derived(historyLines ?? sceneHistoryLines(dialogue, dialogueIndex, t, secondDialogue));
  let advanceLabel = $derived(
    getReaderAdvanceLabel(
      {
        index: dialogueIndex,
        length: dialogue.length,
        canGoNext,
        hasChoice: !!choice,
      },
      t.reader
    )
  );
  let progressText = $derived(
    t.reader.pageDisplay
      .replace('{current}', String(dialogueIndex + 1))
      .replace('{total}', String(dialogue.length))
  );
  let lastDialogueRef: DialogueEntry[] | undefined;
  let lastIndex = dialogueIndex;
  let selfAdvanceTarget: number | null = null;
  // Set by a manual scroll (wheel/touch/scroll keys) on the dialogue body;
  // the typing follower pauses until the reading position changes.
  let typingFollowSuspended = false;
  let readabilityPositionKey: string | null = null;

  /** Whole-line readability scroll for the dialogue body (visual mode only;
   *  text modes reserve their own gaps). Roomy scrollports never overflow
   *  (scrollTop 0 is a no-op). A cramped scrollport shows the whole current
   *  line; while typing, it follows the cursor instead — the hidden full
   *  passage reserve fixes scrollHeight while the visible text grows from
   *  the top, so the old bottom scroll pushed the growing line out of the
   *  short scrollport. */
  function scrollForReadability(): void {
    const body = dialogueBody;
    if (!body) return;
    // Top-first reading: the speaker label leads.
    const passage = body.querySelector('.dialogue-text');
    const speaker = body.querySelector('.speaker');
    const passageStyle = passage ? window.getComputedStyle(passage) : null;
    const lineHeight = passageStyle
        ? Number.parseFloat(passageStyle.lineHeight)
        : 0;
    const speakerHeight = speaker
        ? speaker.getBoundingClientRect().height +
          Number.parseFloat(window.getComputedStyle(speaker).marginBottom || '0')
        : 0;
    if (!Number.isFinite(lineHeight)) {
        body.scrollTop = 0;
        return;
    }
    // A manual scroll during typing positions the reader; don't fight it
    // until the next line starts typing — including in a roomy but
    // overflowing body, where the per-glyph reset below would otherwise
    // undo the user's wheel/touch/keyboard scroll on every glyph tick.
    if (typingFollowSuspended) return;
    const followCursor = framed && isTyping && body.scrollHeight > body.clientHeight;
    if (!followCursor && body.clientHeight >= speakerHeight + lineHeight) {
        body.scrollTop = 0;
        return;
    }
    const cursor = isTyping
        ? body.querySelector('[data-testid="visual-typewriter-cursor"]')
        : null;
    if (cursor) {
        const bodyRect = body.getBoundingClientRect();
        const cursorBottom =
            cursor.getBoundingClientRect().bottom -
            bodyRect.top +
            body.scrollTop;
        body.scrollTop = Math.max(
            0,
            Math.min(
                cursorBottom - body.clientHeight,
                body.scrollHeight - body.clientHeight
            )
        );
        return;
    }
    const primaryPassage = body.querySelector('.passage-visible .dialogue-text');
    if (!primaryPassage) {
        body.scrollTop = 0;
        return;
    }
    const bodyRect = body.getBoundingClientRect();
    const primaryTop =
        primaryPassage.getBoundingClientRect().top -
        bodyRect.top +
        body.scrollTop;
    body.scrollTop = Math.max(
        0,
        Math.min(primaryTop, body.scrollHeight - body.clientHeight)
    );
  }

  $effect(() => {
    void storyId;
    void currentSceneId;
    void dialogueIndex;
    // The toast/status stack can shrink the box AFTER the line changed
    // (the reserve is measured once the stack mounts), so the geometry
    // props re-run this decision too.
    void panelHeight;
    void anchorReserve;
    void anchorTop;
    const positionKey = `${storyId}\n${currentSceneId}\n${dialogueIndex}`;
    if (readabilityPositionKey !== positionKey) {
        readabilityPositionKey = positionKey;
        typingFollowSuspended = false;
    }
    scrollForReadability();
  });

  $effect(() => {
    // Follow each glyph, including the final render without the cursor.
    void typingText;
    void isTyping;
    scrollForReadability();
  });

  // A manual scroll during typing pauses the follower (see
  // typingFollowSuspended); wheel/touch cover gesture input, pointer-down in
  // the scrollbar lane covers mouse drags, and the scroll-key set mirrors
  // the native-scroll branch of handleKeydown.
  $effect(() => {
    const body = dialogueBody;
    if (!body) return;
    const suspend = () => {
        typingFollowSuspended = true;
    };
    const scrollKeys = [
        ' ',
        'PageDown',
        'PageUp',
        'ArrowDown',
        'ArrowUp',
        'Home',
        'End',
    ];
    const suspendIfScrollKey = (event: KeyboardEvent) => {
        if (event.target === body && scrollKeys.includes(event.key)) suspend();
    };
    const suspendIfScrollbarPointerDown = (event: globalThis.PointerEvent) => {
        if (
            event.button !== 0 ||
            event.pointerType !== 'mouse' ||
            event.target !== body
        ) return;
        const rect = body.getBoundingClientRect();
        const style = window.getComputedStyle(body);
        const borderLeft = Number.parseFloat(style.borderLeftWidth) || 0;
        const borderRight = Number.parseFloat(style.borderRightWidth) || 0;
        const measuredScrollbarWidth =
            body.offsetWidth - body.clientWidth - borderLeft - borderRight;
        if (
            measuredScrollbarWidth <= 0 &&
            body.scrollHeight <= body.clientHeight
        ) return;
        // shortcut: overlay scrollbars report no layout width, so use their
        // narrow 12px lane; upgrade if a platform exposes overlay geometry.
        const scrollbarWidth =
            measuredScrollbarWidth > 0 ? measuredScrollbarWidth : 12;
        const scrollbarStart = rect.right - borderRight - scrollbarWidth;
        const scrollbarEnd = rect.right - borderRight;
        if (event.clientX >= scrollbarStart && event.clientX < scrollbarEnd) {
            suspend();
        }
    };
    // In framed scenes, suspend before the browser applies the wheel
    // delta so a simultaneous cursor tick cannot undo the user's scroll.
    body.addEventListener('wheel', suspend, { passive: !framed });
    body.addEventListener('touchmove', suspend, { passive: true });
    body.addEventListener('keydown', suspendIfScrollKey);
    body.addEventListener('pointerdown', suspendIfScrollbarPointerDown);
    return () => {
        body.removeEventListener('wheel', suspend);
        body.removeEventListener('touchmove', suspend);
        body.removeEventListener('keydown', suspendIfScrollKey);
        body.removeEventListener('pointerdown', suspendIfScrollbarPointerDown);
    };
  });

  $effect(() => {
    if (!controller) {
      snapshot = emptySnapshot;
      return;
    }
    return controller.subscribe((nextSnapshot) => {
      snapshot = nextSnapshot;
    });
  });

  $effect(() => {
    onVisualStatusChange(snapshot.status);
  });

  $effect(() => {
    onOverlayChange(backlogOpen || actPanelOpen);
  });

  onMount(() => {
    const mediaQuery = globalThis.matchMedia?.(
      '(prefers-reduced-motion: reduce)'
    );
    const handleMotionPreference = (
      event: globalThis.MediaQueryListEvent
    ): void => {
      reducedMotion = event.matches;
    };
    reducedMotion = mediaQuery?.matches ?? false;
    mediaQuery?.addEventListener('change', handleMotionPreference);

    return () => {
      mediaQuery?.removeEventListener('change', handleMotionPreference);
    };
  });

  onDestroy(() => {
    sceneVersion += 1;
    onVisualStatusChange(null);
    onOverlayChange(false);
  });

  $effect(() => {
    controller?.update({
      storyId,
      sceneId: currentSceneId,
      dialogue,
      dialogueIndex,
      flow,
    });
  });

  $effect(() => {
    if (snapshot.stagingBackground.state !== 'ready') return;
    // Rapid advances can replace an already opaque staging image without
    // starting a new fade. In that case no transitionend event will fire.
    if (reducedMotion || stagingImage?.getAnimations?.().length === 0) {
      controller?.commitBackgroundTransition();
    }
  });

  async function startTyping(index: number): Promise<void> {
    const entry = dialogue[index];
    if (!entry) {
      typingText = '';
      isTyping = false;
      return;
    }

    const text = hideStageDirections(entry).dialogue;
    typingText = '';
    isTyping = true;
    skipTyping = false;
    typingFollowSuspended = false;
    const version = sceneVersion;
    // The current delay must not become a dependency of the scene effect.
    const result = await untrack(() => typeText({
      text,
      delay: () => typingDelay,
      onTick: (partial) => {
        typingText = partial;
      },
      isSkipped: () => skipTyping,
      isCancelled: () => version !== sceneVersion,
    }));
    if (result === 'cancelled') return;
    // Keep the ending in view when the cursor goes away. A new passage
    // resets the follower, and instant text and Reveal still open at the top.
    if (framed && typingDelay > 0 && !skipTyping && dialogueBody?.scrollTop) {
        typingFollowSuspended = true;
    }
    typingText = text;
    isTyping = false;
  }

  $effect(() => {
    if (dialogue !== lastDialogueRef) {
      const firstMount = lastDialogueRef === undefined;
      const breakpointRemount = firstMount && !isInitialMount;
      const restoredNonzeroIndex = firstMount && dialogueIndex > 0;
      lastDialogueRef = dialogue;
      lastIndex = dialogueIndex;
      selfAdvanceTarget = null;
      sceneVersion += 1;
      isTyping = false;
      skipTyping = false;
      typingText = '';
      backlogOpen = false;
      actPanelOpen = false;
      dialogueHidden = false;

      if (
        dialogue.length > 0 &&
        !breakpointRemount &&
        !restoredNonzeroIndex
      ) {
        void startTyping(dialogueIndex);
      }
    }
  });

  $effect(() => {
    if (dialogue === lastDialogueRef && dialogueIndex !== lastIndex) {
      const selfAdvanced = selfAdvanceTarget === dialogueIndex;
      selfAdvanceTarget = null;
      sceneVersion += 1;
      if (selfAdvanced) {
        void startTyping(dialogueIndex);
      } else {
        isTyping = false;
        typingText = '';
      }
    }
    lastIndex = dialogueIndex;
  });

  async function setDialogueHidden(hidden: boolean): Promise<void> {
    // Whatever had focus may disappear with the panel, so hand focus to the
    // control that takes its place.
    const active = document.activeElement;
    const hadFocus = hidden
      ? !!contentElement?.contains(active)
      : active === showButton;
    // Hiding takes the Acts panel with it. Closing it too keeps it from
    // owning the overlay (which blocks restoring) while it is out of sight.
    if (hidden) actPanelOpen = false;
    dialogueHidden = hidden;
    if (!hadFocus) return;
    await tick();
    (hidden ? showButton : hideButton)?.focus();
  }

  function advance(): void {
    if (interactionDisabled || backlogOpen || actPanelOpen) return;
    // A tap or Enter on the bare CG brings the box back instead of advancing.
    if (dialogueHidden) {
      void setDialogueHidden(false);
      return;
    }
    const decision = getReaderAdvanceDecision({
      isTyping,
      index: dialogueIndex,
      length: dialogue.length,
      canGoNext,
      hasChoice: !!choice,
    });
    if (decision === 'skip') {
      skipTyping = true;
      return;
    }
    if (decision === 'advance-line') {
      selfAdvanceTarget = dialogueIndex + 1;
      onIndexChange(dialogueIndex + 1);
      return;
    }
    if (decision === 'open-choice') {
      onOpenChoice();
      return;
    }
    if (decision === 'advance-scene' || decision === 'complete') onNext();
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || interactionDisabled) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (
      event.target === dialogueBody &&
      [' ', 'PageDown', 'PageUp', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(
        event.key
      )
    ) {
      // Keep native scrolling available without letting the reader advance.
      return;
    }
    if (event.key === 'h' || event.key === 'H') {
      const target = event.target;
      if (
        backlogOpen ||
        actPanelOpen ||
        (target instanceof globalThis.Element &&
          target.closest('input,select,textarea,[contenteditable]'))
      ) {
        return;
      }
      event.preventDefault();
      void setDialogueHidden(!dialogueHidden);
      return;
    }
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (isReaderInteractiveTarget(event.target ?? document.activeElement)) return;
    event.preventDefault();
    advance();
  }

  const TAP_MOVEMENT_THRESHOLD_PX = 10;
  let pointerDownX: number | null = null;
  let pointerDownY: number | null = null;
  let pointerDownId: number | null = null;
  let pointerDownEligible = false;
  let pointerMoved = false;

  function isAdvanceEligiblePointer(event: globalThis.PointerEvent): boolean {
    if (event.defaultPrevented || event.button !== 0) return false;
    if (event.isPrimary === false) return false;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return false;
    if (isReaderInteractiveTarget(event.target)) return false;
    return true;
  }

  function handlePointerDown(event: globalThis.PointerEvent): void {
    if (event.button !== 0 || event.isPrimary === false) return;
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;
    // Track eligibility at pointer down so a gesture starting on a button,
    // link, choice, or backlog control cannot advance dialogue by sliding
    // off the control before release.
    if (isReaderInteractiveTarget(event.target)) {
      pointerDownEligible = false;
      return;
    }
    pointerDownX = event.clientX;
    pointerDownY = event.clientY;
    pointerDownId = event.pointerId;
    pointerDownEligible = true;
    pointerMoved = false;
  }

  function handlePointerMove(event: globalThis.PointerEvent): void {
    if (pointerDownX === null || pointerDownY === null) return;
    if (event.pointerId !== pointerDownId) return;
    const dx = event.clientX - pointerDownX;
    const dy = event.clientY - pointerDownY;
    if (dx * dx + dy * dy > TAP_MOVEMENT_THRESHOLD_PX ** 2) {
      pointerMoved = true;
    }
  }

  function handlePointerCancel(): void {
    pointerDownX = null;
    pointerDownY = null;
    pointerDownId = null;
    pointerDownEligible = false;
    pointerMoved = false;
  }

  function handlePointer(event: globalThis.PointerEvent): void {
    const downX = pointerDownX;
    const downY = pointerDownY;
    const eligible = pointerDownEligible;
    const moved = pointerMoved;
    pointerDownX = null;
    pointerDownY = null;
    pointerDownId = null;
    pointerDownEligible = false;
    pointerMoved = false;
    if (!eligible || moved) return;
    if (!isAdvanceEligiblePointer(event)) return;
    if (downX === null || downY === null) return;
    // Keep the final-displacement check as a fallback for environments that
    // do not dispatch pointermove between down and up (e.g. some test
    // runtimes or fast taps that jump coordinates).
    const dx = event.clientX - downX;
    const dy = event.clientY - downY;
    if (dx * dx + dy * dy > TAP_MOVEMENT_THRESHOLD_PX ** 2) return;
    advance();
  }

  async function closeBacklog(): Promise<void> {
    backlogOpen = false;
    await tick();
    historyButton?.focus();
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<main
  data-testid="visual-novel-reader"
  data-reader-mode="visual"
  data-visual-release-state={snapshot.release}
  class="visual-novel-reader"
  class:has-second-line={secondDialogue !== null}
  class:framed
  class:art-only={dialogueHidden}
  style:--panel-height={panelHeight ? `${panelHeight}px` : undefined}
  style:--panel-overflow="{panelOverflow}px"
  style:--scene={framed && snapshot.activeBackground.objectUrl
    ? `url("${snapshot.activeBackground.objectUrl}")`
    : undefined}
  style="height: 100dvh; min-height: 0;"
  style:--vn-anchor-reserve="{anchorReserve}px"
  style:--vn-anchor-top="{anchorTop}px"
  onpointerdown={handlePointerDown}
  onpointermove={handlePointerMove}
  onpointerup={handlePointer}
  onpointercancel={handlePointerCancel}
>
  <img
    class="background-layer"
    data-bg-layer="active"
    data-bg-state={snapshot.activeBackground.state}
    src={snapshot.activeBackground.objectUrl ?? undefined}
    alt=""
  />
  <img
    bind:this={stagingImage}
    class:background-staging--transition={!reducedMotion}
    class="background-layer background-staging"
    data-bg-layer="staging"
    data-bg-state={snapshot.stagingBackground.state}
    src={snapshot.stagingBackground.objectUrl ?? undefined}
    style:opacity={snapshot.stagingBackground.state === 'ready' ? 1 : 0}
    ontransitionend={() => controller?.commitBackgroundTransition()}
    alt=""
  />
  <img
    data-testid="visual-portrait-left"
    class="visual-portrait"
    data-portrait-state={snapshot.portraits.left.state}
    data-portrait-slot="left"
    data-portrait-active={snapshot.activePortraitSlot === 'left'}
    src={snapshot.portraits.left.objectUrl ?? undefined}
    alt=""
  />
  <img
    data-testid="visual-portrait-right"
    class="visual-portrait"
    data-portrait-state={snapshot.portraits.right.state}
    data-portrait-slot="right"
    data-portrait-active={snapshot.activePortraitSlot === 'right'}
    src={snapshot.portraits.right.objectUrl ?? undefined}
    alt=""
  />

  <div
    bind:this={contentElement}
    data-testid="visual-reader-content"
    class="visual-reader-content"
    hidden={dialogueHidden}
    inert={backlogOpen}
  >
    <aside class="act-panel" data-reader-interactive>
      <ActPanel
        {flow}
        {storyId}
        {currentSceneId}
        {visibleSceneIds}
        open={actPanelOpen}
        {locale}
        {backUrl}
        onToggle={() => (actPanelOpen = !actPanelOpen)}
        onNavigate={(sceneId) => {
          if (sceneId !== currentSceneId) onNavigate(sceneId);
        }}
      />
    </aside>

    <section
      bind:this={dialogueBoxElement}
      class="dialogue-box"
      class:controls-compact={controlsCompact}
      data-testid="visual-dialogue-box"
      aria-live="off"
    >
      <div class="vn-control-row absolute top-3 right-3 z-[1] flex items-center gap-1.5">
        <Button
          bind:element={hideButton}
          variant="menu"
          className="hide-control w-11 min-w-11 shrink-0 rounded-full {controlBase} px-0"
          data-reader-interactive
          aria-label={t.reader.hideDialogue}
          aria-keyshortcuts="h"
          title="{t.reader.hideDialogue} (H)"
          onclick={() => setDialogueHidden(true)}
        >
          <EyeOff size={20} class="mx-auto" aria-hidden="true" />
        </Button>
        <Button
          bind:element={historyButton}
          variant="menu"
          className="history-control min-w-11 w-auto rounded-full {controlBase}"
          data-reader-interactive
          aria-label={t.reader.openHistory}
          onclick={() => (backlogOpen = true)}
        >
          {t.reader.historyTitle}
        </Button>
      </div>

      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div
        bind:this={dialogueBody}
        class="dialogue-body reader-scroll"
        data-testid="visual-dialogue-body"
        role="region"
        aria-label={t.reader.dialogueBodyLabel}
        tabindex="0"
      >
        {#if currentName}
          <p class="speaker">{currentName}</p>
        {/if}

        {#if currentDialogue && currentLine}
          <div class="dialogue-passage">
          {#if isTyping}
            <div class="passage-reserve" aria-hidden="true">
              <!-- Size the adaptive panel from the finished text. A trailing
                   cursor can wrap onto its own line and shift the art on reveal. -->
              <p class="dialogue-text" lang={textLang}><RubyText text={currentLine.dialogue} ruby={currentLine.ruby} show={furigana} />{#if !framed}<span class="typewriter-cursor typewriter-cursor-reserve" aria-hidden="true"></span>{/if}</p>
              {#if secondLine}
                <p class="second-text" lang={secondLang}><RubyText text={secondLine.dialogue} ruby={secondLine.ruby} show={furigana} /></p>
              {/if}
            </div>
          {/if}
          <div class={['passage-visible', { 'typing-overlay': isTyping }]}>
          <p class="dialogue-text" lang={textLang}>
            {#if isTyping}
              {typingText}<span
                data-testid="visual-typewriter-cursor"
                class="typewriter-cursor"
                aria-hidden="true"
              ></span>
            {:else}
              <RubyText text={currentLine.dialogue} ruby={currentLine.ruby} show={furigana} />
            {/if}
          </p>
          {#if !isTyping && secondLine}
            <p class="second-text" lang={secondLang} data-testid="second-line">
              <RubyText text={secondLine.dialogue} ruby={secondLine.ruby} show={furigana} />
            </p>
          {/if}
          </div>
          </div>
        {/if}

      </div>

      <footer
        bind:this={dialogueFooterElement}
        class="dialogue-footer"
        data-testid="visual-dialogue-footer"
      >
        <div class="action-slot">
          {#if isTyping || advanceLabel}
            <Button
              variant="menu"
              className="next-control block ml-auto w-auto rounded-full {controlBase}"
              data-reader-interactive
              data-reader-progression
              onclick={advance}
            >
              {isTyping ? t.reader.revealText : advanceLabel}
            </Button>
          {/if}
        </div>
        {#if dialogue.length > 0}
          <p class="progress">{progressText}</p>
        {/if}
      </footer>
    </section>
  </div>

  {#if dialogueHidden}
    <Button
      bind:element={showButton}
      variant="menu"
      className="show-control absolute z-20 w-11 min-w-11 rounded-full opacity-70 hover:opacity-100 focus:opacity-100 {controlBase} px-0"
      style="right: max(1rem, env(safe-area-inset-right)); bottom: max(1rem, env(safe-area-inset-bottom));"
      data-reader-interactive
      aria-label={t.reader.showDialogue}
      aria-keyshortcuts="h"
      title="{t.reader.showDialogue} (H)"
      onclick={() => setDialogueHidden(false)}
    >
      <Eye size={20} class="mx-auto" aria-hidden="true" />
    </Button>
  {/if}

  {#if backlogOpen}
    <VisualBacklog
      lines={backlogLines}
      {textLang}
      {secondLang}
      {furigana}
      {locale}
      trigger={historyButton}
      voice={historyVoice}
      onClose={closeBacklog}
    />
  {/if}
</main>

<style>
  .visual-novel-reader {
    --dialogue-box-height: 14.4rem;
    position: relative;
    width: 100%;
    overflow: hidden;
    color: #f8fafc;
    background: #020617;
    isolation: isolate;
    touch-action: manipulation;
  }

  .background-layer {
    position: absolute;
    inset: 0;
    z-index: -3;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .background-staging {
    z-index: -2;
  }

  .background-staging--transition {
    transition: opacity 420ms ease;
  }

  /* Cast and clues can reach the edges of a single illustration. Keep
     both transition layers clear of the chapter rail and dialogue. */
  .framed::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -4;
    background: var(--scene, none) center / cover;
    filter: blur(2rem);
    opacity: 0.48;
  }

  .framed {
    --panel-cap: 65dvh;
    --frame-panel: var(--panel-height, var(--dialogue-box-height));
    /* The anchor's top moves with the root font even when its measured
       height is unchanged and ResizeObserver does not fire. */
    --notice-bottom: calc(3.5rem + env(safe-area-inset-top) + var(--vn-anchor-reserve));
  }

  .framed .background-layer {
    object-fit: contain;
  }

  .framed .background-layer:not([src]) {
    opacity: 0;
  }

  .framed:not(.art-only) .background-layer {
    --frame-left: max(3rem, env(safe-area-inset-left));
    --frame-top: max(
      calc(4rem + env(safe-area-inset-top)),
      var(--notice-bottom)
    );
    inset: var(--frame-top) auto auto var(--frame-left);
    width: calc(
      100% - var(--frame-left) - env(safe-area-inset-right) - var(--frame-right, 0px)
    );
    height: calc(
      100% - var(--frame-top) - 0.75rem -
      var(--frame-panel) - max(1rem, env(safe-area-inset-bottom))
    );
  }

  /* Let the complete passage size the panel, keeping some room for art.
     The existing box observer reserves the actual height on both layers. */
  .framed .dialogue-box {
    min-height: min(var(--dialogue-box-height), var(--panel-limit));
    max-height: var(--panel-limit);
    --panel-limit: min(
      var(--panel-cap),
      calc(
        100dvh -
        max(
          calc(3.75rem + env(safe-area-inset-top)),
          var(--notice-bottom)
        ) -
        max(1rem, env(safe-area-inset-bottom)) - var(--art-reserve, 0px)
      )
    );
    grid-template-columns: minmax(0, 1fr);
  }

  .visual-portrait {
    position: absolute;
    bottom: max(1rem, env(safe-area-inset-bottom));
    z-index: -1;
    display: block;
    width: auto;
    max-width: min(42vw, 36rem);
    height: calc(
      100dvh - max(1rem, env(safe-area-inset-bottom)) -
      env(safe-area-inset-top)
    );
    object-fit: contain;
    object-position: bottom;
    opacity: 0.82;
    filter: brightness(0.55) drop-shadow(0 1rem 2rem rgb(0 0 0 / 0.45));
    transition: filter 180ms ease, opacity 180ms ease;
  }

  .visual-portrait[data-portrait-active='true'] {
    z-index: 0;
    opacity: 1;
    filter: brightness(1) drop-shadow(0 1rem 2rem rgb(0 0 0 / 0.45));
  }

  .visual-portrait[data-portrait-slot='left'] {
    left: max(3vw, env(safe-area-inset-left));
  }

  .visual-portrait[data-portrait-slot='right'] {
    right: max(3vw, env(safe-area-inset-right));
  }

  .visual-reader-content {
    position: relative;
    display: grid;
    grid-template-columns: auto 1fr;
    grid-template-rows: minmax(0, 1fr);
    width: 100%;
    height: 100%;
    padding-top: max(1rem, env(safe-area-inset-top));
    padding-right: max(1rem, env(safe-area-inset-right));
    padding-bottom: max(1rem, env(safe-area-inset-bottom));
    padding-left: max(1rem, env(safe-area-inset-left));
    box-sizing: border-box;
  }

  /* The author's display:grid would otherwise override the hidden attribute. */
  .visual-reader-content[hidden] {
    display: none;
  }

  /* Room for the second-language line under the main one. */
  .visual-novel-reader.has-second-line {
    --dialogue-box-height: 18rem;
  }

  .act-panel {
    z-index: 20;
    min-width: 3rem;
    min-height: 0;
    margin: -1rem 0 -1rem -1rem;
  }

  .dialogue-box {
    position: absolute;
    box-sizing: border-box;
    right: max(1rem, env(safe-area-inset-right));
    bottom: max(1rem, env(safe-area-inset-bottom));
    left: max(4rem, env(safe-area-inset-left));
    z-index: 10;
    max-width: 72rem;
    height: auto;
    /* The fixed toast/status stack above must never intersect the box:
       --vn-anchor-reserve is the shell-measured stack height and
       --vn-anchor-top its measured position, so the box yields its
       max-height (and, past a readable one-line floor, its min-height
       too); the body scrolls to keep the current line readable. */
    min-height: min(
      var(--dialogue-box-height),
      max(6rem, calc(var(--dialogue-box-height) - var(--vn-anchor-reserve, 0px)))
    );
    max-height: calc(
      100dvh -
      max(
        calc(1.25rem + 44px + env(safe-area-inset-top)),
        var(--vn-anchor-top, 0px)
      ) -
      max(1rem, env(safe-area-inset-bottom)) -
      var(--vn-anchor-reserve, 0px)
    );
    overflow: hidden;
    display: grid;
    grid-template-rows: minmax(0, 1fr) minmax(2.75rem, auto);
    padding: clamp(1rem, 2.5vw, 2rem);
    margin-inline: auto;
    color: #f8fafc;
    background: rgb(15 23 42 / 0.88);
    border: 1px solid rgb(255 255 255 / 0.24);
    border-radius: clamp(1rem, 2vw, 1.5rem);
    box-shadow: 0 1rem 3rem rgb(0 0 0 / 0.48);
    backdrop-filter: blur(1rem);
  }

  .dialogue-body {
    min-height: 0;
    padding-right: 9rem;
    overflow-y: auto;
  }

  .dialogue-passage {
    display: grid;
    position: relative;
  }

  .passage-reserve,
  .passage-visible {
    grid-area: 1 / 1;
    min-width: 0;
  }

  .passage-reserve {
    visibility: hidden;
    pointer-events: none;
  }

  .typing-overlay {
    position: absolute;
    inset: 0;
  }

  .dialogue-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 2.75rem;
    gap: 1rem;
  }

  .action-slot {
    min-width: 0;
    flex: 1;
  }

  /* Compact control row (measured, see the controlsCompact effect): in
     height-capped boxes the floating row's 3.5rem reach crosses the footer
     and its z-index steals Continue's taps, so hug the box corner and drop
     the row buttons to the 44px floor (see the compact rule below). */
  .dialogue-box.controls-compact .vn-control-row {
    top: 0;
    right: 0;
  }

  .dialogue-box.controls-compact :global(.hide-control),
  .dialogue-box.controls-compact :global(.history-control) {
    /* Flex + fixed 44px: the block-level svg and the label's strut line
       stack to ~44px of content, so only a flex layout with an explicit
       height lands the button exactly on the 44px floor at the supported
       zooms (content centers; empty text nodes make no flex item) and
       keeps the row's bottom line clear of the footer with real margin. */
    display: flex;
    align-items: center;
    justify-content: center;
    height: 44px;
    min-height: 44px;
    padding-top: 0;
    padding-bottom: 0;
    /* The compact flip is a hit-region correction measured off the box, not
       a decorative state: apply it instantly so the corrected geometry is
       authoritative the moment the toast/status stack mounts. */
    transition: none;
  }

  .speaker,
  .dialogue-text,
  .progress {
    margin: 0;
  }

  .speaker {
    margin-bottom: 0.5rem;
    color: #7dd3fc;
    font-size: clamp(1rem, 2vw, 1.25rem);
    font-weight: 800;
  }

  .dialogue-text {
    min-height: 3.4em;
    font-size: clamp(1rem, 2.2vw, 1.35rem);
    line-height: 1.7;
  }

  .second-text {
    margin: 0.35rem 0 0;
    color: rgb(226 232 240 / 0.78);
    font-size: clamp(0.9rem, 1.8vw, 1.1rem);
    line-height: 1.6;
  }

  .typewriter-cursor {
    display: inline-block;
    width: 0.45rem;
    height: 1.15em;
    margin-left: 0.2rem;
    vertical-align: -0.15em;
    background: #7dd3fc;
    animation: cursor-pulse 800ms ease-in-out infinite;
  }

  /* The scroll follower tracks the cursor bottom. Keep the text's
     descenders inside that edge and the current line clear of the fade. */
  .framed .typewriter-cursor {
    vertical-align: text-bottom;
  }

  .framed .dialogue-body:has(.typing-overlay) {
    animation: none;
  }

  .typewriter-cursor-reserve {
    animation: none;
  }

  .progress {
    flex-shrink: 0;
    margin: 0;
    color: rgb(226 232 240 / 0.72);
    font-size: 0.8rem;
    text-align: right;
  }

  @keyframes cursor-pulse {
    50% {
      opacity: 0.25;
    }
  }

  @media (max-width: 47.99rem) and (orientation: portrait) {
    .visual-novel-reader {
      --dialogue-box-height: 32dvh;
    }

    .visual-novel-reader.has-second-line {
      --dialogue-box-height: 40dvh;
    }

    .visual-novel-reader.framed {
      --dialogue-box-height: 45dvh;
      --art-reserve: calc(16dvh + 1rem);
    }

    .framed .dialogue-box {
      left: max(3.5rem, env(safe-area-inset-left));
      right: max(0.5rem, env(safe-area-inset-right));
      padding: min(0.75rem, 12px);
      grid-template-rows: auto minmax(0, 1fr) auto;
      gap: min(0.5rem, 8px);
    }

    .framed .vn-control-row {
      position: static;
      justify-content: flex-end;
    }

    .framed .dialogue-body {
      padding-right: 0;
    }

    .framed .dialogue-footer {
      gap: min(0.5rem, 8px);
    }

    .framed .action-slot {
      min-width: max-content;
    }

    .framed .action-slot :global(.next-control) {
      padding-inline: min(0.5rem, 8px);
    }

    .framed .progress {
      flex-shrink: 1;
      text-wrap: balance;
      line-height: 1.2;
    }

    .visual-portrait {
      bottom: calc(var(--dialogue-box-height) + max(1rem, env(safe-area-inset-bottom)));
      height: calc(
        100dvh - var(--dialogue-box-height) -
        max(1rem, env(safe-area-inset-bottom)) -
        max(1rem, env(safe-area-inset-top))
      );
      max-width: 54vw;
    }
  }

  /* Keep the scene still while notices appear and expire. */
  @media (orientation: landscape) {
    .visual-novel-reader.framed {
      --dialogue-box-height: min(40dvh, 14.4rem);
    }

    .framed.has-second-line {
      --dialogue-box-height: min(40dvh, 18rem);
    }

    .framed:not(.art-only) .background-layer {
      --frame-top: max(min(0.75rem, 12px), env(safe-area-inset-top));
      /* Reserve the height the passage needs without notices. The dialogue
         can still shrink below the stack and scroll while a note is visible. */
      --frame-panel: clamp(
        var(--dialogue-box-height),
        calc(var(--panel-height, var(--dialogue-box-height)) + var(--panel-overflow)),
        var(--panel-cap)
      );
    }

    .framed {
      --frame-right: calc(var(--vn-notice-max-width) + 1.25rem);
    }
  }

  @media (max-height: 31rem) and (orientation: landscape) {
    .visual-novel-reader,
    .visual-novel-reader.has-second-line {
      --dialogue-box-height: 7.6rem;
    }

    .visual-novel-reader.framed {
      --panel-cap: 56dvh;
      --dialogue-box-height: min(var(--panel-cap), 9.5rem);
    }

    .visual-portrait {
      max-width: 42vw;
    }

    .dialogue-box {
      padding-block: 0.75rem;
    }

    .dialogue-text {
      min-height: 0;
      font-size: 1rem;
      line-height: 1.45;
    }
  }

  /* Preserve space for one full line even at a 32px root font. */
  @media (max-width: 640px), (max-height: 520px) {
    .framed .vn-control-row :global(button),
    .framed .action-slot :global(button) {
      padding-block: 0;
      min-height: 44px;
      min-width: 44px;
      height: 44px;
      font-size: min(1rem, 18px);
    }

    .framed .vn-control-row :global(.hide-control) {
      width: 44px;
    }

    .framed .vn-control-row :global(.history-control) {
      padding-inline: 8px;
    }

    .framed .dialogue-footer {
      min-height: 44px;
    }

    /* A one-rem scroll fade can obscure the only visible line at high zoom. */
    .framed .dialogue-body {
      animation: none;
    }

    .framed .speaker {
      margin-bottom: min(0.5rem, 8px);
    }

    .framed .progress {
      font-size: min(0.8rem, 14px);
    }
  }

  @media (max-height: 520px) and (orientation: landscape) {
    .framed .dialogue-box {
      padding: 8px;
      grid-template-rows: minmax(0, 1fr) auto;
    }

    .framed .dialogue-body {
      padding-right: 156px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .typewriter-cursor {
      animation: none;
    }

    .visual-portrait {
      transition: none;
    }
  }
</style>
