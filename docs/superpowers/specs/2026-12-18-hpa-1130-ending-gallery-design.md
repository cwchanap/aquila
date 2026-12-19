# HPA-1130 — Ending gallery with avatars
Design specification · 2026-12-18 · stories compiler, web, media sync

**Ticket:** [HPA-1130 Add ending gallery page with avatars](https://linear.app/cwchanap/issue/HPA-1130/add-ending-gallery-page-with-avatars)
**Mockups (attached to the ticket):** interactive HTML (`?art=0` is the launch state), 1 desktop gallery, 2 desktop launch state, 3 phones, 4 entry points, 5 card states. The mockup avatars are stand-in icons, not art direction.
**This ticket blocks:** HPA-1123 and HPA-1125 (avatar art), HPA-1126 (one-line summaries), HPA-1127 (reader ending screen).

## Goal

Players can reach many endings but the app never names them, and the "endings found" count includes routes that are not finished. Add `/[locale]/endings`, an achievement-style list. A found ending shows its avatar, kind, name, summary and a Read again link. A locked ending shows only "Ending n" and "???". Story select, My Progress and the gallery all count one authored list.

## Two corrections to the ticket

Both were checked against `main` on 2026-12-18.

1. **There are 39 real endings, not 38. The Platform has 26, not 25.** The ticket was written on 2026-11-17. On 2026-12-06 (`0dd41b91`), branch 8a got a complete ending: `b1b_b2a_b3b_b4a_b5a_b6b_b7a_b8a_actEpilogue`, titled 「八王子的餐桌與未竟之謎」, which ends 「全劇終」. Act 71 is no longer a terminal scene. The Platform now has 30 terminal scenes, and the unfinished routes are acts **30, 69, 72 and 84**. 43 − 4 = 39. The seed list below includes branch 8a. If Hapadona wants it left out, delete its one section. Nothing else changes.
2. **Avatars are tracked in DVC, not added with `git add`.** Story covers moved to DVC (`covers.dvc`) after the ticket was written, and `.gitignore` now ignores every PNG under `packages/assets/media/`. Avatars follow the covers as they work today: `dvc add packages/assets/media/<story>/endings`, then commit `endings.dvc`. There is no `.gitignore` carve-out.

## Scope

**In scope, one PR:**

- An authored ending list for all 8 stories (39 entries) in the story notes files. The compiler checks it and emits it beside the story stats.
- Story select and My Progress count the list.
- The `/[locale]/endings` page in en, zh and ja, on desktop and phone, signed in and signed out.
- The avatar slot, which falls back to the story icon tile.
- The My Progress "Endings found" tile becomes a link to the page.
- Media sync publishes `endings/<id>.png` as a 256 px WebP, and the Media Sync workflow runs when an `endings.dvc` pointer changes.
- Draft English and Japanese names where no heading exists yet, for Hapadona to approve.

**Non-goals:**

- From the ticket: good/bad/true tags, hints on locked endings, unlock dates, "x% of readers" rarity, ending names on the story map, the "End of story!" screen on unfinished routes, and the reader ending screen (HPA-1127).
- Avatar art (HPA-1123, HPA-1125). This PR adds no PNG files.
- Summary text (HPA-1126). The field exists, but every entry ships without one.
- The story map's "Endings" stat. It still counts the terminal nodes it draws, as the reader still shows "End of story!" on unfinished routes. Aligning those is HPA-1127's work.
- Hiding locked names from the page data. The ticket accepts that they ship.
- A compile check that every terminal scene is listed. Unfinished routes are terminal on purpose.
- Keeping the selected story in the URL. The page reads `?story=` once on load and nothing more.

## Design

### 1. Author the list in the story notes files

Each ending is a `## ending:<scene id>` section in `packages/stories/raw/<story>/notes/{zh,en,ja}.md`. The existing `parseNotesMarkdown` reads it as a third section kind, beside character sections and `## mystery:<id>`. This gives the ticket's "one parser serves both", and it keeps the notes rules: zh declares the structure and order, en and ja only override text, and missing text falls back to zh.

```md
## ending:b1a_b2a_b3a_b4a_act48
title: 新生活的開始
summary: <one line>        (optional; HPA-1126 writes these)
```

- The id is the scene id, checked with the existing `CHARACTER_ID_RE` (`^[A-Za-z0-9_]+$`, which allows mixed case such as `actFinal`). It is also the avatar's file name and R2 key, so never rename a scene once its avatar exists.
- zh requires `title`. en and ja may set `title` and `summary` only for an id that zh declares. A duplicate section, a duplicate field or an unknown line fails, as it does for the other section kinds.
- zh declares `summary`, as it does `known-as` and `answer`. An en or ja `summary:` for an ending with no zh summary fails with `notes/<locale>.md:<line>: summary can only be declared in zh.md`. en and ja fall back to zh for both fields.
- The order of the zh sections is the slot order (Ending 1, 2, …). The seed list follows graph order.
- No `getEndingById`. Nothing would call it (`getMysteryById` has no caller outside tests either).
- Seven stories get new `notes/zh.md`, `en.md` and `ja.md` files that hold only ending sections. This does not turn on the Notes page for them: `hasStoryNotes` reads a hand-registered importer list in `packages/stories/src/async/registry.ts`. Their `StoryIR.notes` also stays absent (see section 2).

### 2. The compiler checks the list and emits it beside the stats

- **Read the notes files once.** `compile.ts` calls `readStoryNotesFiles(rawDir)` in `build-notes.ts` once per story, which returns the parsed `{ zh, en, ja }` notes, and passes the result to both compilers below. Both live in `build-notes.ts`, so they share `textWithFallback`, the "en or ja without zh" check and the orphan-section checks.
- **`compileStoryNotes` keeps its meaning.** It runs every check it runs today, then returns `undefined` at the very end when zh declares no characters and no mysteries. An early return would skip the narrator check, the orphan character, fact, mystery and clue checks on en and ja, and the unlock-marker checks. Seven stories will have zh notes with no characters or mysteries, so a stray `## emi` in their `en.md`, or an unlock marker in their acts, must still fail with its line. So `StoryIR.notes` still means "absent when the story has no notes" (`ir.ts`), even for a story whose notes file holds only endings.
- **`compileStoryEndings`** returns `StoryEnding[]`. When an id is not a scene, or the scene has a next scene, it fails with `[story-compiler] notes/zh.md:<line>: ending "<id>" is not a terminal scene`.
- `StoryEnding` lives in `story-stats.ts`: `{ id: string; title: StoryNoteText; summary?: StoryNoteText }`, where `StoryNoteText` is `{ zh, en, ja }` from `notes-types.ts`.
- `compile.ts` sets `story.endings`. `emit.ts` writes `export const <name>Endings: readonly StoryEnding[]` into the generated `stats.ts`, next to `<name>Stats`.
- `StoryStats` drops `endings` (the count) and renames `endingSceneIds` to `terminalSceneIds`. Terminal scenes still decide whether a saved place is "finished" (the 2026-12-07 fix in `07f1de44`), but they are no longer counted as endings. The rename keeps the two ideas apart, so nobody counts the wrong one again.
- `StoryCatalogEntry` gains `endings: readonly StoryEnding[]`. Every page that counts endings already imports the catalog, so the gallery never loads story text.

### 3. One count everywhere

`story-select.ts` exports `foundEndingIds(entry, progress): string[]`: the listed ids, in list order, that appear in `progress.endings`. `buildCard` uses it, with `endingsTotal = entry.endings.length`, and `lengthLabel` uses `entry.endings.length`. The gallery calls the same `foundEndingIds`.

`buildCard` splits "stopped at a terminal scene" from "finished":

- **At a terminal scene** means `progress.finished` and a saved scene in `stats.terminalSceneIds`. It decides only the action: Read again, never Continue, so a reader at the end of act 30 is not sent back to a dead end.
- **Finished** means at a terminal scene that is also on the ending list. It drives the "Finished · x of y" status and the full bar. It is exposed as a new `StoryCardModel.finished`.

`summarizeProgress` counts a finished story as `card.endingsFound > 0 || card.finished`. That replaces `card.action === 'readAgain'`, which would count act 30. A finished flag at a listed ending still counts after `boundStoryProgressMap` trims `endings`.

So a reader whose only stop is act 30 sees "In progress" and Read again on the saga card. That stop adds nothing to My Progress's Finished count or to the endings found, and nothing contradicts "act 30 counts nowhere". Unit tests in `story-select.test.ts` and `progress-summary.test.ts` pin this.

Storage, the API and the schema do not change. `StoryProgress.endings` already records every terminal scene reached. An unlisted one, such as act 30, simply does not count.

### 4. The gallery page

- **Route:** `pages/[locale]/endings.astro` uses `OceanPageShell` with `backHref` set to `/[locale]/progress`, takes its heading and tagline from new `endings.*` keys, and reads `?story=`. It mounts `EndingGallery.svelte client:load` with `locale`, `authState`, `userId` and `storyId`, as `notes.astro` does. The zh and ja proxy pages are generated by the existing script.
- **Model (`lib/ending-gallery.ts`, pure functions):** `buildEndingGallery(cards, locale, t, { assetBaseUrl })` takes the output of `buildCards(STORY_CATALOG, progress, …)` and returns `{ summary, stories }`. `summary` is `summarizeProgress(cards)`, so the page's "N / 39" is the My Progress number by construction, not a second sum. Each story has `{ card, complete, notStarted, slots }`, and per-story counts come from `card.endingsFound` and `card.endingsTotal`. A slot is either `{ n, locked: true }` or `{ n, locked: false, id, kind, name, summary, avatarUrl, href }`:
  - `kind` is `actLabel(extractActName(id), t)` from `act-navigation.ts` (Final, Epilogue or Act n, localized). The reader already uses it.
  - `name` is `ending.title[locale]` and `summary` is `ending.summary?.[locale]`. Fallbacks are applied at compile time.
  - `avatarUrl` is `assetHostUrl(\`vn/endings/${storyId}/${id}.webp\`, assetBaseUrl)`. `assetHostUrl` already takes an optional base, which defaults to `PUBLIC_ASSET_BASE_URL`, so tests pass a base instead of stubbing the environment. It is undefined when no asset host is configured.
  - `href` is `readerHref(locale, storyId, { sceneId: id, dialogueIndex: 0 }, { replay: true })`, which gives `/[locale]/replay?story=&scene=&dialogue=1&replay=1`. The replay route renders the same reader, but rollback safety comes from the path: a deployment predating this PR has no `/replay` route, so a replay-derived history entry cannot become a writable deep link there. URL sync keeps that pathname even after in-reader navigation clears the replay flag. The replay parameter keeps a gallery reread from overwriting saved progress until the reader navigates into a different scene. If an initial replay link names a scene that no longer exists when the story payload loads, the reader replaces the broken link with `/[locale]/endings?story=[storyId]` rather than canonicalizing to the story start and overwriting the previous save.
  - The rail lists sagas, then quick reads, in catalog order within each group, as in the mockup.
  - The selected story is a valid `?story=`, or else the most recently read story (`startedStoryCards(cards)[0]` from `progress-summary.ts`, the order My Progress uses), or else the first saga.
- **View (`components/EndingGallery.svelte`):**
  - It uses `StoryProgressView`, the same progress lifecycle as My Progress and Notes, so signed-in and signed-out readers see the same saved progress.
  - **Summary bar:** "N / 39", a segmented bar and a short blurb.
  - **Story navigation:** a rail on desktop (`lg` and wider) and a horizontally scrolling chip row on phones.
  - **Story header:** icon, title, "x of y endings found · Saga", and an "Open story" link to `card.href`.
  - **Story states:** an "All endings found" banner when every ending is found. A "Start reading" link to `card.href` when the story is not started.
  - **Grid:** two columns of slots on desktop and one column on phones.
  - **Avatar:** an `<img>` when `avatarUrl` is set and the image has not failed to load. Otherwise, the story icon (`STORY_ICONS`) on its `STORY_ACCENTS[accent].cover` gradient, the same fallback the story select covers use. `onerror` adds the image to a `SvelteSet` keyed by `avatarUrl`, not by the ending id. Four quick reads share the ids `b1a_act4` and `b1b_act4`, so keying by id would let one story's missing avatar hide another's.
  - **Browser storage:** when `view.localReadFailed`, show the same read-error notice as `MyProgress.svelte` (reusing `progress.readErrorTitle` and `progress.readErrorBody`) instead of a misleading "0 / 39".
  - **Locked card:** one shared lock tile, "Ending n" and "???". Its name, kind, summary and art are not in the DOM.
  - **Found card:** the summary line is hidden while the summary is empty.
- **No story text in the bundle:** add `'EndingGallery.svelte'` to the component list in `apps/web/scripts/assert-story-chunks.ts`, beside `NotesPage.svelte` and `MyProgress.svelte`. The web build then fails if the page's client entry ever reaches dialogue, a flow or a notes module, for example through a value import from the `@aquila/stories` root.
- **Entry point:** on My Progress, the `count-endings` tile becomes `<a href="/[locale]/endings">` with "View all ›".
- **Translations:** a new `endings.*` block and `progress.viewAll`, in en, zh and ja. `endings.storyFound` has CLDR `one` and `other` forms so English singularizes a one-ending story; zh and ja use the same text for both categories. Existing keys are reused where the wording matches: `stories.readAgain`, `stories.start`, `stories.allEndingsFound`, `progress.endingsFoundLabel`, `progress.formatSaga` and `progress.formatShort`.

### 5. Avatars on the CDN

- **Source:** `packages/assets/media/<story>/endings/<ending id>.png`, a square 1024 px image, tracked in DVC as `endings.dvc`. This PR adds no avatar files.
- **Media sync:** `collectEndingObjects(mediaRoot, endingsByStory)` in `infra-cloudflare/src/media-sync.ts` sits next to `collectCoverObjects`. It maps each `<id>.png` to `vn/endings/<story>/<id>.webp`, crops it to 256 × 256 with `sharp`, and encodes WebP at quality 85 with `COVER_CACHE` and `immutable: false`, so a redraw replaces the old file. `runMediaSync` calls it with a map built from `STORY_CATALOG`. `@aquila/infra-cloudflare` already depends on `@aquila/stories`. Tests pass their own map.
- **Avatar checks:** these are the contract HPA-1123 and HPA-1125 deliver against, and the page hides a missing image without an error. So sync fails, rather than uploading a key nothing reads, when:
  - an `endings/` folder sits under a story that is not in the catalog
  - a `<id>.png` names an id that is not on that story's ending list (a typo, or an unfinished route such as act 30)
  - a tracked `endings.dvc` has not been pulled (the error gives the `dvc pull` command, as for covers)
  - a pulled `endings/` folder has no `.png`
  - an `endings/` folder holds anything other than lowercase `.png` files and `.gitignore`

  A story with no `endings/` folder and no pointer is normal.
- **Fresh catalog:** the `media:sync` script compiles the stories first (`bun --filter @aquila/stories compile --quiet && bun src/media-sync.ts`), as the `assets` publisher does. The ending list it checks against is then always current.
- **Workflow:** `.github/workflows/media-sync.yml` adds `packages/assets/media/*/endings.dvc` and `packages/assets/media/*/endings/**` to both path filters. The full-sync mode regex also treats `packages/stories/raw/*/notes/`, `packages/stories/src/compiler/` and `packages/stories/src/catalog.ts` as media inputs because they determine the valid ending ids. The job pulls every `*/endings.dvc` beside the covers. After the pull, each endings pointer must hold at least one `.png`, mirroring the `cover.png` check. Zero endings pointers is the launch state and must pass. Covers still require at least one pointer. Pull requests compare the base and PR voice DVC directory manifests, reject a changed hash at an existing `.mp3` path, and read the public production object at the published key of each take absent from the base so a pruned take cannot return with different bytes, then run `media:sync --validate-only` without the R2 release credentials, so PR-controlled compiler and catalog code never executes with R2 authority; only pushes to `main` and manual dispatches reach R2.
- **Docs:** add ending avatars to the "Covers and voice" line in `CLAUDE.md`.

### Trade-offs

- **Notes files, not a separate endings file.** They reuse the parser, the locale fallback and the file layout. The cost is that seven stories gain notes files that hold only endings.
- **The list lives in the catalog, not in a lazy bundle.** Counts stay synchronous on every page. 39 short names in three languages is small, and HPA-1126's summaries add about 39 lines per language.
- **`COVER_CACHE` (one hour, replaceable) rather than content-addressed keys.** This matches covers: a redrawn avatar goes live within an hour without a release pointer.

## Appendix: seed list (39 endings)

Names are the scene's `#` heading after the colon. A dash means no heading exists, so the name is drafted in this PR for Hapadona to approve. Glossary terms come from `raw/trainAdventure/docs/translation-glossary.md`. The Platform's unfinished routes (acts 30, 69, 72 and 84) are not listed.

**The Platform at the End of the World** (`trainAdventure`, 26)

| # | Scene id | zh | en (existing) | ja (existing) |
| --- | --- | --- | --- | --- |
| 1 | `b1a_b2a_b3a_b4a_act48` | 新生活的開始 | — | 新しい暮らしの始まり |
| 2 | `b1a_b2a_b3a_b4b_actFinal` | 永恆的終焉 | — | 永遠の終焉 |
| 3 | `b1a_b2b_b3a_b4a_actFinal` | 終焉之處 | — | 終わりの場所 |
| 4 | `b1a_b2b_b3a_b4b_actEpilogue` | 三個月後 | — | 三か月後 |
| 5 | `b1a_b2b_b3b_b4a_actFinal` | 遺忘的夢 | — | 忘れられた夢 |
| 6 | `b1a_b2b_b3b_b4b_b5a_b6a_actFinal` | 紅色藥丸 | — | — |
| 7 | `b1a_b2b_b3b_b4b_b5a_b6b_actFinal` | 藍色藥丸 | — | — |
| 8 | `b1a_b2b_b3b_b4b_b5a_b6c_actFinal` | 遊戲結束 | — | — |
| 9 | `b1a_b2b_b3b_b4b_b5b_actFinal` | 遺忘之選 | — | — |
| 10 | `b1b_b2a_b3a_actFinal` | 血泊中的句點 | — | 血だまりの句点 |
| 11 | `b1b_b2a_b3b_b4a_b5a_b6a_actFinal` | 遺忘的迴響 | — | 忘れられた残響 |
| 12 | `b1b_b2a_b3b_b4a_b5a_b6b_b7a_b8a_actEpilogue` | 八王子的餐桌與未竟之謎 | — | — |
| 13 | `b1b_b2a_b3b_b4a_b5a_b6b_b7b_actFinal` | 終焉 | — | — |
| 14 | `b1b_b2a_b3b_b4a_b5b_b6a_b7a_b8a_b9a_b10a_b11a_actFinal` | 時間的分岔 | — | — |
| 15 | `b1b_b2a_b3b_b4a_b5b_b6a_b7a_b8a_b9a_b10a_b11b_actEpilogue` | 五年之後 | — | — |
| 16 | `b1b_b2a_b3b_b4a_b5b_b6a_b7a_b8a_b9a_b10b_b11a_actFinal` | 最後的守望者 | — | — |
| 17 | `b1b_b2a_b3b_b4a_b5b_b6a_b7a_b8a_b9b_actFinal` | 錯誤的抉擇 | — | — |
| 18 | `b1b_b2a_b3b_b4a_b5b_b6a_b7b_actFinal` | 詛咒的終結 | — | — |
| 19 | `b1b_b2a_b3b_b4a_b5b_b6b_b7b_actFinal` | 懦夫的結局 | — | — |
| 20 | `b1b_b2a_b3b_b4b_b5a_actEpilogue` | 埋葬的真相 | — | 葬られた真相 |
| 21 | `b1b_b2a_b3b_b4b_b5b_b6a_actFinal` | 致命陷阱 | — | — |
| 22 | `b1b_b2a_b3b_b4b_b5b_b6b_b7a_b8a_actEpilogue` | 歸於平凡 | — | — |
| 23 | `b1b_b2a_b3b_b4b_b5b_b6b_b7a_b8b_actFinal` | 悲劇的結局 | — | — |
| 24 | `b1b_b2a_b3b_b4b_b5b_b6b_b7b_actFinal` | 孤獨的終點 | — | — |
| 25 | `b1b_b2b_b3b_actFinal` | 終結 | — | 終わり |
| 26 | `b1b_b2c_actEpilogue` | 新的人生 | A New Life | 新たな人生 |

**The Seventh Mirror** (`theSeventhMirror`, 1): `ch28_act8`, 七十年, with no en or ja heading.
**Don't Save Me Before Midnight** (`dontSaveMeBeforeMidnight`, 1): `ch8_actEpilogue`, 海上的燈, with no en or ja heading.

**Quick reads** (11). Every name already exists in all three languages.

| Story | Scene id | zh | en | ja |
| --- | --- | --- | --- | --- |
| The Elevator Game | `b1a_act4` | 一樓 | Ground Floor | 一階 |
| The Elevator Game | `b1b_act4` | 回家的人 | The One Who Went Home | 家に帰った人 |
| The Demon Lord Is Hiring | `b1a_act3` | 計畫書第二版 | The Revised Plan | 計画書・第二版 |
| The Demon Lord Is Hiring | `b1b_act3` | 我的志願 | What I Want to Be | 将来の夢 |
| The Demon Lord Is Hiring | `b1c_act3` | 錄取通知 | Letter of Offer | 採用通知 |
| The 3 A.M. Laundromat | `b1a_act4` | 回信 | Writing Back | 返事 |
| The 3 A.M. Laundromat | `b1b_act4` | 留在桌上 | Left on the Table | テーブルに残して |
| Day 4,012 | `b1a_act4` | 熄燈 | Lights Out | 消灯 |
| Day 4,012 | `b1b_act4` | 醒著 | Awake | 目覚めたまま |
| One Pot Before Dawn | `b1a_act4` | 說出口 | Spoken | 口にする |
| One Pot Before Dawn | `b1b_act4` | 一線關 | Threadline Pass | 一線関 |
