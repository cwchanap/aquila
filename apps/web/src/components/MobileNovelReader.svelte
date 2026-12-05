<script lang="ts">
  import RubyText from '@/components/RubyText.svelte';
  import { onDestroy, tick, untrack } from 'svelte';
  import type {
    DialogueEntry,
    ChoiceDefinition,
    Locale,
    StoryFlowConfig,
  } from '@aquila/stories';
  import { getTranslations } from '@aquila/stories/translations';
  import type { SecondLanguage } from '@/lib/reader-second-language';
  import SecondLanguagePicker from '@/components/SecondLanguagePicker.svelte';
  import TypewriterSpeedPicker from '@/components/TypewriterSpeedPicker.svelte';
  import type { TypingSpeed } from '@/lib/reader-typing-speed';
  import FuriganaToggle from '@/components/FuriganaToggle.svelte';
  import { resolveCharacterName } from '@/lib/character-name';
  import { sceneHistoryLines, type HistoryLine } from '@/lib/reader-history';
  import { typeText as runTypewriter } from '@/lib/typewriter';
  import { cn } from '@/lib/utils';
  import { toastMenuClampLine } from '@/lib/toast-menu-clamp';
  import type { ReaderMode } from '@/lib/reader-mode';
  import {
    getReaderAdvanceDecision,
    getReaderAdvanceLabel,
    isReaderInteractiveTarget,
  } from '@/lib/reader-interaction';
  import MobileActDrawer from '@/components/MobileActDrawer.svelte';
  import MobileBacklogSheet from '@/components/MobileBacklogSheet.svelte';
  import {
    House,
    Layers,
    ChevronLeft,
    History,
    Bookmark,
    Film,
    Cog,
    Map as MapIcon,
    Users,
  } from 'lucide-svelte';
  import { longpress } from '@/lib/longpress';

  // Pure controlled reader. All session state arrives via props; the only
  // outward signal is onIndexChange. No readerState import.
  let {
    flow,
    dialogueIndex = 0,
    onIndexChange = () => {},
    dialogue = [],
    choice = null,
    storyId,
    currentSceneId,
    canGoNext = false,
    locale = 'en',
    onOpenChoice = () => {},
    onBookmark = () => {},
    onNext = () => {},
    onNavigate = () => {},
    onModeChange = () => {},
    visualModeAvailable = true,
    backUrl = '/',
    showBookmarkButton = true,
    isInitialMount = true,
    interactionDisabled = false,
    secondDialogue = null,
    textLang = undefined,
    secondLang = undefined,
    furigana = true,
    typingDelay = 30,
    typingSpeed = 'normal',
    onTypingSpeedChange = () => {},
    secondLanguage = 'off',
    secondLanguageChoices = [],
    onSecondLanguageChange = () => {},
    furiganaAvailable = false,
    onFuriganaChange = () => {},
    visibleSceneIds,
    storyMapAvailable = false,
    onOpenStoryMap = () => {},
    notesAvailable = false,
    onOpenNotes = () => {},
    hasUnreadNotes = false,
    hasActiveToast = false,
    onChromeVisibleChange = () => {},
    onOverlayChange = () => {},
    historyLines,
  }: {
    flow: StoryFlowConfig;
    dialogueIndex?: number;
    onIndexChange?: (index: number) => void;
    dialogue?: DialogueEntry[];
    choice?: ChoiceDefinition | null;
    storyId?: string;
    currentSceneId?: string;
    canGoNext?: boolean;
    locale?: Locale;
    onOpenChoice?: () => void;
    onBookmark?: (dialogueNumber: number) => void;
    onNext?: () => void;
    onNavigate?: (sceneId: string) => void;
    onModeChange?: (mode: ReaderMode) => void | Promise<void>;
    visualModeAvailable?: boolean;
    backUrl?: string;
    showBookmarkButton?: boolean;
    isInitialMount?: boolean;
    interactionDisabled?: boolean;
    /** Second-language lines aligned 1:1 with `dialogue`, or null when off. */
    secondDialogue?: DialogueEntry[] | null;
    textLang?: string;
    secondLang?: string;
    /** Show furigana over Japanese text that has it. */
    furigana?: boolean;
    typingDelay?: number;
    typingSpeed?: TypingSpeed;
    onTypingSpeedChange?: (value: TypingSpeed) => void;
    secondLanguage?: SecondLanguage;
    secondLanguageChoices?: { locale: Locale; available: boolean }[];
    onSecondLanguageChange?: (value: SecondLanguage) => void;
    furiganaAvailable?: boolean;
    onFuriganaChange?: (on: boolean) => void;
    visibleSceneIds?: ReadonlySet<string>;
    storyMapAvailable?: boolean;
    onOpenStoryMap?: () => void;
    notesAvailable?: boolean;
    onOpenNotes?: () => void;
    /** Persistent unread dot: reached but never viewed note keys. */
    hasUnreadNotes?: boolean;
    /** A visible toast may need the short-height reader to reserve its measured gap. */
    hasActiveToast?: boolean;
    onChromeVisibleChange?: (visible: boolean) => void;
    /** A History/Acts leaf overlay is open: the shell must suppress the
     *  fixed toast stack above it (same contract as the VN leaf). */
    onOverlayChange?: (open: boolean) => void;
    historyLines?: HistoryLine[];
  } = $props();

  let t = $derived(getTranslations(locale as Locale));

  // Component-local presentation state only.
  let isTyping = $state(false);
  let typingText = $state('');
  let skipTyping = $state(false);
  let sceneVersion = $state(0);

  // Mobile UI state.
  let chromeVisible = $state(false);
  // Report chrome visibility upward (toast placement in ReaderShell).
  $effect(() => {
    onChromeVisibleChange(chromeVisible);
  });
  let drawerOpen = $state(false);
  let backlogOpen = $state(false);
  let languagePickerOpen = $state(false);
  let activeTooltip = $state<string | null>(null);
  // Viewport-space anchor (horizontal center + bottom edge of the held control)
  // so the tooltip bubble renders next to the icon that was long-pressed,
  // never at a fixed screen position.
  let tooltipAnchor = $state<{ left: number; bottom: number } | null>(null);

  // Two-signal typewriter bookkeeping (plain variables — must NOT be reactive,
  // otherwise writing them would re-trigger these effects).
  let lastDialogueRef: DialogueEntry[] | undefined = undefined;
  let lastIndex = dialogueIndex;
  // The exact index a self-initiated advance/goBack expects to land on, or null
  // when the next index change is external (popstate/restore/breakpoint swap).
  // Tying the flag to the TARGET index rather than a boolean fixes the
  // same-tick race where a popstate overrides the index between advance/goBack
  // and Signal 2: a boolean would still be true and animate the popstate's
  // line, but the target-index check fails (popstate's index !== target) and
  // snaps per spec §239-241.
  let selfAdvanceTarget: number | null = null;
  // Always-mounted menu toggle; passed to overlays as the focus-restore target
  // so closing a drawer/sheet lands focus on a stable control instead of <body>
  // (the opener icon unmounts with the chrome bar in the same batch as open).
  let menuToggleButton: HTMLElement | undefined = $state();
  let dialogueBody: globalThis.HTMLParagraphElement | undefined = $state();
  let dialogueBoxElement: globalThis.HTMLDivElement | undefined = $state();
  let toastClearanceHeight = $state<number | null>(null);
  let toastToolbarMaxHeight = $state<number | null>(null);
  // Measured row height as reactive state: the focused-control keep-in-view
  // effect reads it, so a row reflow under an unchanged cap (e.g. a width
  // resize wrapping the focused control onto the next row) re-runs the
  // correction too, not just cap changes.
  let toastMeasuredRowHeight = $state(0);

  $effect(() => {
    void hasActiveToast;
    void chromeVisible;
    const dialogueBox = dialogueBoxElement;
    if (
      !hasActiveToast ||
      !dialogueBox ||
      typeof window === 'undefined' ||
      typeof document === 'undefined' ||
      typeof window.ResizeObserver === 'undefined' ||
      typeof window.MutationObserver === 'undefined'
    ) {
      toastClearanceHeight = null;
      toastToolbarMaxHeight = null;
      return;
    }
    const toastAnchor = document.getElementById('reader-toast-anchor');
    if (!toastAnchor) {
      toastClearanceHeight = null;
      toastToolbarMaxHeight = null;
      return;
    }

    let active = true;
    let observedToast: HTMLElement | null = null;
    let observedToolbar: HTMLElement | null = null;
    let mutationObservedToolbar: HTMLElement | null = null;
    let toolbarMutations: InstanceType<typeof window.MutationObserver> | null = null;
    let observedDialogueParts = new Set<HTMLElement>();
    let measureQueued = false;
    let resizeObserver: InstanceType<typeof window.ResizeObserver>;
    const measure = () => {
      const toast = toastAnchor.querySelector<HTMLElement>('[data-reader-toast]');
      const toolbar = document.getElementById('mobile-reader-toolbar');
      if (toast !== observedToast) {
        if (observedToast) resizeObserver.unobserve(observedToast);
        observedToast = toast;
        if (toast) resizeObserver.observe(toast);
      }
      if (toolbar !== observedToolbar) {
        if (observedToolbar) resizeObserver.unobserve(observedToolbar);
        observedToolbar = toolbar;
        if (toolbar) resizeObserver.observe(toolbar);
      }
      // Content changes (e.g. collapsing Reading settings) can release the
      // cap without resizing the capped border box, so DOM mutations on the
      // toolbar must also re-measure. Attributes stay unobserved on purpose:
      // the cap's own style write must not feed back into the observer.
      if (toolbar !== mutationObservedToolbar) {
        // Native MutationObserver has no unobserve: retarget by disconnecting
        // the dedicated toolbar observer (the shared toast-anchor observer
        // must stay subscribed).
        toolbarMutations?.disconnect();
        toolbarMutations = null;
        mutationObservedToolbar = toolbar;
        if (toolbar) {
          toolbarMutations = new window.MutationObserver(scheduleMeasure);
          toolbarMutations.observe(toolbar, {
            childList: true,
            subtree: true,
            characterData: true,
          });
        }
      }
      if (!toast) {
        toastClearanceHeight = null;
        toastToolbarMaxHeight = null;
        return;
      }
      const dialogueParts = [
        dialogueBox.querySelector<HTMLElement>('.reader-scroll'),
        dialogueBox.querySelector<HTMLElement>('.mobile-speaker'),
        dialogueBox.querySelector<HTMLElement>('.dialogue-footer'),
      ].filter((part): part is HTMLElement => part !== null);
      const nextDialogueParts = new Set(dialogueParts);
      for (const part of observedDialogueParts) {
        if (!nextDialogueParts.has(part)) resizeObserver.unobserve(part);
      }
      for (const part of nextDialogueParts) {
        if (!observedDialogueParts.has(part)) resizeObserver.observe(part);
      }
      observedDialogueParts = nextDialogueParts;
      const passage = dialogueParts.find(part => part.classList.contains('reader-scroll'));
      const speaker = dialogueParts.find(part => part.classList.contains('mobile-speaker'));
      const footer = dialogueParts.find(part => part.classList.contains('dialogue-footer'));
      const boxStyle = window.getComputedStyle(dialogueBox);
      const speakerStyle = speaker ? window.getComputedStyle(speaker) : null;
      const passageStyle = passage ? window.getComputedStyle(passage) : null;
      const footerStyle = footer ? window.getComputedStyle(footer) : null;
      const px = (value: string | undefined) => Number.parseFloat(value ?? '') || 0;
      const verticalChrome =
        px(boxStyle.paddingTop) +
        px(boxStyle.paddingBottom) +
        px(boxStyle.borderTopWidth) +
        px(boxStyle.borderBottomWidth) +
        (speaker?.getBoundingClientRect().height ?? 0) +
        px(speakerStyle?.marginTop) +
        px(speakerStyle?.marginBottom) +
        (footer?.getBoundingClientRect().height ?? 0) +
        px(footerStyle?.marginTop) +
        px(footerStyle?.marginBottom) +
        px(passageStyle?.marginTop) +
        px(passageStyle?.marginBottom);
      const minimumDialogueHeight = verticalChrome + 44;
      const toastRect = toast.getBoundingClientRect();
      const toolbarRect = toolbar?.getBoundingClientRect();
      const boxRect = dialogueBox.getBoundingClientRect();
      // The floating previous-line control row sits above the box, between
      // the box's top edge and the clearance line: include it in the
      // reserved gap so an active toast never paints over it (passing the
      // hit test through the toast's rounded corner is not enough — the
      // controls must stay unobstructed).
      const controlRow =
        dialogueBox.previousElementSibling instanceof HTMLElement
          ? dialogueBox.previousElementSibling
          : null;
      const controlRowStyle = controlRow
        ? window.getComputedStyle(controlRow)
        : null;
      const controlBlock = controlRow
        ? controlRow.getBoundingClientRect().height +
          px(controlRowStyle?.marginTop) +
          px(controlRowStyle?.marginBottom)
        : 0;
      const toastGap = 8;
      // The dialogue must keep its 44px passage floor: when the toast and
      // the expanded toolbar cannot coexist with it (a physically
      // unsupported envelope such as 430x270/150%), the box keeps its
      // minimum height and the toast overlaps the box's top chrome instead
      // of collapsing the reading surface.
      const available = Math.max(
        minimumDialogueHeight,
        Math.floor(
          boxRect.bottom -
            Math.max(toastRect.bottom, toolbarRect?.bottom ?? 0) -
            toastGap -
            controlBlock
        )
      );
      if (untrack(() => toastClearanceHeight) !== available) toastClearanceHeight = available;

      if (!toolbar || !toolbarRect) {
        toastToolbarMaxHeight = null;
        return;
      }
      const toolbarRow = toolbar.firstElementChild as HTMLElement | null;
      // Row height in unscrolled coordinates: the row's viewport-space bottom
      // depends on the toolbar's scrollTop (native keyboard-focus scrolling
      // can push it above the toolbar's top and yield a negative,
      // CSS-invalid cap), so measure the row's static offset within the
      // toolbar instead.
      const visibleRowHeight = toolbarRow
        ? toolbarRow.offsetTop + toolbarRow.offsetHeight
        : Math.ceil(toolbarRect.height);
      // The toast is placed at toolbar.bottom + 8 by ReaderShell's anchor
      // (contractual gap, not a measurement): measuring the toast's transient
      // position here couples the cap to its own output — a lagging toast
      // inflates the gap, dips the budget/cap, moves the toast, and produces
      // a cap/uncap cascade that can leave the placement stale.
      const toolbarToastGap = toastGap;
      // controlBlock is the previous-line row above the box: where the row
      // would otherwise sit inside the toast band, the budget reserves it
      // (e.g. 390x600/150% and 390x550/150% expanded, where the remainder
      // minus the dialogue minimum fits the toolbar alone). The reservation
      // applies ONLY where it is what delivers row clearance — everywhere
      // else the cap stays exactly what it was before the reservation
      // existed: either the row already clears the toast without it (cap
      // pinned low by the wrapped row, e.g. 568x320/125%), or the dialogue
      // minimum pins the box top so no window size could ever uncover the
      // row (430x320/150%), and shrinking the window there would only clip
      // focused toolbar controls. All inputs are stable across cap
      // iterations — the box is bottom-anchored, the toolbar top-anchored —
      // so this cannot feed the cap back into itself.
      const budgetNoRow = Math.floor(
        boxRect.bottom -
          toolbarRect.top -
          toastRect.height -
          toolbarToastGap -
          toastGap -
          minimumDialogueHeight
      );
      const unreleasedCap = Math.max(
        44,
        Math.min(visibleRowHeight, budgetNoRow)
      );
      const rowClearWindow = Math.floor(
        boxRect.bottom -
          minimumDialogueHeight -
          controlBlock -
          toolbarRect.top -
          toolbarToastGap -
          toastRect.height
      );
      const reservedCap = Math.max(
        44,
        Math.min(visibleRowHeight, budgetNoRow - controlBlock)
      );
      const anchoredBudget =
        unreleasedCap <= rowClearWindow
          ? budgetNoRow
          : reservedCap <= rowClearWindow
            ? budgetNoRow - controlBlock
            : budgetNoRow;
      // ReaderShell clamps the toast to the persistent menu line exactly
      // when toastMenuClampLine says so — the same horizontal-overlap
      // condition (toast.left < menu.right) and the same rounded menu
      // line (Math.ceil), imported from the shared helper so the two
      // components cannot drift. That clamp fixes the toast band: the
      // window may then grow to the clamped toast line, where every
      // toolbar control becomes fully exposable by focus/scroll even
      // though the anchored budget (which reserves the toast height
      // between toolbar and box) is smaller than one control (e.g.
      // 390x521/150% expanded: budget 38 < 66px control). The growth
      // target is the ROUNDED MENU LINE, not the toast's measured top:
      // the toast's top is an output of the placement and would feed the
      // cap back into itself; on a wide landscape viewport the
      // right-aligned toast sits BESIDE the menu (no horizontal overlap)
      // yet numerically at the menu line, and there the clamp line is 0 —
      // the anchored budget keeps the window at its cap instead of
      // pushing the toast ~20px farther into the reading area. The band
      // bottom pins the box and the row regardless of the window, so
      // nothing else moves. The toast.top ≤ line + 1 check confirms the
      // clamp actually dominates the placement (toast.top equals the
      // clamp line when it does); an anchored toast whose toolbar line is
      // below the menu line keeps the anchored budget — 'growing' there
      // would only reproduce the current window.
      const menuRect = document
        .getElementById('mobile-reader-menu-trigger')
        ?.getBoundingClientRect();
      const clampLine = toastMenuClampLine(toastRect, menuRect);
      const budget =
        clampLine > 0 && toastRect.top <= clampLine + 1
          ? Math.max(
                anchoredBudget,
                Math.floor(clampLine - toolbarRect.top - toolbarToastGap)
            )
          : anchoredBudget;
      // Keep the toolbar row visible and scroll settings only when their content exceeds the measured budget.
      // The cap must never exceed the budget itself even when the row wraps
      // (e.g. seven 44px controls on a narrow landscape viewport), otherwise
      // the passage falls below 44px; clamping at 0 keeps the value valid CSS
      // (a negative max-height would be ignored and re-expand the toolbar).
      // At envelopes where the budget itself drops under a 44px control
      // window, the cap floors at 44: the toolbar stays a fully scrollable
      // accessible window and the toast yields into the dialogue box's top
      // chrome instead of shrinking either reading surface.
      const maxHeight =
        toolbar.scrollHeight > budget
          ? Math.max(44, Math.min(visibleRowHeight, budget))
          : null;
      if (untrack(() => toastToolbarMaxHeight) !== maxHeight) {
        toastToolbarMaxHeight = maxHeight;
      }
      toastMeasuredRowHeight = visibleRowHeight;
    };
    const scheduleMeasure = () => {
      if (!active || measureQueued) return;
      measureQueued = true;
      window.queueMicrotask(() => {
        measureQueued = false;
        if (active) measure();
      });
    };
    resizeObserver = new window.ResizeObserver(scheduleMeasure);
    resizeObserver.observe(dialogueBox);
    // Track only toast placement/replacement, not unrelated body style churn.
    const mutationObserver = new window.MutationObserver(scheduleMeasure);
    mutationObserver.observe(toastAnchor, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style'],
    });
    window.addEventListener('resize', scheduleMeasure);
    scheduleMeasure();

    return () => {
      active = false;
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      toolbarMutations?.disconnect();
      window.removeEventListener('resize', scheduleMeasure);
    };
  });

  $effect(() => {
    void storyId;
    void currentSceneId;
    void dialogueIndex;
    if (dialogueBody) dialogueBody.scrollTop = 0;
  });

  // Keep the focused control inside the toolbar window on a measured
  // geometry change (row wrap/unwrap, cap/uncap). measure() cannot do this
  // itself: it writes the cap state while the OLD max-height is still on the
  // element, so a shrink's 'nearest' scroll ran against the stale window,
  // and the next measurement — cap now unchanged — skipped, leaving an
  // already-focused control clipped outside the 44px scroll window. This
  // effect re-runs only when the applied cap or measured row height
  // actually changed, and AFTER Svelte flushed the new style to the DOM.
  // 'nearest' is a no-op when the control is already fully visible, and it
  // deliberately never runs on unchanged measurements, so it never fights
  // the reader's own wheel/keyboard scrolling.
  $effect(() => {
    void toastToolbarMaxHeight;
    void toastMeasuredRowHeight;
    const toolbar = document.getElementById('mobile-reader-toolbar');
    const focused = document.activeElement;
    if (
      toolbar &&
      focused instanceof HTMLElement &&
      toolbar.contains(focused)
    ) {
      focused.scrollIntoView({ block: 'nearest' });
    }
  });

  // Derived view state — the visible reader is a pure function of the index.
  let currentDialogue = $derived(dialogue[dialogueIndex]);
  let isLastDialogue = $derived(dialogueIndex >= dialogue.length - 1);
  let currentName = $derived(resolveCharacterName(currentDialogue, t));
  let hasOverlay = $derived(drawerOpen || backlogOpen);
  // Report leaf-overlay state upward (toast stack suppression in ReaderShell,
  // mirroring the VN leaf's onOverlayChange contract).
  $effect(() => {
    onOverlayChange(hasOverlay);
  });
  let terminalLabel = $derived(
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

  // Cancel any in-flight typewriter when the component unmounts so pending
  // onTick callbacks don't mutate state on a destroyed component. The
  // unmount must also clear the reported overlay state: a History/Acts
  // sheet open when the leaf unmounts (responsive-breakpoint swap) would
  // otherwise leave the shell's leafOverlayOpen stuck true — the toast
  // stack stays visibility-hidden and Notes/Settings stay disabled on the
  // desktop leaf, which never reports overlay state. Mirrors the VN leaf's
  // onDestroy reset; Svelte destroys the old branch before mounting the
  // new one, so the reset can never clear a newer leaf's report.
  onDestroy(() => {
    sceneVersion++;
    onOverlayChange(false);
  });

  // Typewriter runner. Captures sceneVersion for cancellation when a new
  // scene or a new line supersedes the in-flight animation.
  async function startTyping(index: number): Promise<void> {
    const entry = dialogue[index];
    if (!entry) {
      isTyping = false;
      typingText = '';
      return;
    }
    typingText = '';
    isTyping = true;
    skipTyping = false;
    const version = sceneVersion;
    // The current delay must not become a dependency of the scene effect.
    const result = await untrack(() => runTypewriter({
      text: entry.dialogue,
      delay: () => typingDelay,
      onTick: (partial: string) => {
        typingText = partial;
      },
      isSkipped: () => skipTyping,
      isCancelled: () => version !== sceneVersion,
    }));
    if (result === 'cancelled') return;
    typingText = entry.dialogue;
    isTyping = false;
  }

  // Signal 1 — new scene (dialogue reference change): ALWAYS animate the line
  // at dialogueIndex, even at index 0. Reset all presentation state first.
  // EXCEPTIONS (snap — reveal the full line immediately, no animation):
  //   1. First mount (lastDialogueRef === undefined) with a nonzero
  //      dialogueIndex: the index came from a bookmark/deep-link restore or
  //      a responsive-breakpoint remount — the user expects the active line
  //      fully revealed, not re-typed.
  //   2. First mount that is NOT the initial scene mount (`isInitialMount ===
  //      false`): this is a responsive-breakpoint remount — ReaderShell swapped
  //      desktop/mobile leaves across the 1023px breakpoint. The line at
  //      dialogueIndex was already visible (typed or revealed) on the prior
  //      leaf, so re-typing it — including at index 0 — would restart an
  //      already-completed animation. Snap preserves the user's reading
  //      position across the layout change.
  // A first mount at index 0 WITH `isInitialMount === true` is a genuine fresh
  // scene start and still animates per spec.
  $effect(() => {
    if (dialogue !== lastDialogueRef) {
      const isFirstMount = lastDialogueRef === undefined;
      const isBreakpointRemount = isFirstMount && !isInitialMount;
      const isRestoreAtNonzero = isFirstMount && dialogueIndex > 0;
      lastDialogueRef = dialogue;
      sceneVersion++;
      isTyping = false;
      skipTyping = false;
      typingText = '';
      selfAdvanceTarget = null;
      // New scene dismisses any open overlay (the old scene's acts/history no
      // longer apply).
      drawerOpen = false;
      backlogOpen = false;
      languagePickerOpen = false;
      // Sync lastIndex so Signal 2 does not also fire for this same tick.
      lastIndex = dialogueIndex;
      if (dialogue.length > 0 && !(isRestoreAtNonzero || isBreakpointRemount)) {
        void startTyping(dialogueIndex);
      }
    }
  });

  // Signal 2 — index change within the SAME scene. selfAdvanceTarget
  // distinguishes a user-driven advance/goBack (animate) from an external
  // change like popstate (snap). The target is cleared BEFORE branching so a
  // same-tick popstate that overrides the index cannot see a stale target on a
  // later run; and the target-index check (=== dialogueIndex) ensures that
  // even if the popstate lands in the SAME effect batch as the advance, the
  // popstate's index won't match the advance's target → snap, per spec §239-241.
  $effect(() => {
    if (dialogue === lastDialogueRef && dialogueIndex !== lastIndex) {
      const wasSelfAdvance = selfAdvanceTarget === dialogueIndex;
      selfAdvanceTarget = null;
      if (wasSelfAdvance) {
        sceneVersion++;
        void startTyping(dialogueIndex);
      } else {
        // External change: reveal the full line immediately, no animation.
        // (typingText write intentionally omitted — the template renders
        // currentDialogue.dialogue directly when isTyping === false.)
        sceneVersion++;
        isTyping = false;
      }
    }
    lastIndex = dialogueIndex;
  });

  function advance(): void {
    if (interactionDisabled) return;
    // An open overlay swallows the tap to close itself.
    if (hasOverlay) {
      if (backlogOpen) backlogOpen = false;
      else drawerOpen = false;
      return;
    }
    // A tap while chrome is showing dismisses it (does not advance).
    if (chromeVisible) {
      chromeVisible = false;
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

  function handleTerminalAdvance(event: MouseEvent): void {
    event.stopPropagation();
    if (interactionDisabled || hasOverlay) return;
    chromeVisible = false;
    advance();
  }

  async function enterVisualMode(): Promise<void> {
    chromeVisible = false;
    await tick();
    await onModeChange('visual');
  }

  async function openStoryMap(): Promise<void> {
    chromeVisible = false;
    await tick();
    onOpenStoryMap();
  }

  async function openNotes(): Promise<void> {
    chromeVisible = false;
    await tick();
    onOpenNotes();
  }

  function goBack(): void {
    if (interactionDisabled) return;
    // Overlays own their own taps; never step the scene from under them.
    if (hasOverlay) return;
    // At the start of the scene there is nowhere to go back to.
    if (dialogueIndex <= 0) return;
    // Parent owns the index; emit and let Signal 2 animate the prior line.
    selfAdvanceTarget = dialogueIndex - 1;
    onIndexChange(dialogueIndex - 1);
  }

  // Long-press peek handlers: capture the held control's viewport rect so the
  // tooltip anchors next to that specific icon rather than at a fixed spot.
  function showTooltip(node: HTMLElement, label: string): void {
    const r = node.getBoundingClientRect();
    tooltipAnchor = { left: r.left + r.width / 2, bottom: r.bottom };
    activeTooltip = label;
  }
  function hideTooltip(): void {
    activeTooltip = null;
    // Clear the anchor too so a stale rect can't leak into a future render
    // (the render guard at the bottom already hides the bubble, but keeping
    // orphan viewport coords around is just confusing state hygiene).
    tooltipAnchor = null;
  }

  function handleKeyPress(event: globalThis.KeyboardEvent): void {
    if (interactionDisabled) return;
    if (event.defaultPrevented) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;

    if (isReaderInteractiveTarget(event.target ?? document.activeElement)) return;
    event.preventDefault();
    advance();
  }

  let progressText = $derived(
    t.reader.lineProgress
      .replace('{current}', String(dialogueIndex + 1))
      .replace('{total}', String(dialogue.length))
  );

  let progressFraction = $derived(
    dialogue.length > 0
      ? ((dialogueIndex + 1) / dialogue.length) * 100
      : 0
  );

  let backlogLines = $derived(
    historyLines ?? sceneHistoryLines(dialogue, dialogueIndex, t, secondDialogue)
  );
</script>

<svelte:window onkeydown={handleKeyPress} />

<div
  class="mobile-reader relative h-[100dvh] w-full overflow-hidden bg-linear-to-b from-sky-200 via-sky-300 to-blue-400"
>
  <!-- Background content (reader + chrome). `inert` propagates to descendants,
       so we inert this wrapper — NOT the reader root — when an overlay is open.
       Inerting the root would disable the drawer/sheet too, since they mount as
       its children. This static wrapper is skipped as a containing block, so the
       absolutely-positioned children keep resolving against .mobile-reader. -->
  <div inert={hasOverlay}>
  <!-- Tap-to-advance layer (full screen, below chrome and overlays). -->
  <button
    type="button"
    class="absolute inset-0 z-10 h-full w-full cursor-default"
    aria-label={t.reader.tapToContinue}
    onclick={advance}
  ></button>

  <!-- Persistent menu toggle (above the tap layer). -->
  <button
    type="button"
    bind:this={menuToggleButton}
    id="mobile-reader-menu-trigger"
    class="absolute left-3 top-3 z-30 flex h-11 w-11 items-center justify-center rounded-full bg-white/70 text-slate-700 shadow backdrop-blur-sm"
    style="top: calc(0.75rem + env(safe-area-inset-top));"
    aria-label={chromeVisible ? t.reader.closeMenu : t.reader.openMenu}
    aria-expanded={chromeVisible}
    aria-describedby={hasUnreadNotes && !chromeVisible ? 'mobile-notes-unread' : undefined}
    onclick={() => (chromeVisible = !chromeVisible)}
  >
    {#if chromeVisible}✕{:else}☰{/if}
    {#if hasUnreadNotes && !chromeVisible}
      <span aria-hidden="true" data-testid="mobile-notes-dot" class="absolute right-1 top-1 h-2.5 w-2.5 rounded-full bg-rose-500"></span>
    {/if}
  </button>
  {#if hasUnreadNotes && !chromeVisible}
    <!-- Accessible description lives outside the button so its textContent
         stays just the glyph (referenced via aria-describedby). -->
    <span id="mobile-notes-unread" class="sr-only">{t.notes.unread}</span>
  {/if}

  <!-- Auto-hiding chrome bar (icon toolbar + slim progress). -->
  {#if chromeVisible}
    <div
      id="mobile-reader-toolbar"
      class="mobile-reader-toolbar absolute inset-x-0 top-0 z-[25] max-h-[calc(100dvh-2rem)] overflow-y-auto bg-white/80 shadow backdrop-blur-md"
      style={toastToolbarMaxHeight === null ? undefined : `max-height: ${toastToolbarMaxHeight}px;`}
    >
      <div class="mobile-toolbar-leading-inset flex flex-wrap items-center gap-1 px-2 py-2 [&>a]:shrink-0 [&>button]:shrink-0">
        <a
          href={backUrl}
          class="flex h-11 w-11 items-center justify-center rounded-lg text-slate-700 hover:bg-white/60"
          aria-label={t.common.backToHomeLabel}
          use:longpress={{
            onLongPress: (node) => showTooltip(node, t.common.backToHomeLabel),
            onRelease: hideTooltip,
          }}
        >
          <House size={20} aria-hidden="true" />
        </a>
        <button
          type="button"
          class="flex h-11 w-11 items-center justify-center rounded-lg text-slate-700 hover:bg-white/60"
          aria-label={t.reader.openActsPanel}
          onclick={() => {
            drawerOpen = true;
            chromeVisible = false;
          }}
          use:longpress={{
            onLongPress: (node) => showTooltip(node, t.reader.openActsPanel),
            onRelease: hideTooltip,
          }}
        >
          <Layers size={20} aria-hidden="true" />
        </button>
        {#if storyMapAvailable}
          <button
            type="button"
            class="flex h-11 w-11 items-center justify-center rounded-lg text-slate-700 hover:bg-white/60"
            aria-label={t.reader.storyMap.open}
            onclick={() => void openStoryMap()}
            use:longpress={{
              onLongPress: (node) =>
                showTooltip(node, t.reader.storyMap.open),
              onRelease: hideTooltip,
            }}
          >
            <MapIcon size={20} aria-hidden="true" />
          </button>
        {/if}
        {#if notesAvailable}
          <button
            type="button"
            class="relative flex h-11 w-11 items-center justify-center rounded-lg text-slate-700 hover:bg-white/60"
            aria-label={t.notes.title}
            aria-describedby={hasUnreadNotes ? 'mobile-notes-unread-toolbar' : undefined}
            onclick={() => void openNotes()}
            use:longpress={{
              onLongPress: (node) => showTooltip(node, t.notes.title),
              onRelease: hideTooltip,
            }}
          >
            <Users size={20} aria-hidden="true" />
            {#if hasUnreadNotes}
              <span aria-hidden="true" data-testid="mobile-notes-dot" class="absolute right-1 top-1 h-2.5 w-2.5 rounded-full bg-rose-500"></span>
            {/if}
          </button>
          {#if hasUnreadNotes}
            <span id="mobile-notes-unread-toolbar" class="sr-only">{t.notes.unread}</span>
          {/if}
        {/if}
        <button
          type="button"
          class="flex h-11 w-11 items-center justify-center rounded-lg text-slate-700 hover:bg-white/60"
          aria-label={t.reader.openHistory}
          onclick={() => {
            backlogOpen = true;
            chromeVisible = false;
          }}
          use:longpress={{
            onLongPress: (node) => showTooltip(node, t.reader.openHistory),
            onRelease: hideTooltip,
          }}
        >
          <History size={20} aria-hidden="true" />
        </button>
        <button
          type="button"
          class="flex h-11 w-11 items-center justify-center rounded-lg text-slate-700 hover:bg-white/60"
          aria-label={t.reader.readingSettings}
          aria-expanded={languagePickerOpen}
          onclick={() => (languagePickerOpen = !languagePickerOpen)}
          use:longpress={{
            onLongPress: (node) => showTooltip(node, t.reader.readingSettings),
            onRelease: hideTooltip,
          }}
        >
          <Cog size={20} aria-hidden="true" />
        </button>
        {#if visualModeAvailable}
          <button
            type="button"
            class="flex h-11 w-11 items-center justify-center rounded-lg text-slate-700 hover:bg-white/60"
            aria-label={t.reader.visualNovelMode}
            onclick={() => void enterVisualMode()}
            use:longpress={{
              onLongPress: (node) => showTooltip(node, t.reader.visualNovelMode),
              onRelease: hideTooltip,
            }}
          >
            <Film size={20} aria-hidden="true" />
          </button>
        {/if}
        {#if showBookmarkButton}
          <button
            type="button"
            class="flex h-11 w-11 items-center justify-center rounded-lg text-slate-700 hover:bg-white/60"
            aria-label={t.reader.bookmark}
            onclick={() => onBookmark(dialogueIndex + 1)}
            use:longpress={{
              onLongPress: (node) => showTooltip(node, t.reader.bookmark),
              onRelease: hideTooltip,
            }}
          >
            <Bookmark size={20} aria-hidden="true" />
          </button>
        {/if}
        {#if dialogue.length > 0}
          <span class="ml-auto pr-2 text-xs font-medium text-slate-600">{progressText}</span>
        {/if}
      </div>
      {#if languagePickerOpen}
        <div class="mobile-toolbar-leading-inset flex flex-col gap-2 px-4 pb-3">
          <TypewriterSpeedPicker {locale} value={typingSpeed} onChange={onTypingSpeedChange} compact />
          {#if secondLanguageChoices.length > 0}
            <SecondLanguagePicker
              {locale}
              value={secondLanguage}
              options={secondLanguageChoices}
              onChange={onSecondLanguageChange}
              compact
            />
          {/if}
          {#if furiganaAvailable}
            <FuriganaToggle
              {locale}
              on={furigana}
              onChange={onFuriganaChange}
              compact
            />
          {/if}
        </div>
      {/if}
      <div class="h-1 w-full bg-slate-200/70" aria-hidden="true">
        <div
          class="h-full bg-blue-500 motion-safe:transition-[width] motion-safe:duration-200"
          style="width: {progressFraction}%;"
        ></div>
      </div>
    </div>
  {/if}

  <!-- Bottom text panel. pointer-events-none lets taps fall through to the
       advance layer except when choices need to be clickable. -->
  <div
    class="mobile-bottom-panel absolute inset-x-0 bottom-0 z-20 mx-auto max-w-2xl px-4 pointer-events-none"
    class:toast-clearance={toastClearanceHeight !== null}
  >
      <!-- Persistent back-one-line control, above the dialogue box. Its own
           pointer-events-auto re-enables clicks (the panel is none while reading). -->
      <div class="mobile-previous-row mb-2 flex">
        <button
          type="button"
          class="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full bg-white/80 text-slate-700 shadow backdrop-blur-sm disabled:opacity-40"
          aria-label={t.reader.previousLine}
          disabled={dialogueIndex === 0}
          onclick={goBack}
          use:longpress={{
            onLongPress: (node) => showTooltip(node, t.reader.previousLine),
            onRelease: hideTooltip,
          }}
        >
          <ChevronLeft size={20} aria-hidden="true" />
        </button>
      </div>
      <!-- Reading box: chip · scrollable text · pinned indicator.
           The box stays pointer-events-none (inherited from the panel) so taps
           on the chip/indicator fall through to the advance layer, but the
           scrollable text re-enables pointer events so overflowed lines can be
           scrolled. Its onclick forwards to advance() so a tap on the text
           still advances — scroll gestures don't fire click, so scrolling is
           unaffected. The local keydown mirrors the global <svelte:window>
           handler and calls preventDefault() so advance isn't triggered twice. -->
      <div
        bind:this={dialogueBoxElement}
        class={cn(
          'mobile-dialogue-box flex flex-col rounded-3xl bg-white/90 p-5 shadow-2xl backdrop-blur-md',
          secondDialogue ? 'min-h-64 has-second-line' : 'min-h-52',
          { 'toast-clearance': toastClearanceHeight !== null }
        )}
        style={toastClearanceHeight === null ? undefined : `--toast-clearance-height: ${toastClearanceHeight}px;`}
      >
        {#if currentName}
          <span
            class="mobile-speaker mb-2 inline-block self-start rounded-xl bg-blue-100/80 px-3 py-1 text-base font-bold text-blue-600"
          >
            {currentName}
          </span>
        {/if}
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <p
          bind:this={dialogueBody}
          class="reader-scroll pointer-events-auto min-h-0 flex-1 overflow-y-auto text-lg leading-relaxed text-slate-800"
          onclick={advance}
          onkeydown={(e) => {
            if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            advance();
          }}
        >
          <span class="passage-grid">
          {#if isTyping}
            <span class="passage-reserve" aria-hidden="true">
              <span lang={textLang}><RubyText text={currentDialogue?.dialogue ?? ''} ruby={currentDialogue?.ruby} show={furigana} /></span><span class="ml-0.5 inline-block h-5 w-2 align-middle" aria-hidden="true"></span>
              {#if secondDialogue?.[dialogueIndex]}
                <span class="mt-2 block text-base text-slate-500" lang={secondLang}>
                  <RubyText text={secondDialogue[dialogueIndex].dialogue} ruby={secondDialogue[dialogueIndex].ruby} show={furigana} />
                </span>
              {/if}
            </span>
          {/if}
          <span class={['passage-visible', { 'typing-overlay': isTyping }]}>
          {#if isTyping}<span lang={textLang}>{typingText}</span><span
            class="ml-0.5 inline-block h-5 w-2 motion-safe:animate-pulse bg-blue-600 align-middle"
            aria-hidden="true"
          ></span>{:else}<span lang={textLang}><RubyText text={currentDialogue?.dialogue ?? ''} ruby={currentDialogue?.ruby} show={furigana} /></span>{#if secondDialogue?.[dialogueIndex]}<span
              class="mt-2 block text-base text-slate-500"
              lang={secondLang}
              data-testid="second-line"
            ><RubyText text={secondDialogue[dialogueIndex].dialogue} ruby={secondDialogue[dialogueIndex].ruby} show={furigana} /></span>{/if}{/if}
          </span>
          </span>
        </p>
        <div class="dialogue-footer mt-2 min-h-11 flex items-center justify-end text-right text-blue-500">
            {#if isTyping}
              <button
                type="button"
                class="pointer-events-auto min-h-11 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow"
                onclick={handleTerminalAdvance}
              >{t.reader.revealText}</button>
            {:else if !isLastDialogue}
              <span class="inline-block motion-safe:animate-bounce" aria-hidden="true">▼</span>
            {:else if terminalLabel}
              <button
                type="button"
                class="pointer-events-auto min-h-11 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow"
                onclick={handleTerminalAdvance}
              >
                {terminalLabel}
              </button>
            {/if}
        </div>
      </div>
  </div>

  <!-- Visual-only long-press tooltip. Controls already expose their name via
       aria-label, so this bubble is aria-hidden to avoid double-announcement.
       It is positioned at the held control's horizontal center and just below
       its bottom edge, so the label appears next to the icon that was held.
       Anchor coords are viewport-space (getBoundingClientRect), so the bubble
       uses position:fixed to match that coordinate system rather than relying
       on the reader happening to be full-bleed. -->
  {#if activeTooltip && tooltipAnchor}
    <div
      class="pointer-events-none fixed z-40 -translate-x-1/2 rounded-md bg-slate-900/90 px-3 py-1 text-sm font-medium text-white shadow-lg"
      style="left: {tooltipAnchor.left}px; top: calc({tooltipAnchor.bottom}px + 0.25rem);"
      aria-hidden="true"
    >
      {activeTooltip}
    </div>
  {/if}
  </div><!-- /background-inert wrapper -->

  {#if storyId !== undefined && currentSceneId !== undefined}
    <MobileActDrawer
      {flow}
      {storyId}
      {currentSceneId}
      {visibleSceneIds}
      open={drawerOpen}
      {locale}
      restoreFocusTarget={menuToggleButton ?? null}
      onNavigate={(sceneId: string) => {
        if (sceneId !== currentSceneId) {
          onNavigate(sceneId);
        }
      }}
      onClose={() => (drawerOpen = false)}
    />
  {/if}

  <MobileBacklogSheet
    lines={backlogLines}
    {textLang}
    {secondLang}
    {furigana}
    open={backlogOpen}
    {locale}
    restoreFocusTarget={menuToggleButton ?? null}
    onClose={() => (backlogOpen = false)}
  />
</div>

<style>
  .mobile-reader {
    font-family: 'Georgia', 'Times New Roman', serif;
  }

  .mobile-dialogue-box {
    --dialogue-clearance-min-height: 13rem;
    max-height: calc(100dvh - 8rem - env(safe-area-inset-top) - env(safe-area-inset-bottom));
  }

  .mobile-dialogue-box.has-second-line {
    --dialogue-clearance-min-height: 16rem;
  }

  @media (max-width: 1023px) and (min-height: 520.5px) {
    .mobile-dialogue-box.toast-clearance {
      /* The measured clearance must cap the box at taller phone viewports
         too, not only the <=520.5px short-height block below: at e.g.
         390x844/150% the rem-based viewport cap never binds, and an
         expanded toolbar moves the toast down over the box's top chrome.
         min() keeps the viewport cap; the short-height block keeps its own
         tighter caps (it wins by source order inside its media range).
         min-height must yield to the same clearance: the box's own
         min-h-52 utility (13rem, = 312px at 150% root font) would
         otherwise override the smaller max-height (min-height wins over
         max-height in CSS) and keep the box tall enough that the
         previous-line control above it lands inside the toast (e.g.
         390x600/150%, where the clearance still fits the 44px passage
         floor). Mirrors the short block's min-height yield. The 520.5px
         threshold is shared with the short block: strictly below it only
         the short block applies, strictly above only this block, and at
         exactly 520.5 both inclusive ranges match (min-height is >=,
         max-height is <=) — no fractional height falls between them
         (integer cases are unchanged). */
      max-height: min(
        calc(100dvh - 8rem - env(safe-area-inset-top) - env(safe-area-inset-bottom)),
        var(--toast-clearance-height)
      );
      min-height: min(var(--dialogue-clearance-min-height), var(--toast-clearance-height));
    }
  }

  .mobile-bottom-panel {
    padding-bottom: calc(1rem + env(safe-area-inset-bottom));
  }

  .mobile-reader-toolbar {
    padding-top: calc(.5rem + env(safe-area-inset-top));
  }

  .mobile-toolbar-leading-inset {
    padding-left: 4rem;
  }

  @media (max-width: 1023px) and (max-height: 520.5px) {
    .mobile-dialogue-box.toast-clearance {
      /* The measured clearance (already floored at the 44px passage
         minimum) only applies while a toast is active; without one the
         reader keeps its ordinary viewport deduction and passage space. */
      min-height: min(var(--dialogue-clearance-min-height), var(--toast-clearance-height));
      max-height: var(--toast-clearance-height);
      padding: 0;
    }
    .mobile-dialogue-box.toast-clearance .mobile-speaker {
      margin-bottom: 0;
      padding-block: 0;
      font-size: .75rem;
      line-height: 1.1;
    }
    .mobile-dialogue-box.toast-clearance .dialogue-footer {
      margin-top: 0;
    }
    .mobile-bottom-panel.toast-clearance {
      padding-bottom: calc(.25rem + env(safe-area-inset-bottom));
    }
  }

  @media (max-width: 1023px) and (max-height: 430px) {
    .mobile-reader-toolbar {
      padding-top: calc(.25rem + env(safe-area-inset-top));
    }
    :global(#mobile-reader-toolbar > div:first-child) {
      gap: 4px;
      padding-top: 4px;
      padding-right: 8px;
      padding-bottom: 4px;
    }
    :global(#mobile-reader-toolbar > div:first-child > a),
    :global(#mobile-reader-toolbar > div:first-child > button) {
      width: 44px;
      height: 44px;
    }
  }

  .passage-grid {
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

  @media (max-height: 31rem) and (orientation: landscape) {
    .mobile-dialogue-box {
      min-height: 7.6rem;
      padding: .4rem;
    }
    .mobile-dialogue-box .mobile-speaker {
      margin-bottom: 0;
      padding-block: 0;
      font-size: .75rem;
      line-height: 1.1;
    }
    .mobile-dialogue-box .dialogue-footer {
      margin-top: 0;
    }
    .mobile-previous-row {
      padding-left: 4rem;
    }
  }

</style>
