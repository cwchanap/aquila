// Architecture: readerState is the single canonical reactive owner of reader
// PROGRESSION (storyId, currentSceneId, locale, dialogueIndex) — the only state
// that is serialized to URL/localStorage — plus the runtime SCENE PAYLOAD
// (dialogue, choice, canGoNext) which is derived from the loaded scene and
// never persisted. ReaderManager is a plain-TS orchestrator that owns behavior
// (restore, URL/history, persistence, popstate) and reads/writes this store.
// ReaderShell is the reactive store->props bridge; NovelReader/MobileNovelReader
// are pure controlled components with no store import.
import type {
    DialogueEntry,
    ChoiceDefinition,
    ChoiceMap,
    Locale,
    StoryFlowConfig,
} from '@aquila/stories';
import type { StoryLoadError } from '@aquila/stories/async';

export type ReaderLoadStatus = 'idle' | 'loading' | 'ready' | 'error';

class ReaderState {
    dialogue: DialogueEntry[] = $state([]);
    choice: ChoiceDefinition | null = $state(null);
    currentSceneId: string = $state('');
    storyId: string = $state('');
    canGoNext: boolean = $state(false);
    locale: Locale = $state('en');
    dialogueIndex: number = $state(0);
    loadStatus: ReaderLoadStatus = $state('idle');
    loadError: StoryLoadError | null = $state(null);
    hasActivePayload: boolean = $state(false);
    activeFlow: StoryFlowConfig | null = $state(null);
    activeChoices: ChoiceMap | null = $state(null);
    endingOpen: boolean = $state(false);
    // Transient "this ending was just unlocked" marker for the ending
    // dialog's NEW pill: ReaderManager.recordStoryProgress sets it when an
    // ending position is recorded for the first time. Never serialized or
    // synced; cleared by reset() and by every new reach or owner change that
    // does not carry the displayed position (scene jump, applied session,
    // constructor).
    newEnding: { storyId: string; sceneId: string } | null = $state(null);
    // Transient invalidation for the open ending dialog's progress snapshot:
    // ReaderManager bumps it when the progress owner changes, so a dialog
    // preserved across an anonymous-progress claim rereads the new owner's
    // merged map. Monotonic over reader-state lifetime and never serialized.
    endingProgressSeq: number = $state(0);
    // Transient consume marker for note notifications, never serialized:
    // bumped on every APPLIED navigation that is not ordinary reading
    // (applySession restore/history, silent goToScene jumps), so the
    // ReaderShell notification effect can seed the destination view without
    // toasting while the next ordinary reveal still does. Monotonic over
    // reader-state lifetime.
    silentPositionSeq: number = $state(0);

    reset() {
        this.dialogue = [];
        this.choice = null;
        this.currentSceneId = '';
        this.storyId = '';
        this.canGoNext = false;
        // Preserve locale across reset: callers (logout, in-place locale
        // switch, SSR hydration re-init) expect reset() to clear progression
        // and runtime payload, not to silently rewrite the active locale back
        // to 'en'. ReaderManager's constructor re-assigns locale after reset()
        // in the current prod path, but reset() must hold its own contract.
        this.dialogueIndex = 0;
        this.loadStatus = 'idle';
        this.loadError = null;
        this.hasActivePayload = false;
        this.activeFlow = null;
        this.activeChoices = null;
        this.endingOpen = false;
        this.newEnding = null;
        // silentPositionSeq is deliberately NOT reset: it is monotonic over
        // reader-state lifetime, so a reset + reapply can never reuse a
        // sequence a shell has already consumed.
    }
}

/** Global singleton — intentionally shared across the app for single-reader architecture. */
export const readerState = new ReaderState();
