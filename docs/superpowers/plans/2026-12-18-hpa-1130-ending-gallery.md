# HPA-1130 — Ending gallery: implementation plan
Implementation checklist · 2026-12-18 · **one draft PR**

**Issue:** [HPA-1130 Add ending gallery page with avatars](https://linear.app/cwchanap/issue/HPA-1130/add-ending-gallery-page-with-avatars)
**Design:** [HPA-1130 design specification](../specs/2026-12-18-hpa-1130-ending-gallery-design.md). Read its "Two corrections to the ticket" first: there are 39 endings (The Platform has 26), and avatars are tracked in DVC.
**UI reference:** the ticket's mockups 1–5 and the interactive HTML mockup (`?art=0` is the launch state).
**Delivery rule:** every implementation commit goes into this same draft PR. Avatar PNGs (HPA-1123, HPA-1125) and summary text (HPA-1126) are not part of it.

## Work sequence

### 1. Compiler: parse, check and emit the ending list

- [ ] **Parser.** In `packages/stories/src/compiler/parse-notes.ts`, add `## ending:<scene id>` sections (id checked with the existing `CHARACTER_ID_RE`) with the fields `title:` and `summary:`, plus their line numbers. Add `ParsedNotes.endings`. Do not add `getEndingById`, because nothing would call it. A duplicate section, a duplicate field or any other line inside an ending section fails with `file:line`, as the mystery branch does. Cover it in `compiler/__tests__/parse-notes.test.ts`.
- [ ] **Read the notes files once.** In `compiler/build-notes.ts`, replace the three `readNotesFile` calls inside `compileStoryNotes` with `readStoryNotesFiles(rawDir): { zh?, en?, ja? }`. `compile.ts` calls it once per story and passes the result to `compileStoryNotes` and to `compileStoryEndings`. Move the "en or ja exists without zh" check into `readStoryNotesFiles`, so both compilers get it.
- [ ] **Keep `StoryIR.notes` absent for ending-only notes.** `compileStoryNotes` runs all of its existing checks, then returns `undefined` at the very end when zh declares no characters and no mysteries. Do not return early: that would skip the narrator, orphan and unlock-marker checks. In `notes.test.ts`:
  - A story whose zh notes hold only an ending section gives `notes === undefined`.
  - Add ending-only zh variants of "rejects orphan mirror characters and facts" and of the orphan mystery case: an en-only `## emi` still fails with `notes/en.md:1: orphan character "emi"`, and an en-only `## mystery:b` with `notes/en.md:1: orphan mystery "b"`.
  - An unlock marker in the acts of an ending-only story still fails.
- [ ] **`compileStoryEndings`.** Add `compileStoryEndings(files, scenes): StoryEnding[]` in `build-notes.ts`, reusing `textWithFallback`. It enforces these rules:
  - zh `title` is required.
  - An en or ja section must name an id that zh declares (`orphan ending "<id>"; add it to notes/zh.md first`).
  - An en or ja `summary:` without a zh summary fails with `notes/<locale>.md:<line>: summary can only be declared in zh.md`.
  - The id must be a scene whose `next === null`. Otherwise it fails with `notes/zh.md:<line>: ending "<id>" is not a terminal scene`.
  - en and ja fall back to zh for `title` and `summary`.
  - The output keeps the zh section order.

  Test it in `compiler/__tests__/notes.test.ts` (it builds temporary raw stories). Cover a non-terminal id, an unknown id, an orphan en section, a mirror-only summary, the fallback, the order, and a story without notes files (which returns `[]`).
- [ ] **Types and emit.**
  - `story-stats.ts`: add `StoryEnding`. Remove `StoryStats.endings` and rename `endingSceneIds` to `terminalSceneIds`.
  - `stats.ts`: emit the new name.
  - `ir.ts`: add `StoryIR.endings?`.
  - `compile.ts`: read the notes files once and set `story.notes` and `story.endings`.
  - `emit.ts`: write `export const <name>Endings` into the generated `stats.ts`.
  - Update `stats.test.ts` and `emit.test.ts`.
- [ ] **Catalog.** In `packages/stories/src/catalog.ts`, import `<name>Endings` and add `endings` to every `StoryCatalogEntry`. In `__tests__/catalog.test.ts`, assert these counts:
  - The Platform 26, The Seventh Mirror 1, Don't Save Me Before Midnight 1.
  - The Elevator Game 2, The Demon Lord Is Hiring 3, The 3 A.M. Laundromat 2, Day 4,012 2, One Pot Before Dawn 2.
  - 39 in total, and every listed id is in `stats.terminalSceneIds`.
- [ ] **Leftovers.** Search the repo, including `apps/desktop` and every test, for `endingSceneIds` and `stats.endings`, and update each match.

### 2. Seed the 39 entries

- [ ] **The Platform:** append 26 `## ending:` sections to `raw/trainAdventure/notes/zh.md`, and add the matching `en.md` and `ja.md` sections.
- [ ] **The other seven stories:** create `raw/<story>/notes/{zh,en,ja}.md` that hold only ending sections. Confirm that `hasStoryNotes` stays false for them.
- [ ] **zh titles:** copy each from the spec appendix (the scene heading after the colon).
- [ ] **en and ja titles:** use the existing headings. For a missing name, draft it with the Platform glossary (`raw/trainAdventure/docs/translation-glossary.md`), following the `translating-stories` skill. List every drafted name in the PR body for Hapadona.
- [ ] Run `bun compile:stories` and check that it passes.

### 3. One count everywhere

- [ ] **`story-select.ts`.**
  - Add `foundEndingIds(entry, progress)`: the listed ids, in order, that are in `progress.endings`.
  - In `buildCard`, set `endingsTotal = entry.endings.length` and `endingsFound = foundEndingIds(…).length`.
  - Split the old `finished`:
    - **At a terminal scene:** `progress.finished` and the saved scene is in `stats.terminalSceneIds`. This picks only the action: Read again, not Continue.
    - **Finished:** at a terminal scene that is also on the ending list. This drives the "Finished · x of y" status and `fraction = 1`, and is exposed as a new `StoryCardModel.finished`.

    A stop only at act 30 shows "In progress" with Read again.
  - `lengthLabel` uses `entry.endings.length`.
- [ ] **`progress-summary.ts`.** Count a story as finished when `card.endingsFound > 0 || card.finished`, replacing `card.action === 'readAgain'`.
- [ ] **Unit tests.** Give the hand-built catalog entries `endings` in `story-select.test.ts`, `progress-summary.test.ts` and `MyProgress.test.ts`. `story-map.test.ts` needs nothing: it only iterates `STORY_CATALOG`, and its `stats.endings` is the story map's own stat. Add these cases:
  - Platform progress with act 30 plus one listed ending counts 1 of 26.
  - Progress whose only stop is act 30 (`finished: true`, `endings: [act30]`) gives the action `readAgain`, the status "In progress", `finished: false`, Finished 0 on My Progress, and 0 endings found.
  - A finished flag at a listed ending with `endings` trimmed to `[]` still counts as finished.
- [ ] **E2E expectations that move.** In `packages/e2e/tests/my-progress.spec.ts`, line 181 changes from `'/ 43'` to `'/ 39'`, and line 409 changes from `'Finished · 1 of 30 endings'` to `'Finished · 1 of 26 endings'`. That test reaches the branch 8a epilogue, which is on the list. Search the other specs for `43` and `of 30` too.

### 4. The gallery page

- [ ] **Translations.** Add an `endings.*` block (title, heading, tagline, blurb, sagas, quick reads, story found line with CLDR `one`/`other` forms, ending slot, "???", open story, rail and chip labels) and `progress.viewAll`, in `packages/stories/src/translations/en.json`, `zh.json` and `ja.json`. Reuse `stories.readAgain`, `stories.start`, `stories.allEndingsFound`, `progress.endingsFoundLabel`, `progress.formatSaga` and `progress.formatShort`.
- [ ] **Model.** Add `apps/web/src/lib/ending-gallery.ts` with `buildEndingGallery(cards, locale, t, { assetBaseUrl })`, as the spec section "The gallery page" describes. Page totals come from `summarizeProgress(cards)`, and per-story counts from `card.endingsFound` and `card.endingsTotal`. Do not sum them again. It also covers slots, kind through `actLabel(extractActName(id), t)`, the avatar URL through `assetHostUrl(path, assetBaseUrl)`, the Read again link through `readerHref` with `{ replay: true }`, the rail order and `pickSelectedStory(gallery, storyId)`, whose most-recent fallback is `startedStoryCards(cards)[0]`. Test it in `lib/__tests__/ending-gallery.test.ts`, passing `assetBaseUrl` rather than stubbing the environment:
  - found and locked slots, and that an unlisted terminal scene is ignored
  - kind in en, zh and ja, including an `actFinal` id (Final, 最終章, 最終幕), which the e2e seed does not reach
  - `avatarUrl` is undefined without a base and is `<base>vn/endings/<story>/<id>.webp` with one, distinct for `elevator_game/b1a_act4` and `day_4012/b1a_act4`
  - the href format
  - the selection fallbacks
- [ ] **View.** Add `apps/web/src/components/EndingGallery.svelte`, built on `StoryProgressView`. It renders the summary bar, the desktop rail and the phone chip row, the story header, the complete banner, Start reading, a two-column grid on desktop and one column on phones, the avatar `<img>` with the icon-on-gradient fallback, and the shared lock tile. Failed avatars go in a `SvelteSet` keyed by `avatarUrl`. When `view.localReadFailed`, show the My Progress read-error notice in place of the gallery. Use `data-testid` hooks: `endings-summary`, `endings-rail`, `endings-chips`, `ending-card-found`, `ending-card-locked`, `ending-avatar-img`, `ending-avatar-fallback`, `read-error`. Test it in `components/__tests__/EndingGallery.test.ts`:
  - the locked DOM contains no name
  - an image error falls back to the icon tile, and one story's failed `b1a_act4` avatar does not hide another story's `b1a_act4`
  - `localReadFailed` shows `read-error` and no "0 / 39"
  - an empty summary hides its line
  - the banner and Start reading appear in their states
  - with mocked `authClient`, signed in syncs through `/api/progress` and renders the merged progress, and signed out makes no `/api/progress` call
- [ ] **Route.** Add `apps/web/src/pages/[locale]/endings.astro`, modeled on `notes.astro` (`OceanPageShell`, `backHref` set to `/${locale}/progress`, `?story=`). Add `apps/web/src/pages/[locale]/replay.astro` as a thin reuse of the reader page; `readerHref` uses that path only with `{ replay: true }`, and reader URL sync keeps the pathname after replay exits, so replay-derived history entries do not resolve at all on a rollback target from before this feature. Do not edit the generated zh and ja proxy pages.
- [ ] **Chunk guard.** Add `'EndingGallery.svelte'` to the component list in `apps/web/scripts/assert-story-chunks.ts`, beside `NotesPage.svelte` and `MyProgress.svelte`. `bun --filter web build` runs it. Import from `@aquila/stories/catalog` and `@aquila/stories/translations` and use `import type` from the root, so the guard passes.
- [ ] **Entry point.** On My Progress, wrap the `count-endings` tile in a link to `/${locale}/endings` with "View all ›", and extend `MyProgress.test.ts`.

### 5. Publish avatars through media sync

- [ ] **Collector.** In `packages/infra-cloudflare/src/media-sync.ts`, add `collectEndingObjects(mediaRoot, endingsByStory: Map<storyId, Set<endingId>>)`. `<story>/endings/<id>.png` becomes `vn/endings/<story>/<id>.webp` (256 × 256 cover crop, WebP quality 85, `COVER_CACHE`, `immutable: false`). It accepts a story with no folder and no pointer. It fails on:
  - an `endings/` folder for a story not in the map
  - a `.png` whose name is not in that story's set
  - a tracked `endings.dvc` that was not pulled (with the `dvc pull` hint)
  - a pulled folder with no `.png`
  - any entry other than lowercase `.png` files and `.gitignore`

  `runMediaSync` builds the map from `STORY_CATALOG` (`@aquila/stories/catalog`). Change the `media:sync` script to `bun --filter @aquila/stories compile --quiet && bun src/media-sync.ts`, so the catalog is current.

  In `__tests__/media-sync.test.ts`, use temporary folders, an injected map and a generated PNG. Assert the key, the content type and 256 × 256 WebP metadata from `sharp`. Assert an empty result for a missing folder. Assert these errors, including `b1b_b2b_b3a_act30.png` (an unlisted terminal scene) and a typo id.
- [ ] **Workflow.** In `.github/workflows/media-sync.yml`, add `packages/assets/media/*/endings.dvc` and `packages/assets/media/*/endings/**` to the `push` and `pull_request` path filters. The full-sync mode regex also treats `packages/stories/raw/*/notes/`, `packages/stories/src/compiler/` and `packages/stories/src/catalog.ts` as media inputs because they determine the valid ending ids. Pull `packages/assets/media/*/endings.dvc` with the cover targets (skipped in check-only runs, like covers). After the pull, fail an endings pointer whose folder has no `.png`, next to the `cover.png` check. Zero endings pointers must not fail. Pull requests compare the base and PR voice DVC directory manifests, reject a changed hash at an existing `.mp3` path, and read the public production object at the published key of each take absent from the base so a pruned take cannot return with different bytes, then validate with `media:sync --validate-only` and no R2 release credentials, so PR-controlled compiler and catalog code never runs with R2 authority; only pushes to `main` and manual dispatches reach R2.

  A manual dispatch skips "Choose the sync mode", so it cannot catch a missing regex branch, which would send the first avatar push to check-only and skip the upload. Extend `packages/infra-cloudflare/src/__tests__/workflow-routing.test.ts`:
  - **Sync mode:** add `packages/assets/media/day_4012/endings.dvc` to the "syncs when voice or cover media changed with the inputs" loop, and add a case whose diff is **only** that pointer. Both expect `checkOnly === false`.
  - **Path filters:** assert that both filters list `packages/assets/media/*/endings.dvc` and `packages/assets/media/*/endings/**`, beside the existing `covers.dvc` assertion.
  - **Hydration, with the fake DVC fixture:** add an endings pointer and its PNG to the `story()` tree, and assert it appears in the `pull` and `status --json` target lists. Assert that a check-only run does not pull it. Assert that a pulled endings folder with no `.png` fails before the upload.
  - **Voice immutability:** with fake DVC manifests and a fake public-CDN `curl`, assert a changed existing take and a reintroduced take whose published bytes differ both fail, while an identical published take, a take absent from the published ledger and an index-only edit pass.
- [ ] **Docs.** In `CLAUDE.md`, under Generated Asset Delivery, "Covers and voice": add `packages/assets/media/<story>/endings/<id>.png` → `vn/endings/<story>/<id>.webp`.

### 6. Committed end-to-end tests

- [ ] **Spec file.** Add `packages/e2e/tests/endings.spec.ts`. Seed signed-out `localStorage` progress the same way `my-progress.spec.ts` does:
  - train_adventure with `finished: true` and `sceneId: 'b1b_b2c_actEpilogue'`, a listed ending. `buildCard` prints "Finished · x of y" only at a finished, listed ending, so this seed is required. Its endings are `b1a_b2a_b3a_b4a_act48`, `b1b_b2c_actEpilogue` and the unlisted `b1b_b2b_b3a_act30`.
  - demon_lord_is_hiring with all 3 endings
  - one more test with only act 30 for train_adventure (`finished: true`, `sceneId` and `endings` both act 30), for the act-30-only case

  It covers the cases listed under acceptance criteria 2–6. The seeded found endings are Act 48, Epilogue and three Act 3 cards, so no found card shows Final. The locale test therefore opens `?story=train_adventure` and checks the `b1b_b2c_actEpilogue` card, whose name and kind exist in all three languages.
- [ ] **Phone projects.** Add `endings` to the `mobile-chrome` and `mobile-safari` `testMatch` in `packages/e2e/playwright.config.ts`.
- [ ] **CI gates.** Run the existing gates: `bun compile:stories`, `bun lint`, `bun --filter web test:coverage`, `bun --filter @aquila/stories test`, `bun --filter @aquila/infra-cloudflare test`, `bun --filter web build` and `bun test:e2e`.

## End-to-end acceptance criteria (run through MCP)

An agent runs each check through MCP tools (Bash for the committed suites, the Playwright MCP for the browser, and `gh` for the workflow). None needs a person.

1. **The compiler enforces the list.** `bun compile:stories` exits 0. `notes.test.ts` proves these failures and results:
   - Listing a non-terminal scene fails with `notes/zh.md:<line>: ending "<id>" is not a terminal scene`.
   - A mirror-only `summary:` fails with `summary can only be declared in zh.md`.
   - Ending-only notes give `StoryIR.notes === undefined`, and an orphan en character or mystery in an ending-only story still fails with its line.

   `catalog.test.ts` proves the per-story counts and the total of 39.
2. **The counts match across pages.** With the seeded progress, `endings.spec.ts` asserts these values:
   - The story select Platform card reads "Finished · 2 of 26 endings".
   - My Progress reads "5 / 39".
   - The gallery summary reads "5 / 39".
   - The Platform rail item reads "2/26".
   - Demon Lord shows the complete badge and the "All endings found" banner.

   Act 30 is recorded in progress but counts nowhere. A separate seed whose only stop is act 30 shows "In progress" with Read again on the Platform card, Finished 0 and "0 / 39" on My Progress, and "0 / 39" in the gallery.
3. **The cards work.** A found card shows kind and name and has no summary line. A locked card shows "Ending 2" and "???". No locked ending's name in any language appears in the page text. Read again has the href `/en/replay?story=train_adventure&scene=b1a_b2a_b3a_b4a_act48&dialogue=1&replay=1`, and clicking it opens the reader on that scene without overwriting progress; jumping to a different scene clears replay without leaving `/replay`, and persistence resumes. An initial replay link whose scene no longer exists returns to the gallery instead, leaving the previous save untouched. A not-started story shows only locked slots and a Start reading link.
4. **It works in three languages.** `/en/endings?story=train_adventure`, `/zh/endings?story=train_adventure` and `/ja/endings?story=train_adventure` render a localized heading, and the same found card shows the name A New Life / 新的人生 / 新たな人生 with the kind Epilogue / 尾聲 / エピローグ. `ending-gallery.test.ts` covers Final / 最終章 / 最終幕, which the seed does not reach. The My Progress "View all" link opens the gallery in each language.
5. **It works on phones.** The same spec runs on Pixel 5 and iPhone 12. On those, the chip row is visible, the rail is hidden and the grid is one column.
6. **Signed in and signed out read the same progress.** Playwright asserts that a signed-out visit makes no `/api/progress` request. `EndingGallery.test.ts` uses a mocked `authClient` for signed in and checks that the sync request goes out and the merged progress renders. This repeats the HPA-911 approach, because the app has no OAuth browser fixture. MCP runs both suites.
7. **A missing avatar shows the fallback.** The e2e server has no asset host, so `ending-avatar-fallback` (story icon on its accent gradient) renders for every found card. That is the launch state. `EndingGallery.test.ts` proves that an image error with a host falls back for that story only, and that a successful load keeps `ending-avatar-img` at `…/vn/endings/train_adventure/<id>.webp`. It also proves that broken browser storage shows `read-error` instead of "0 / 39".
8. **Media sync publishes only valid avatars.** `media-sync.test.ts` proves the WebP output and that sync refuses an unknown story, an unlisted or misspelled id (including act 30), an unpulled pointer and an empty pulled folder. `workflow-routing.test.ts` proves that a push changing only an `endings.dvc` pointer runs a full sync rather than check-only, that both path filters include it, and that hydration pulls it, skips it in check-only runs and fails on an empty pulled folder. After the PR is pushed, MCP runs `gh workflow run media-sync.yml --ref <branch> -f dry_run=true`, waits with `gh run watch`, and reads the run summary: no `vn/endings/` keys (no avatars yet), zero conflicts, and a green status with zero endings pointers.
9. **The screens match the mockups.** In the Playwright MCP, take screenshots of these states:
   - en desktop at 1512 px wide: compare with mockup 2. Then serve one sample PNG for `**/vn/endings/**` through `page.route`, on a dev server started with `PUBLIC_ASSET_BASE_URL=https://assets.aquila.cwchanap.dev/`, and compare with mockup 1.
   - en phone and zh phone: compare with mockup 3.
   - The My Progress tile: compare with mockup 4.
   - Found, fallback, locked, complete, not started and the rail: compare with mockup 5.

   Attach the screenshots and a short list of differences to the PR. The yellow mockup callouts are not product UI.
10. **Nothing regresses, and the page carries no story text.** MCP runs every gate in step 6 and reports green, including `bun --filter web build`, whose `assert-story-chunks.ts` now checks `EndingGallery.svelte`. CI on the PR is green.
