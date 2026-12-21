# HPA-1127 — Reader ending screen: implementation plan
Implementation checklist · 2026-12-21 · **one draft PR**

**Issue:** [HPA-1127 Show avatar, name and progress on the reader ending screen](https://linear.app/cwchanap/issue/HPA-1127/show-avatar-name-and-progress-on-the-reader-ending-screen)
**Design:** [HPA-1127 design specification](../specs/2026-12-21-hpa-1127-reader-ending-screen-design.md). Read "Notes on the ticket" first: four unfinished routes, the avatar is extracted (not reused as-is), no summaries exist yet, and what "n" counts.
**UI reference:** the ticket's mockup 4 (right panel, reader ending screen) and mockup 5 ("Found, avatar not there yet" tile, which is what every ending shows until HPA-1123/HPA-1125 ship art).
**Delivery rule:** everything below lands in this one PR. No data, API, schema, DVC or asset changes.

## Work sequence

### 1. Extract `EndingAvatar.svelte`

- [ ] Create `apps/web/src/components/EndingAvatar.svelte` from the avatar block in `EndingGallery.svelte` (the `{#if avatarUrl && !failedAvatars.has(avatarUrl)}` `<img>` / fallback `<span>`):
  - Props: `avatarUrl: string | undefined`, `storyId: string`, `accent: StoryAccent`, `class: string` (size + radius), `iconClass: string`.
  - `let failedUrl = $state<string | null>(null)`; show the `<img>` while `avatarUrl && failedUrl !== avatarUrl`; `onerror={() => (failedUrl = avatarUrl)}`.
  - Keep `data-testid="ending-avatar-img"` / `"ending-avatar-fallback"`, `alt=""`, `width`/`height` 256, `loading="lazy"`, `decoding="async"`.
- [ ] In `EndingGallery.svelte`, render `<EndingAvatar>` with the gallery's current size classes (`h-[4.25rem] w-[4.25rem] rounded-xl … sm:h-[5.5rem] sm:w-[5.5rem]`, icon `h-7 w-7 sm:h-9 sm:w-9`). Delete `failedAvatars`, its comment and the `SvelteSet` import if unused.
- [ ] `apps/web/src/components/__tests__/EndingAvatar.test.ts`: fallback when `avatarUrl` is undefined; `<img>` when set; after an `error` event the fallback shows; rerendering with a different URL shows the `<img>` again.
- [ ] `EndingGallery.test.ts` passes unchanged.

### 2. Model: `foundEndingSlot` and `buildEndingScreen`

- [ ] In `apps/web/src/lib/ending-gallery.ts`, move the found-slot object out of `buildStory` into exported `foundEndingSlot(storyId, ending, n, locale, t, assetBaseUrl): FoundEndingSlot`; `buildStory` calls it.
- [ ] Add exported `EndingScreenModel` (`ending`, `accent`, `found`, `total`) and `buildEndingScreen(entry, sceneId, progress, locale, t, { assetBaseUrl } = {})` exactly as in the design, section 2 (`null` when unlisted or no entry; `found` counts the current scene even with `progress === null`).
- [ ] `apps/web/src/lib/__tests__/ending-gallery.test.ts`, using the real `STORY_CATALOG`:
  - `elevator_game` + `b1a_act4` with no progress → name "Ground Floor" (en), kind "Act 4", the entry's `accent`, `found 1`, `total 2`, `avatarUrl` `<base>vn/endings/elevator_game/b1a_act4.webp` when a base is passed, undefined without.
  - Same scene with progress `endings: ['b1b_act4', 'b1a_act4']` → `found 2`; an unlisted id in `endings` (e.g. `act1`) does not count.
  - zh → 一樓, ja → 一階.
  - `train_adventure` + `b1b_b2b_b3a_act30` → `null`; unknown entry → `null`.
  - `buildEndingGallery` output is unchanged (existing tests).

### 3. NEW flag on `readerState`

- [ ] `apps/web/src/lib/reader-state.svelte.ts`: add `newEnding: { storyId: string; sceneId: string } | null = $state(null)` with a comment (transient, never serialized, set by `ReaderManager.recordStoryProgress`), and clear it in `reset()`.
- [ ] `apps/web/src/lib/reader-manager.ts`, `recordStoryProgress()`: just before `this.storyProgress.record(position)`, read `const before = this.storyProgress.get(position.storyId)`; inside the success branch, when `position.atEnding && !before?.endings.includes(position.sceneId)`, set `readerState.newEnding = { storyId: position.storyId, sceneId: position.sceneId }`.
- [ ] `apps/web/src/lib/__tests__/reader-manager.test.ts` (reuse the existing ending/`atEnding` fixtures near the `endings: ['act2']` cases):
  - Advancing to the last line of a terminal scene with no saved ending sets `newEnding`.
  - A stored record that already lists the ending leaves `newEnding` null after restore and after advancing onto it again.
  - Replay mode (`replay=1`) never sets it.
  - A failed `record()` (storage throws) leaves it null.
  - `readerState.reset()` clears it.

### 4. Translations

- [ ] Add `reader.viewAllEndings`, `reader.endingFoundCount` and `reader.newEnding` to `packages/stories/src/translations/en.json`, `zh.json` and `ja.json` with the strings in the design's table. Run `bun --filter @aquila/stories test src/__tests__/translations.test.ts`.
- [ ] Update the hand-written translation fixture in `ReaderShell.test.ts` (the `reader` block near `closeEnding: 'Close ending'`) with the three keys.

### 5. The ending dialog in `ReaderShell.svelte`

- [ ] Imports: `buildEndingScreen` from `@/lib/ending-gallery`, `EndingAvatar`, `STORY_ACCENTS` from `@/lib/story-presentation`, and `Star` from `lucide-svelte`.
- [ ] State near `endingTitle` (around line 791):
  - `let endingProgress = $state<StoryProgress | null>(null);`
  - `$effect.pre(() => { if (endingOpen) endingProgress = untrack(() => getCurrentStoryProgressSnapshot()); });`
  - `let endingScreen = $derived(endingOpen ? buildEndingScreen(getCatalogEntry(storyId), currentSceneId, endingProgress, locale, t) : null);`
  - `let endingIsNew = $derived(readerState.newEnding?.storyId === storyId && readerState.newEnding?.sceneId === currentSceneId);`
- [ ] In the `{#if endingOpen}` block (around line 1967), keep the container, backdrop, close button and focus trap. Inside the dialog, branch on `endingScreen`:
  - **Listed ending** (mockup 4, top to bottom): story title; `EndingAvatar` (`mx-auto mt-2 h-[5.5rem] w-[5.5rem] rounded-3xl sm:h-28 sm:w-28`, icon `h-9 w-9 sm:h-12 sm:w-12`); kind (`text-xs font-medium uppercase tracking-[0.16em]` + `STORY_ACCENTS[endingScreen.accent].text`); `<h1 id="reader-ending-title" bind:this={endingTitleElement} tabindex="-1">` with the ending name (serif, as today); summary `<p>` only when present; a row with the NEW pill (`data-testid="reader-ending-new"`, amber background, dark text, uppercase) when `endingIsNew` and `fill(t.reader.endingFoundCount, { found, total })` (`data-testid="reader-ending-count"`); "End of story!"; then the buttons.
  - Buttons: first `<a href="/{locale}/endings?story={storyId}">` styled as a white primary pill (`bg-white text-blue-900`, `min-h-12`, full width, `Star` icon, text `t.reader.viewAllEndings`), followed by the existing three `Button`s unchanged.
  - **Unlisted ending:** the current markup, unchanged.
  - Format the count with `fill` from `@/lib/story-select`; do not add a new helper.
- [ ] `apps/web/src/components/__tests__/ReaderShell.test.ts` (next to "opens an ending panel from Complete in %s mode"):
  - Listed ending: `storyId = 'elevator_game'`, a flow where `b1a_act4` is terminal, `currentSceneId = 'b1a_act4'`, snapshot `endings: ['b1a_act4']`, `readerState.newEnding = { storyId: 'elevator_game', sceneId: 'b1a_act4' }` → dialog named "Ground Floor", contains "Act 4", "Ending 1 of 2 found", the NEW pill, `ending-avatar-fallback`, the "End of story!" text, and a "View all endings" link to `/en/endings?story=elevator_game`; the three existing buttons still work (Read this ending again calls `onNavigate('b1a_act4', 'start')`).
  - Same with `newEnding` null → no `reader-ending-new`.
  - Same with `newEnding` for another scene or story → no NEW.
  - Existing unlisted case (`b1a_act3`, "Ending Act 3") additionally asserts there is no "View all endings" link and no avatar.
  - Run in desktop, mobile and visual modes as the existing `it.each` does.

### 6. E2E

- [ ] `packages/e2e/tests/story-map.spec.ts`, "completes an ending, remembers it in the catalogue, and resumes in … mode": the dialog is now `getByRole('dialog', { name: 'Ground Floor' })`. Assert `reader-ending-new` is visible on the first Complete and hidden after the `page.goto(readerUrl('b1a_act4', endingDialogue.length))` revisit; assert "Ending 1 of 2 found" both times.
- [ ] `packages/e2e/tests/endings.spec.ts`, new `test.describe('Reader ending screen')` (signed out, reusing `seedProgress`):
  - **First and later reach, in en, zh and ja** (loop like `LOCALE_CASES`): `page.goto('/<locale>/reader?story=elevator_game&scene=b1a_act4&dialogue=<N-1>')` where N is the line count of the generated `elevatorGame/scenes/en/b1a_act4` scene; advance with the localized Continue / Tap to continue, then Complete (button names from `getTranslations(locale).reader`). Expect the dialog named Ground Floor / 一樓 / 一階, the kind, `ending-avatar-fallback`, `reader-ending-new` visible and the localized count for 1 of 2. Then `page.reload()`, Complete again: same name and count, `reader-ending-new` hidden.
  - **Count with earlier progress:** seed `elevator_game` with `endings: ['b1b_act4']`, reach `b1a_act4` → "Ending 2 of 2 found" with NEW.
  - **View all endings:** click it → URL `/<locale>/endings?story=elevator_game`, the Ground Floor card is found (`ending-card-found`).
  - **Unlisted route unchanged:** seed nothing, open `train_adventure` at the last line of `b1b_b2b_b3a_act30`, Complete → dialog named "Ending Act 30", "End of story!" visible, no "View all endings" link, no `ending-avatar-fallback` inside the dialog.
  - **Phone layout:** on mobile projects, `expectNoHorizontalOverflow(page)` with the dialog open, and the Back to stories button is reachable by scrolling the overlay.

### 7. Verify and open for review

- [ ] `bun --filter web test`, `bun --filter @aquila/stories test`, `bun lint`, `bun --filter web build`.
- [ ] `bun --filter e2e test:e2e tests/endings.spec.ts tests/story-map.spec.ts`.
- [ ] Run the MCP acceptance checks below and attach the screenshots to the PR.
- [ ] Update the PR body: what changed, the "n counts found endings" decision, and the screenshots.

## E2E acceptance criteria (agent-run via MCP)

All checks run on the web app only: the change is shared reader UI, and the desktop app is not touched. Commands run through the Bash tool; browser checks through the Playwright MCP server (`browser_navigate`, `browser_evaluate`, `browser_click`, `browser_resize`, `browser_take_screenshot`, `browser_snapshot`) against `bun dev:web` on port 5090 with `PUBLIC_ASSET_BASE_URL` unset, so every avatar is the fallback tile.

| # | Check | How (MCP) | Pass when |
| --- | --- | --- | --- |
| A1 | Unit tests | Bash: `bun --filter web test src/components/__tests__/EndingAvatar.test.ts src/components/__tests__/EndingGallery.test.ts src/components/__tests__/ReaderShell.test.ts src/lib/__tests__/ending-gallery.test.ts src/lib/__tests__/reader-manager.test.ts` and `bun --filter @aquila/stories test src/__tests__/translations.test.ts` | Exit 0, no skipped new tests |
| A2 | Automated E2E | Bash: `bun --filter e2e test:e2e tests/endings.spec.ts tests/story-map.spec.ts` | Exit 0 on every configured project (desktop and the Pixel 5 / iPhone 12 projects) |
| A3 | Build, bundle guards, lint | Bash: `bun lint` and `bun --filter web build` (runs `assert-story-chunks.ts` and `assert-auth-bundle.ts`) | Exit 0 |
| A4 | Visual parity, desktop, first reach | Playwright MCP: `browser_resize` 1440×900; `browser_navigate` `/en/stories`, `browser_evaluate` `localStorage.clear()`; navigate to `/en/reader?story=elevator_game&scene=b1a_act4&dialogue=<N-1>`; click Continue, then Complete; `browser_take_screenshot` of the dialog | Compared with mockup 4 (right panel): story title, then the square avatar tile (story icon on its accent gradient, as mockup 5 "avatar not there yet"), kind "ACT 4", serif name "Ground Floor", NEW pill beside "Ending 1 of 2 found", "End of story!", then View all endings (white, star icon), Story map, Read this ending again, Back to stories, in that order, centered in one card |
| A5 | Later reach | Same page: `browser_navigate` to the same URL (reload), Continue, Complete, screenshot | Identical to A4 except no NEW pill |
| A6 | Phone layout | `browser_resize` 390×844, repeat A4, screenshot; `browser_evaluate` `document.documentElement.scrollWidth <= innerWidth` | Same element order as A4, avatar smaller (88 px), no horizontal overflow, every button visible after scrolling the overlay |
| A7 | zh and ja | Repeat A4 at `/zh/reader?…` and `/ja/reader?…` (clear storage first), screenshot each | Names 一樓 / 一階, and the kind, count, NEW, End of story! and all four button labels in that language; no English text in the dialog |
| A8 | View all endings | From A4, `browser_click` View all endings; `browser_snapshot` | URL `/en/endings?story=elevator_game`; The Elevator Game is selected; the Ground Floor card is found |
| A9 | Unlisted ending unchanged | `browser_navigate` `/en/reader?story=train_adventure&scene=b1b_b2b_b3a_act30&dialogue=<last>`, Complete, screenshot | Dialog reads "Ending Act 30" and "End of story!" with the three original buttons; no avatar, no count, no View all endings |
| A10 | Gallery unchanged | Seed progress as `seedSignedOutProgress` in `endings.spec.ts` does, `browser_navigate` `/en/endings?story=train_adventure`, screenshot | Found cards still show the fallback tile at 88 px desktop (68 px phone), matching mockup 5 and the pre-change gallery |

No acceptance item needs a person: every check above is a command exit code, a DOM assertion or a screenshot compared by the agent against the attached mockups.
