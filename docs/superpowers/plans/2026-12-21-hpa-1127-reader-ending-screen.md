# HPA-1127 — Reader ending screen: implementation plan
Implementation checklist · 2026-12-21 · **one draft PR**

**Issue:** [HPA-1127 Show avatar, name and progress on the reader ending screen](https://linear.app/cwchanap/issue/HPA-1127/show-avatar-name-and-progress-on-the-reader-ending-screen)
**Design:** [HPA-1127 design specification](../specs/2026-12-21-hpa-1127-reader-ending-screen-design.md). Read "Notes on the ticket" first: four unfinished routes, the avatar is extracted (not reused as-is), no summaries exist yet, and what "n" counts.
**UI reference:** the ticket's mockup 4 (right panel, reader ending screen) and mockup 5 ("Found, avatar not there yet" tile, which is what every ending shows until HPA-1123/HPA-1125 ship art).
**Delivery rule:** everything below lands in this one PR. No data, API, schema, DVC or asset changes.

## Work sequence

### 1. Extract `EndingAvatar.svelte`

- [ ] Create `apps/web/src/components/EndingAvatar.svelte` from the avatar block in `EndingGallery.svelte` (the `{#if avatarUrl && !failedAvatars.has(avatarUrl)}` `<img>` / fallback `<span>`):
  - Props: `avatarUrl: string | undefined`, `storyId: string`, `accent: StoryAccent`, `class: string` (size + radius), `iconClass: string`, and optional `failedUrls = new SvelteSet<string>()`.
  - Show the `<img>` while `avatarUrl && !failedUrls.has(avatarUrl)`; `onerror={() => failedUrls.add(avatarUrl)}`.
  - Keep `data-testid="ending-avatar-img"` / `"ending-avatar-fallback"`, `alt=""`, `width`/`height` 256, `loading="lazy"`, `decoding="async"`.
- [ ] In `EndingGallery.svelte`, render `<EndingAvatar failedUrls={failedAvatars}>` with the gallery's current size classes (`h-[4.25rem] w-[4.25rem] rounded-xl … sm:h-[5.5rem] sm:w-[5.5rem]`, icon `h-7 w-7 sm:h-9 sm:w-9`). Keep `failedAvatars` and its comment: the slots are keyed by story, so a story switch remounts the avatars and the shared set is what keeps a broken URL on the fallback.
- [ ] `apps/web/src/components/__tests__/EndingAvatar.test.ts`: fallback when `avatarUrl` is undefined; `<img>` when set; after an `error` event the fallback shows; rerendering with a different URL shows the `<img>` again; with a shared `failedUrls` set, unmounting and remounting after an error still shows the fallback.
- [ ] `EndingGallery.test.ts` passes unchanged, including the elevator_game → day_4012 → elevator_game case (around line 281) that expects the fallback to stay.

### 2. Model: `foundEndingSlot` and `buildEndingScreen`

- [ ] In `apps/web/src/lib/ending-gallery.ts`, move the found-slot object out of `buildStory` into exported `foundEndingSlot(storyId, ending, n, locale, t, assetBaseUrl): FoundEndingSlot`; `buildStory` calls it.
- [ ] Add exported `EndingScreenModel` (`ending`, `accent`, `found`, `total`) and `buildEndingScreen(entry, sceneId, progress, locale, t, { assetBaseUrl } = {})` exactly as in the design, section 2 (`null` when unlisted or no entry; `found` is `null` unless the recorded progress already lists the current scene).
- [ ] `apps/web/src/lib/__tests__/ending-gallery.test.ts`, using the real `STORY_CATALOG`:
  - `elevator_game` + `b1a_act4` with recorded progress `endings: ['b1a_act4']` → name "Ground Floor" (en), kind "Act 4", the entry's `accent`, `found 1`, `total 2`, `avatarUrl` `<base>vn/endings/elevator_game/b1a_act4.webp` when a base is passed, and undefined with `{ assetBaseUrl: '' }` (omitting the option reads the configured `PUBLIC_ASSET_BASE_URL`, as the gallery's "omits avatarUrl without an asset host" test avoids).
  - Same scene with progress `endings: ['b1b_act4', 'b1a_act4']` → `found 2`; an unlisted id in `endings` (e.g. `act1`) does not count. With no progress, or progress that does not list the scene, `found` is `null`.
  - zh → 一樓, ja → 一階.
  - Summary forwarding: no catalog entry has a summary until HPA-1126, so build an entry from the real one with `endings: [{ ...ending, summary: { zh, en, ja } }]` and check `ending.summary` per locale; without a summary it is `undefined`.
  - `train_adventure` + `b1b_b2b_b3a_act30` → `null`; unknown entry → `null`.
  - `buildEndingGallery` output is unchanged (existing tests).

### 3. NEW flag on `readerState`

- [ ] `apps/web/src/lib/reader-state.svelte.ts`: add `newEnding: { storyId: string; sceneId: string } | null = $state(null)` with a comment (transient, never serialized, set by `ReaderManager.recordStoryProgress`), and clear it in `reset()`. Add the monotonic transient `endingProgressSeq` used to invalidate a preserved dialog's progress snapshot.
- [ ] `apps/web/src/lib/reader-manager.ts`:
  - `recordStoryProgress()`: just before `this.storyProgress.record(position)`, `const wasSaved = position.atEnding && (this.storyProgress.get(position.storyId)?.endings.includes(position.sceneId) ?? false);`. Inside the success branch, when `position.atEnding && !wasSaved`, set `readerState.newEnding = { storyId: position.storyId, sceneId: position.sceneId }`; when any ending write succeeds while `endingOpen` is true, bump `endingProgressSeq` so a failed-write snapshot retried by a lifecycle flush refreshes.
  - Constructor (around lines 173–183): replace the hand-written `readerState.*` resets with `readerState.reset(); readerState.locale = locale;`.
  - `goToScene`: beside `if (readerState.endingOpen) readerState.endingOpen = false;`, set `readerState.newEnding = null` (before its `persist()`).
  - `applySession`: first line, `readerState.newEnding = null` (before the destination is recorded).
  - `handleNext`: before opening a terminal dialog, bind `sessionAccount` to the latest client-validated active account, cancel the debounce and `persist()` — a deliberate Complete after another tab switched signed-in accounts records there once revalidation has applied. Do not make Complete wait on a network session lookup: cross-tab auth can always change after that lookup, so visibility/pageshow revalidation and the foreign-owner guard bound the race instead. After a sign-out, do not rebind a position still owned by the previous signed-in account into shared anonymous storage without re-navigation; replay still no-ops inside `persist()`.
  - `applySessionUser`: in the `prevAccount !== nextAccount` branch, after `claimAnonymous()`, keep `endingOpen` only for anonymous-to-signed-in recovery when the displayed position is carried into the new owner's merged map, and bump `readerState.endingProgressSeq`. Preserve `newEnding` with it only when the destination account did not already list that ending before the claim; when it did, clear only `newEnding`. Every other owner change clears both, including when another signed-in account independently holds the same position.
- [ ] `apps/web/src/lib/__tests__/reader-manager.test.ts` (reuse the existing ending/`atEnding` fixtures near the `endings: ['act2']` cases):
  - Advancing to the last line of a terminal scene with no saved ending sets `newEnding`.
  - A stored record that already lists the ending leaves `newEnding` null after restore and after advancing onto it again.
  - **Reread without reload** (with `mockTwoLineEnding`): initialize, `onIndexChange(1)` → `newEnding` set and the ending saved once; `onIndexChange(0)` then `onIndexChange(1)` → still set (same reach); `goToScene('act2', 'start', { silent: true })` (what Read this ending again does) → null; `onIndexChange(1)` → still null, and the saved `endings` still lists `act2` once (same count).
  - A one-line terminal scene reached by `goToScene` sets it (the clear runs before the record).
  - Replay mode (`replay=1`) never sets it, Complete in replay still writes nothing, and applying any session (replay or history) clears a previously set one.
  - A failed `record()` (storage throws) leaves it null; when a later pagehide retry succeeds while the dialog is open, `endingProgressSeq` advances once and the saved record lists the ending.
  - `readerState.reset()` and a new `ReaderManager` clear it (and `endingOpen`); the constructor still sets `locale`.
  - The existing constructor/reset tests pass unchanged.
- [ ] `apps/web/src/lib/__tests__/reader-manager-sync.test.ts`, extending the visibility-change fixture of "does not write the displayed position into a switched account on lifecycle flush" (around line 1030): seed `user-a` with two saved endings and `user-b` with one, open the dialog (`endingOpen = true`, `newEnding` set), switch the session to `user-b` and dispatch `visibilitychange` → `endingOpen` false and `newEnding` null; `getCurrentStoryProgressSnapshot()` now returns B's record (one ending). Add the inverse recovery case: an anonymous ending claimed into the recovering same account keeps the dialog and NEW when the account did not already list that ending; when it did, the dialog stays open and NEW clears. Pressing Complete after a switch to B records the ending and session under B; pressing it after a sign-out without re-navigation writes neither anonymous progress nor a session the next account can claim. A second case revalidates as the same account (`user-a`) → `endingOpen` and `newEnding` unchanged. A third switch case gives B the same displayed terminal position independently → the dialog and NEW still clear.

### 4. Translations

- [ ] Add `reader.viewAllEndings` and `reader.endingFoundCount` to `packages/stories/src/translations/en.json`, `zh.json` and `ja.json` with the strings in the design's table. Run `bun --filter @aquila/stories test src/__tests__/translations.test.ts`.
- [ ] Update the hand-written translation fixture in `ReaderShell.test.ts` (the `reader` block near `closeEnding: 'Close ending'`) with the two keys (`notes.new: 'New'` is already in its `notes` block).

### 5. The ending dialog in `ReaderShell.svelte`

- [ ] Imports: `buildEndingScreen` from `@/lib/ending-gallery`, `EndingAvatar`, `STORY_ACCENTS` from `@/lib/story-presentation`, and `Star` from `lucide-svelte`.
- [ ] State near `endingTitle` (around line 791):
  - `let endingProgress = $state<StoryProgress | null>(null);`
  - `$effect.pre(() => { void readerState.endingProgressSeq; if (endingOpen) endingProgress = untrack(() => getCurrentStoryProgressSnapshot()); });`
  - `let endingScreen = $derived(endingOpen ? buildEndingScreen(getCatalogEntry(storyId), currentSceneId, endingProgress, locale, t) : null);`
  - `let endingIsNew = $derived(readerState.newEnding?.storyId === storyId && readerState.newEnding?.sceneId === currentSceneId);`
- [ ] In the `{#if endingOpen}` block (around line 1967), keep the backdrop, close button and focus trap. Change the overlay wrapper's `items-center` to `items-start` and add `my-auto` to the dialog `<div>` (around line 1994), so a dialog taller than the viewport scrolls from its top instead of overflowing above it. Inside the dialog, branch on `endingScreen`:
  - **Listed ending** (mockup 4, top to bottom): story title; `EndingAvatar` (`mx-auto mt-2 h-[5.5rem] w-[5.5rem] rounded-3xl sm:h-28 sm:w-28`, icon `h-9 w-9 sm:h-12 sm:w-12`); kind (`text-xs font-medium uppercase tracking-[0.16em]` + `STORY_ACCENTS[endingScreen.accent].text`); `<h1 id="reader-ending-title" bind:this={endingTitleElement} tabindex="-1">` with the ending name (serif, as today); summary `<p>` only when present; when `endingScreen.found` is non-null, a row with the NEW pill (`data-testid="reader-ending-new"`, text `t.notes.new`, amber background, dark text, uppercase) when `endingIsNew` and `fill(t.reader.endingFoundCount, { found, total })` (`data-testid="reader-ending-count"`); "End of story!"; then the buttons.
  - Buttons: first `<a href={`/${locale}/endings?story=${encodeURIComponent(storyId)}`}>` styled as a white primary pill (`bg-white text-blue-900`, `min-h-12`, full width, `Star` icon, text `t.reader.viewAllEndings`, `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/75`), followed by the existing three `Button`s unchanged.
  - **Unlisted ending:** the current markup, unchanged.
  - Format the count with `fill` from `@/lib/story-select`; do not add a new helper.
- [ ] `apps/web/src/components/__tests__/ReaderShell.test.ts` (next to "opens an ending panel from Complete in %s mode"). Put the new cases in one `describe` whose `beforeEach` calls `vi.stubEnv('PUBLIC_ASSET_BASE_URL', '')`, so a local `apps/web/.env` with the CDN set cannot turn the fallback into an `<img>`:
  - Listed ending: `storyId = 'elevator_game'`, a flow where `b1a_act4` is terminal, `currentSceneId = 'b1a_act4'`, snapshot `endings: ['b1a_act4']`, `readerState.newEnding = { storyId: 'elevator_game', sceneId: 'b1a_act4' }` → dialog named "Ground Floor", contains "Act 4", "Ending 1 of 2 found", the NEW pill, `ending-avatar-fallback`, the "End of story!" text, and a "View all endings" link to `/en/endings?story=elevator_game`; the three existing buttons still work (Read this ending again calls `onNavigate('b1a_act4', 'start')`).
  - Same with `vi.stubEnv('PUBLIC_ASSET_BASE_URL', 'https://assets.example/')` → `ending-avatar-img` with `src` `https://assets.example/vn/endings/elevator_game/b1a_act4.webp`; firing `error` on it shows the fallback.
  - Same with `newEnding` null → no `reader-ending-new`; a snapshot that does not list the current ending → no `reader-ending-count`; bumping `endingProgressSeq` refreshes the open dialog's count.
  - Same with `newEnding` for another scene or story → no NEW.
  - Existing unlisted case (`b1a_act3`, "Ending Act 3") additionally asserts there is no "View all endings" link and no avatar.
  - Run in desktop, mobile and visual modes as the existing `it.each` does.

### 6. E2E

- [ ] `packages/e2e/tests/story-map.spec.ts`, "completes an ending, remembers it in the catalogue, and resumes in … mode": the dialog is now `getByRole('dialog', { name: 'Ground Floor' })`. Assert `reader-ending-new` is visible on the first Complete. The test then clicks Read this ending again, which jumps without a reload: read back to the last line, press Complete, and assert `reader-ending-new` is hidden and the count is still "Ending 1 of 2 found". Keep the existing `page.goto(readerUrl('b1a_act4', endingDialogue.length))` revisit, also without NEW.
- [ ] `packages/e2e/tests/endings.spec.ts`, new `test.describe('Reader ending screen')` (signed out, reusing `seedProgress`). Every test that asserts `ending-avatar-fallback` first calls the existing `failEndingAvatars(page)`, so the tests keep passing once HPA-1123/HPA-1125 publish real avatars or when a local `.env` points at the CDN:
  - **First and later reach, in en, zh and ja** (loop like `LOCALE_CASES`): `page.goto('/<locale>/reader?story=elevator_game&scene=b1a_act4&dialogue=<N-1>')` where N is the line count of the generated `elevatorGame/scenes/en/b1a_act4` scene; advance with the localized Continue / Tap to continue, then Complete (button names from `getTranslations(locale).reader`). Expect the dialog named Ground Floor / 一樓 / 一階, the kind, `ending-avatar-fallback`, `reader-ending-new` with text New / 新 / 新着 and the localized count for 1 of 2. Then `page.reload()`, Complete again: same name and count, `reader-ending-new` hidden.
  - **Count with earlier progress:** seed `elevator_game` with `endings: ['b1b_act4']`, reach `b1a_act4` → "Ending 2 of 2 found" with NEW.
  - **Unsaved shared replay:** open `/en/replay?story=elevator_game&scene=b1a_act4&dialogue=<N>&replay=1` with clean storage, Complete → the listed dialog opens with no NEW, no count, and no `aquila:storyProgress:v1` write.
  - **View all endings:** click it → URL `/<locale>/endings?story=elevator_game`, the Ground Floor card is found (`ending-card-found`).
  - **Unlisted route unchanged:** seed nothing, open `train_adventure` at the last line of `b1b_b2b_b3a_act30`, Complete → dialog named "Ending Act 30", "End of story!" visible, no "View all endings" link, no `ending-avatar-fallback` inside the dialog.
  - **Phone layout:** on mobile projects, `expectNoHorizontalOverflow(page)` with the dialog open, and the Back to stories button is reachable by scrolling the overlay.
  - **Short viewport:** `page.setViewportSize({ width: 740, height: 360 })` (a phone in landscape, where the listed-ending dialog is taller than the screen), open the listed ending: at `scrollTop = 0` the close button and the story title are inside the viewport, and after scrolling the overlay to the bottom Back to stories is inside it.

### 7. Verify and open for review

- [ ] `bun --filter web test`, `bun --filter @aquila/stories test`, `bun lint`, `bun --filter web build`.
- [ ] `bun --filter e2e test:e2e tests/endings.spec.ts tests/story-map.spec.ts`.
- [ ] Run the MCP acceptance checks below and attach the screenshots to the PR.
- [ ] Update the PR body: what changed, the "n counts found endings" decision, and the screenshots.

## E2E acceptance criteria (agent-run via MCP)

All checks run on the web app only: the change is shared reader UI, and the desktop app is not touched. Commands run through the Bash tool; browser checks through the Playwright MCP server (`browser_navigate`, `browser_evaluate`, `browser_click`, `browser_resize`, `browser_take_screenshot`, `browser_snapshot`) against `bun dev:web` on port 5090 with `PUBLIC_ASSET_BASE_URL` unset (check `apps/web/.env`), so every avatar is the fallback tile.

| # | Check | How (MCP) | Pass when |
| --- | --- | --- | --- |
| A1 | Unit tests | Bash: `bun --filter web test src/components/__tests__/EndingAvatar.test.ts src/components/__tests__/EndingGallery.test.ts src/components/__tests__/ReaderShell.test.ts src/lib/__tests__/ending-gallery.test.ts src/lib/__tests__/reader-manager.test.ts` and `bun --filter @aquila/stories test src/__tests__/translations.test.ts` | Exit 0, no skipped new tests |
| A2 | Automated E2E | Bash: `bun --filter e2e test:e2e tests/endings.spec.ts tests/story-map.spec.ts` | Exit 0 on every configured project (desktop and the Pixel 5 / iPhone 12 projects) |
| A3 | Build, bundle guards, lint | Bash: `bun lint` and `bun --filter web build` (runs `assert-story-chunks.ts` and `assert-auth-bundle.ts`) | Exit 0 |
| A4 | Visual parity, desktop, first reach | Playwright MCP: `browser_resize` 1440×900; `browser_navigate` `/en/stories`, `browser_evaluate` `localStorage.clear()`; navigate to `/en/reader?story=elevator_game&scene=b1a_act4&dialogue=<N-1>`; click Continue, then Complete; `browser_take_screenshot` of the dialog | Compared with mockup 4 (right panel): story title, then the square avatar tile (story icon on its accent gradient, as mockup 5 "avatar not there yet"), kind "ACT 4", serif name "Ground Floor", NEW pill beside "Ending 1 of 2 found", "End of story!", then View all endings (white, star icon), Story map, Read this ending again, Back to stories, in that order, centered in one card |
| A5 | Later reach | After A4, click Read this ending again, read to the last line (click Continue until Complete shows), click Complete and screenshot; then close the dialog and reload the page with `browser_evaluate` `location.reload()` (the URL is now at the last line, `dialogue=<N>`); click Complete only; screenshot | Both screenshots identical to A4 except no NEW pill, with the count unchanged |
| A6 | Phone layout | `browser_resize` 390×844, repeat A4, screenshot; `browser_evaluate` `document.documentElement.scrollWidth <= innerWidth`. Then `browser_resize` 740×360, reopen the dialog, screenshot at the overlay's `scrollTop = 0`, scroll it to the bottom, screenshot again | Same element order as A4, avatar smaller (88 px), no horizontal overflow. At 740×360 the first screenshot shows the close button and story title (nothing clipped above), and the second shows Back to stories |
| A7 | zh and ja | Repeat A4 at `/zh/reader?…` and `/ja/reader?…` (clear storage first), screenshot each | Names 一樓 / 一階, the pill reads 新 / 新着, and the kind, count, End of story! and all four button labels are in that language; no English text in the dialog |
| A8 | View all endings | From A4, `browser_click` View all endings; `browser_snapshot` | URL `/en/endings?story=elevator_game`; The Elevator Game is selected; the Ground Floor card is found |
| A9 | Unlisted ending unchanged | `browser_navigate` `/en/reader?story=train_adventure&scene=b1b_b2b_b3a_act30&dialogue=<last>`, Complete, screenshot | Dialog reads "Ending Act 30" and "End of story!" with the three original buttons; no avatar, no count, no View all endings |
| A10 | Gallery unchanged | Seed progress as `seedSignedOutProgress` in `endings.spec.ts` does, `browser_navigate` `/en/endings?story=train_adventure`, screenshot | Found cards still show the fallback tile at 88 px desktop (68 px phone), matching mockup 5 and the pre-change gallery |
| A11 | Unsaved shared replay | Clear storage, `browser_navigate` `/en/replay?story=elevator_game&scene=b1a_act4&dialogue=<N>&replay=1`, click Complete, screenshot | The listed dialog opens without NEW or a found count, and local storage has no progress write |

No acceptance item needs a person: every check above is a command exit code, a DOM assertion or a screenshot compared by the agent against the attached mockups.
