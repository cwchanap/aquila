# HPA-1127 — Reader ending screen: avatar, name and progress
Design specification · 2026-12-21 · web reader

**Ticket:** [HPA-1127 Show avatar, name and progress on the reader ending screen](https://linear.app/cwchanap/issue/HPA-1127/show-avatar-name-and-progress-on-the-reader-ending-screen)
**Mockups (attached to the ticket):** 4 "entry points" (right panel: reader ending screen) and 5 "card states" (the "Found, avatar not there yet" fallback tile).
**Builds on:** HPA-1130 (Done): the ending list in the catalog (`StoryCatalogEntry.endings`), `foundEndingIds`, the gallery page `/[locale]/endings` and its avatar markup. See [its design](2026-12-18-hpa-1130-ending-gallery-design.md).

## Goal

The reader's ending dialog says only "Ending Final" and "End of story!". When the reached scene is on the story's ending list, show the same identity the gallery shows (avatar, kind, name, summary), how many of the story's endings the player has found, a NEW mark on the first reach, and a **View all endings** button that opens the gallery.

## Notes on the ticket

Checked against `main` (`957d6ba1`) on 2026-12-21.

1. **Four unfinished Platform routes, not five.** HPA-1130 found that branch 8a got a real ending, so the unlisted terminal scenes are acts 30, 69, 72 and 84. The rule does not change: a terminal scene that is not on the list keeps today's screen.
2. **The gallery has no avatar component yet.** The avatar is inline markup in `EndingGallery.svelte` (the `<img>`/fallback block and a `failedAvatars` `SvelteSet`). "Reuse the gallery's avatar component" therefore means extracting it into `EndingAvatar.svelte`, used by both screens.
3. **No summaries exist yet.** HPA-1126 (summary text) is still Todo, so every ending ships without one. The summary line is hidden when empty, as in the gallery.
4. **What "n" counts in "Ending 5 of 25 found".** n is the number of this story's listed endings found so far; N is the length of the list. Ordinary reading includes this one because it is recorded before the dialog opens. An unrecorded reach (a shared replay link, or a failed write) hides the count instead of claiming progress the gallery does not have. The ticket title asks for *progress*, and the Done-when says "n of N found". (In mockup 4 the number happens to equal the slot of The Forgotten Dream; if a slot number was meant, it is a one-line change in `buildEndingScreen`.)

## Scope

**In scope (one PR):**

- For a listed ending: avatar (or fallback tile), kind, name, summary when present, NEW mark on first reach, "Ending n of N found", "End of story!", and a new **View all endings** button above the three existing buttons.
- `EndingAvatar.svelte`, extracted from the gallery and used by the gallery and the reader.
- Two new `reader.*` strings in en, zh and ja; the NEW pill reuses `notes.new`.
- Unit tests and E2E coverage for the new UI.

**Non-goals:**

- Any change for unlisted terminal scenes (acts 30, 69, 72, 84): their dialog stays exactly as today, with no new button.
- New data, API, storage or schema. NEW is not persisted anywhere.
- Unlock dates, rarity, share buttons (from the ticket).
- The story map's "Endings" stat. HPA-1130 left it counting the terminal nodes it draws and named this ticket for aligning it, but the ticket does not ask for it and keeps the unfinished routes' ending screen, so the map and the reader still agree on what an end is. Leave it.
- The My Progress "Endings found" tile (mockup 4, left panel): shipped in HPA-1130.
- Hardening: storage failures and cross-device races only affect whether NEW shows; see section 1.

## Design

### 1. NEW is decided where progress is recorded

The reader records an ending as soon as the last line is displayed: `onIndexChange` → `persist()` → `recordStoryProgress()` → `StoryProgressStore.record()`, which appends the scene to `endings`. **Complete** then binds the position to the latest client-validated account active at the click, flushes any debounced persist, and only afterwards opens the dialog (`handleNext` sets `readerState.endingOpen`). This is not an absolute cross-tab ownership guarantee: another tab can change the session while this reader is still revalidating, and even a fresh lookup cannot make the auth check and local write atomic across tabs. Visibility/pageshow revalidation plus the foreign-owner guard bound that race after the answer arrives; Complete does not delay the dialog on a network session lookup. So when the dialog renders, saved progress already contains the ending — including a deliberate Complete after another tab switched signed-in accounts and this reader has revalidated — and the shell cannot tell a first reach from a snapshot. After a detected sign-out, a position still owned by the previous signed-in account is not rebound into shared anonymous storage unless the reader navigates again; otherwise the next account on the browser could claim the old account's displayed ending without a re-read. The shell's existing progress snapshot is no help either: it is taken at scene entry, refreshed when the story map opens, and a one-line terminal scene records its ending at entry.

So the recorder decides:

- `ReaderState` gains a transient, never-serialized field, like `silentPositionSeq`:
  `newEnding: { storyId: string; sceneId: string } | null = $state(null)`, cleared in `reset()`.
- In `ReaderManager.recordStoryProgress()`, only for an ending position, read whether it was already saved before calling `record(position)`:
  `const wasSaved = position.atEnding && (this.storyProgress.get(position.storyId)?.endings.includes(position.sceneId) ?? false);`
  When `position.atEnding && !wasSaved` and `record()` returns true, set `readerState.newEnding = { storyId, sceneId }`. Ordinary lines do no extra read.
- It lasts for one reach. Going back a line and pressing Complete again, or closing and reopening the dialog, still shows NEW, because those are the same reach. A reread is a new reach: **Read this ending again** calls `onNavigate(currentSceneId, 'start')`, which goes through `goToScene` in the same manager without a reload, so the old story/scene pair would still match. A reload or any later visit finds the ending already saved and shows none.
- It is cleared where a new reach or a new owner starts, always before the next record so a first reach that follows still sets it:
  - **Construction.** `ReaderManager`'s constructor resets twelve `readerState` fields by hand (it already skips `endingOpen`), although `reset()` documents itself as the constructor's contract. Replace those lines with `readerState.reset(); readerState.locale = locale;`. That is the same reset plus `endingOpen` and `newEnding`, and `silentPositionSeq` stays monotonic as `reset()` intends.
  - **Scene jump.** In `goToScene`, beside the existing `endingOpen = false`, set `readerState.newEnding = null`. This covers every accepted jump, including a same-scene restart, and runs before `goToScene`'s own `persist()`. A terminal scene has no next scene and no choice, so leaving or restarting an ending only happens through here.
  - **Applied session.** At the start of `applySession` (initial load, history, locale change, replay), set `readerState.newEnding = null`. Its destination is recorded afterwards, so an unsaved ending reached that way still gets NEW, and a replay or history reread never inherits it.
  - **Account switch or recovery.** In `applySessionUser`, when `prevAccount !== nextAccount`, sample the destination account's saved endings before the new store's `claimAnonymous()`, then decide after it: only an anonymous-to-signed-in recovery can carry the displayed position into its owner's merged map. In that case, when the position matches, keep `endingOpen` and bump a transient `readerState.endingProgressSeq` so the open dialog resnapshots the new owner's progress. Keep `newEnding` only when the destination account did not already list that ending before the claim; an ending the account had already collected is not new to it. Every other owner change clears both fields, even when the next account independently holds the same position; a coincidental match does not transfer one owner's NEW marker. A same-account revalidation changes nothing.

Consequences, all acceptable:

- Replay mode never records (`persist()` returns early), so a replay never shows NEW. Replaying an already saved ending still counts it; a shared replay reach with no saved record hides the count. The gallery only links found endings anyway.
- If the write fails (storage unavailable), there is no NEW.
- An ending found on another device and already synced is not NEW here. That matches the ticket's definition: "not in the saved progress before this reach".

### 2. Model: `buildEndingScreen` in `lib/ending-gallery.ts`

Pure functions beside the gallery model, so the two screens cannot disagree:

- Extract the found-slot object from `buildStory` into
  `foundEndingSlot(storyId, ending, n, locale, t, assetBaseUrl): FoundEndingSlot`. `buildStory` calls it; its output is unchanged.
- Add:

  ```ts
  export interface EndingScreenModel {
      ending: FoundEndingSlot; // kind, name, summary, avatarUrl (href unused here)
      accent: StoryAccent; // entry.accent, for the avatar tile and kind color
      found: number | null;
      total: number;
  }

  export function buildEndingScreen(
      entry: StoryCatalogEntry | undefined,
      sceneId: string,
      progress: Pick<StoryProgress, 'endings'> | null,
      locale: Locale,
      t: Translations,
      { assetBaseUrl }: { assetBaseUrl?: string } = {}
  ): EndingScreenModel | null;
  ```

  - Returns `null` when there is no catalog entry or `sceneId` is not on `entry.endings`. The shell then renders today's dialog.
  - `found = foundEndingIds(entry, progress).length` only when `progress?.endings` already includes `sceneId`; otherwise `found` is `null` and the shell hides the count. The model never adds the current scene itself, so an unreadable store or unsaved reach cannot invent progress.
  - `total = entry.endings.length`; `n` (the slot) is the index in the list + 1.
  - `isNew` is not part of the model: the shell reads it from `readerState`.

### 3. `components/EndingAvatar.svelte`

Moved out of `EndingGallery.svelte`, with no behavior change:

- Props: `avatarUrl: string | undefined`, `storyId: string`, `accent: StoryAccent`, `class` (size and radius classes), `iconClass` (fallback icon size) and an optional `failedUrls = new SvelteSet<string>()`.
- Renders the `<img>` (`alt=""`, 256 × 256, lazy, `data-testid="ending-avatar-img"`) while `avatarUrl && !failedUrls.has(avatarUrl)`, with `onerror={() => failedUrls.add(avatarUrl)}`; otherwise the fallback tile, `storyIconFor(storyId)` on `STORY_ACCENTS[accent].cover` (`data-testid="ending-avatar-fallback"`).
- The gallery keeps its `failedAvatars` set and passes it as `failedUrls`. Its slots are keyed by story and slot number, so switching stories unmounts the avatars; a shared set keeps a broken URL on the fallback after switching back instead of fetching the 404 again (`EndingGallery.test.ts` asserts this). Keying by URL still keeps one story's broken image from hiding another's.
- The reader omits the prop and gets its own set per dialog.

### 4. The dialog in `ReaderShell.svelte`

Same backdrop, close button, focus trap, Escape handling and `aria-labelledby="reader-ending-title"` as today. One layout fix: the overlay wrapper is `flex items-center … overflow-y-auto`, and a centered flex child that is taller than its scroll container overflows above `scrollTop = 0`, where the close button and story title can't be scrolled to. The listed-ending card is taller (avatar, kind, count row, a fourth button and, later, a summary), so phones in landscape hit this. Change the wrapper's `items-center` to `items-start` and add `my-auto` to the dialog: it stays centered when it fits and scrolls from its top when it doesn't. This applies to both branches.

- `endingProgress = $state<StoryProgress | null>(null)`, refreshed in an `$effect.pre` when `endingOpen` becomes true, from `getCurrentStoryProgressSnapshot()` (which flushes a pending persist first, so it includes this reach). The effect also depends on `readerState.endingProgressSeq`, so a dialog preserved across account recovery rereads the new owner's merged progress. `recordStoryProgress()` bumps the same sequence when an ending write succeeds while the dialog is open, covering a Complete-time write failure that a later lifecycle flush retries successfully.
- `endingScreen = $derived(endingOpen ? buildEndingScreen(getCatalogEntry(storyId), currentSceneId, endingProgress, locale, t) : null)`.
- `endingIsNew = $derived(readerState.newEnding?.storyId === storyId && readerState.newEnding?.sceneId === currentSceneId)`.
- The count text is `fill(t.reader.endingFoundCount, { found, total })`, with `fill` from `@/lib/story-select` (the gallery uses it too).

When `endingScreen` is set, top to bottom as in mockup 4:

1. The story title (as today).
2. `EndingAvatar` at 7 rem (112 px) from `sm` up, 5.5 rem on phones, `rounded-3xl`.
3. The kind (`Final`, `Epilogue`, `Act n`) in the story accent's text color, small caps tracking, as the gallery card.
4. `<h1 id="reader-ending-title">`: the ending name (serif). It stays the initial focus target, so the dialog's accessible name becomes the ending name.
5. The summary, only when present.
6. A row, only when `found` is non-null: an amber pill with `t.notes.new` when `endingIsNew`, then "Ending n of N found".
7. "End of story!" (as today).
8. Buttons: **View all endings**, a white primary link with a star icon to `` `/${locale}/endings?story=${encodeURIComponent(storyId)}` `` (the gallery opens on that story; encoded as `reader-manager.ts`'s gallery redirect does) with a `focus-visible:ring-2 focus-visible:ring-white/75` ring, then the existing Story map (when available), Read this ending again and Back to stories, unchanged.

When `endingScreen` is `null`, the existing markup renders unchanged ("Ending Act 30", "End of story!", three buttons).

`ReaderShell` imports `buildEndingScreen` from `@/lib/ending-gallery`. That module reaches only the catalog, the translations and small helpers, never story text, so the reader's chunks stay as they are.

### 5. Translations

Two new keys under `reader` in `packages/stories/src/translations/{en,zh,ja}.json`:

| Key | en | zh | ja |
| --- | --- | --- | --- |
| `reader.viewAllEndings` | View all endings | 查看所有結局 | すべてのエンディングを見る |
| `reader.endingFoundCount` | Ending {found} of {total} found | 已解鎖 {found}／{total} 個結局 | エンディング {found}／{total} 解放 |

The zh and ja counts use the same wording and full-width `／` as `stories.endingsFound` and `endings.storyFound`, so the dialog and the gallery it opens read alike. English keeps its own key because the ticket asks for "Ending n of N found".

The NEW pill reuses `notes.new` (New / 新 / 新着), the label the reader already shows on new characters, facts, mysteries and clues, so "new" reads the same everywhere in the reader and every locale has a native label. The pill renders uppercase with CSS. Existing keys are reused for everything else (`reader.endOfStory`, `reader.backToStories`, `reader.closeEnding`, `reader.storyMap.*`).

## Trade-offs

- **A flag on `readerState` set by the recorder, rather than snapshot comparison in the shell.** The recorder is the only code that sees the progress before and after the write, so it is the only reliable place to answer "first reach".
- **NEW lasts for one reach, not one render.** Backtracking a line or reopening the dialog keeps it; a scene jump, an applied session or an owner change ends it, except that anonymous-account recovery preserves it only when the claim newly carries that ending into the account. Simpler than tracking dialog openings, and a reread never claims a second first find.
- **A component with exactly two users.** Its props are only what those two need. The alternative, copying the markup into the reader, would let the two fallbacks drift.

## Acceptance

The implementation plan holds the full list. In short: unit tests for the model, the recorder flag, the avatar component and the dialog; E2E tests in en, zh and ja for first reach (NEW), a later reach (no NEW), an unsaved shared replay (no count), View all endings and an unlisted route; and Playwright MCP screenshots compared with mockup 4 on desktop and phone.
