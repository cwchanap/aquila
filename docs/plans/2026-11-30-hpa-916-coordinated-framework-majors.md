# HPA-916 — Coordinated Astro and SvelteKit major upgrades

**Status:** Revised design specification and implementation plan following [design review](https://github.com/cwchanap/aquila/pull/184#pullrequestreview-6118548900), 2026-11-30. **One PR:** [#184](https://github.com/cwchanap/aquila/pull/184) contains design, implementation, validation and review fixes. Use separate logical commits, not another implementation PR for this ticket.

- Linear: [HPA-916](https://linear.app/cwchanap/issue/HPA-916/maintenance-coordinate-ignored-astro-and-sveltekit-dependency-majors), child of [HPA-913](https://linear.app/cwchanap/issue/HPA-913/tracking-dependabot-major-upgrade-plan-by-project).
- Baseline: [main at 13a95664](https://github.com/cwchanap/aquila/commit/13a95664c932f095e49fb4c08e2ca85546c090fe) (includes #181). Refresh main before implementation. This revision is documentation only; no candidate install, build, native launch or deployed gate has run yet.

## 1. Problem and scope

The rejected Dependabot PRs upgraded tightly coupled packages individually. Bun can install nested peer copies without making the consuming framework compatible. Migrate two coherent sets (web and desktop) and align their shared Vite build/test dependency. Preserve existing SSR, API/auth, UI, story compiler and chunks, R2 delivery, desktop static SPA and Tauri behavior.

| Historical PR | Failure / hold | Disposition |
| --- | --- | --- |
| [#99](https://github.com/cwchanap/aquila/pull/99) | Vercel 11 requires Astro 7; web remained Astro 5. Major-11 ignore. | Web |
| [#114](https://github.com/cwchanap/aquila/pull/114) | Astro 7.4.7 alone failed at missing `applyPolyfills` export and [Vercel preview](https://vercel.com/cwchanaps-projects/aquila/FjW9MTijks7TfP1R9ZA6mSvde4Ap). Release-specific suppression. | Web |
| [#102](https://github.com/cwchanap/aquila/pull/102) | Kit 3 requires Vite 8 and plugin 7; adapter 3 needs Kit 2. Build & Lint and Desktop Unit Tests failed. Major-3 ignore. | Desktop |
| [#101](https://github.com/cwchanap/aquila/pull/101) | Static adapter 4 requires Kit 3. Major-4 ignore. | Desktop |

The root `.github/dependabot.yml` groups Bun minor/patch updates; it has no explicit ignore entries. Stored ignores are inferred from historical bot responses, not a live export.

## 2. Design decisions

Use stable current patches in the following families. Before editing, verify published `engines`, peers and dependencies via `npm view <pkg>@<target> version engines peerDependencies dependencies --json`. Keep Bun 1.3.1/root lock and Turbo unless a demonstrated blocker requires a change. No overrides, forced install, peer suppression or unrelated major upgrades.

| Owner / dependency | Baseline | Target |
| --- | --- | --- |
| Web Astro | 5.15.5 | 7.x (7.4.13 at review; coherent 6.x step only for debugging) |
| Web Vercel adapter | 8.2.11 | 11.x |
| Web Astro Svelte integration | 7.2.2 | 9.x |
| Web MDX | 4.3.10 | Remove; unused (not configured; review found no MDX files). Confirm with tracked files/reference search in prep, do not enable it. |
| Web direct Svelte Vite plugin (Vitest) | 6.2.1 | 7.x, required (6.2.1 peers only Vite 6/7) |
| Desktop Kit / static adapter | 2.70.4 / 3.0.11 | 3.x / 4.x |
| Desktop Vite / Svelte Vite plugin | 6.4.1 / 5.1.1 | 8.x (>=8.0.12) / 7.x |
| Shared game Vite | 6.4.1 | 8.x; align with both applications |
| Desktop TS / svelte-check | ~5.6.2 / ^4.7.8 | TS 6.x / retain compatible checker |
| Svelte / Vitest / Tailwind Vite plugin | 5.59.2 / 5.1.2 / 4.3.5 | Retain if compatible; lock shows Vitest supports Vite 6.4/7/8 and Tailwind supports Vite 8. |
| Node | CI 22; Vercel project 22.x (read 2026-11-30) | **>=22.23.4 on Node 22** for current Astro 7.4.x (Kit floor alone is 22.17); confirm all selected engines and actual Vercel build/function runtime. |

References: [Astro 6](https://docs.astro.build/en/guides/upgrade-to/v6/), [Astro 7](https://docs.astro.build/en/guides/upgrade-to/v7/), [Kit 3 migration](https://svelte.dev/docs/kit/migrating-to-sveltekit-3), [Vite 8 migration](https://vite.dev/guide/migration.html), [Rolldown preserveModules](https://rolldown.rs/reference/OutputOptions.preserveModules), [Tauri SvelteKit](https://v2.tauri.app/start/frontend/sveltekit/). Kit 3 requires Svelte >=5.57.1, TS6, Vite >=8.0.12, plugin 7. Retain root/web/game TS5.9; desktop has no lint script and checker 4.7.8 accepts TS6 (recheck registry). No general TS/lint migration.

Use one intended Vite major across web, desktop and game after both sets land. Vitest is a shared peer consumer; avoid accidental resolution of an unrelated workspace's Vite. `packages/game/vite.config.ts` uses library mode, external Phaser/stories/assets, `preserveModules`/root and `dist` exports. Preserve JS filenames, declarations and external imports under Rolldown; run game tests/build and desktop consumer build. Do not force a single lock entry if another transitive tool genuinely requires a different compatible version. Intermediate prep commits still use the old stack; check actual resolved peers and build each stage. If the shared Vite bump cannot independently pass while Astro/Kit still use Vite 6, include it in the relevant coherent upgrade commit rather than introduce a broken intermediate commit.

### Web preparation and upgrade

- On Astro 5 first: remove unused MDX; change `storyChunkModulesPlugin` in `apps/web/astro.config.mjs` from shared `configResolved`/`isClientBuild` to checking `this.environment.config.consumer === 'client'` inside `generateBundle`. Validate on Vite 6 before the major; if the old build hook context differs, use the environment-specific implementation in the Astro upgrade commit instead. The emitted `.vite/story-chunk-modules.json` and Vite client manifest must still satisfy existing `scripts/assert-story-chunks.ts`; no weakening/rewriting the assertion. Build is the automated evidence.
- `scripts/vercel-asset-cache-headers.ts`: fail on missing `.vercel/output/config.json` when running on Vercel (`VERCEL=1`; keep local non-Vercel skip). Preserve existing immutable fixture routes and mutable pointer policy. Add focused coverage for missing-output behavior if needed; no extra CDN infrastructure.
- Retain `vite.ssr.external: ['better-auth']` semantics (nested Zod4 vs application Zod3). Verify it applies to the actual Astro server environment; no global Zod upgrade. Preserve server output, manual en/zh/ja routing, Svelte islands, Tailwind, aliases, story compile, zh proxy pages, preview asset-ID and R2 behavior. Fix only real removed APIs/template regressions.
- Add one reusable deployed guest auth assertion before the upgrade (see section 3). The local suite skips the auth-dependent case on 503 and runs Astro dev, so a green local test cannot prove the bundled SSR handler works.

### Desktop preparation and upgrade

- Early baseline: use a clean main-based worktree or first prep commit with original dependency versions; change only `apps/desktop/src-tauri/tauri.conf.json`'s `pnpm dev/build` hooks to `bun run dev/build`. Preserve port 1420 and `frontendDist: '../build'`; verify command cwd. Update README Bun/Node prerequisites. Build game first (exports use dist), then try `bun --filter desktop tauri build` and launch one OS via MCP/GUI automation. Record actual baseline outcome and capture menu/game screenshots. No direct writes to main.
- On Kit 2.70.4: migrate `svelte.config.js` to `sveltekit({...})` in `vite.config.js` (supported since Kit 2.62), move adapter settings to the appropriate plugin options, delete old file; keep adapter fallback `index.html`, precompress false, strict false, asset alias, Tailwind and Tauri dev/HMR/watch settings. Verify sync/check, Vitest and static build before moving on. Switch `src/routes/+error.svelte` from `$app/stores`/`$page` to `$app/state`/`page` (Kit2 supports this).
- On Kit3: change tsconfig to extend `$app/tsconfig` with explicit source/test includes and exclusions; ensure generated route types are resolved by sync/check. **Kit 3 also removes automatic `$lib`**: observed imports in menu and game routes. Declare `#lib/*` subpath imports in desktop package.json and migrate imports to explicit extensions (e.g. `#lib/i18n.ts` for the actual .ts file); search all desktop sources for remaining removed aliases/APIs, including `$app/environment`. No compatibility shims. Confirm Svelte preprocessing in Kit and standalone Vitest.
- Preserve `+layout.ts` static SPA settings, menu, Phaser start/advance and local state. No Rust/Cargo upgrade or settings/product redesign.

### Native baseline contingency and non-goals

Native smoke is required when the corrected baseline packages and launches. If a reproducible pre-existing packaging/launch failure unrelated to this frontend migration is confirmed on the baseline, record the error and link a narrowly scoped Linear native follow-up with the same four-check native gate; gate the frontend on real built static SPA smoke via MCP plus screenshot parity and report native as **not validated**. An unavailable MCP/runner is a missing prerequisite, not proof of a baseline regression: try an available GUI-capable runner, otherwise record the missing validation and a linked gated follow-up/retain decision; do not certify native. A candidate-only native regression must be fixed or the affected set retained. No multi-OS requirement. No separate PR for HPA-916.

No broad dependency refresh, runtime switch to Bun on Vercel, new CI architecture, E2E optimization, database migration, asset publication, art/audio or product redesign. If Node 22 on Vercel cannot meet the verified floor, assess Node 24.x as the narrow fallback, align CI/docs/build/function runtime and validate preview before landing; a global Vercel project setting affects production, so do not silently mutate it during draft planning/validation. Record required setting and use a supported branch-specific/project runtime mechanism if available; otherwise treat change as a gated deployment prerequisite rather than land an unsupported runtime. No production deploy in this task.

If a compatibility set cannot be made supported with a bounded migration, revert that set including associated lock changes, keep the independently validated set, and record the exact retained version/blocker and retry gate or linked separately scoped issue. Re-run final gates on the resulting combination. Do not insist on Vite8 everywhere when a documented retained framework requires Vite6; verify actual supported consumers in that exceptional state.

## 3. Reusable deployed validation (read-only)

Reuse `packages/e2e/playwright.release-gate.config.ts` and `tests/visual-novel-deployed.spec.ts` as the functional web acceptance, not a bespoke MCP walkthrough. The suite covers pinned release identity, visual/text modes, background/portrait transitions, breakpoint swaps, bookmark restore, choice and failed-delivery fallback. Existing local reader/layout/mobile and real-Postgres E2E cover complementary flows.

- Add a small standalone `tests/auth-deployed.spec.ts`: fresh guest browser context (only scoped Vercel protection cookie), use `page.request.get('/api/auth/get-session', { maxRedirects: 0 })`; assert HTTP 200, JSON content type and exact guest body established on known-good main (expected JSON null; verify contract). No skip on 503, redirect, HTML, or auth failure; no real account credentials or writes. Include it in release-gate config's testMatch; exclude it from ordinary local config alongside `visual-novel-deployed.spec.ts` in both top-level and chromium project override (or reuse one shared regex). Verify config-selection tests; this separate spec can run by filename without release variables. Run new test against main-based deployed preview **before** upgrading.
- Reuse the existing remote config's scoped bypass storage state/bootstrap (no cross-origin headers, secret in URL, or uploaded storage state). Use authorized secret configuration already available; no secret-bearing logs/screenshots. Validate Vercel deployment ID/SHA and protection access before testing.
- Prefer `train_adventure` (production allowlisted in `story-metadata.ts`): read its active production `current.json` via existing public CDN verifier/pointer helper, record exact release ID and manifest-byte SHA256. Before migration prove the same pinned release and existing suite's computed scene anchors actually work on the baseline; the suite requires a nonzero scene with portrait change then background change, both covered by manifest, and a train choice. Anchor computation does **not** guarantee every story qualifies. If train lacks covered anchors, use another already-published production-allowlisted story with suitable anchors; the spec still exercises train's choice. Do not loosen gate, generate media or publish anything. If the active release changes between runs, re-pin and rerun baseline/candidate with matching content; record a genuine external blocker if no suitable release exists.
- Execute the deployed suite from the tested checkout (with story compiler output) through the existing agent/MCP execution environment. Use the actual immutable deployment URL, not a moving branch alias. Example (placeholders from verified pointer/deployment, not guessed):

  ```sh
  BASE_URL=https://<exact-preview-deployment>.vercel.app \
  RELEASE_GATE_STORY_ID=train_adventure \
  RELEASE_GATE_RELEASE_ID=<active-release-id> \
  RELEASE_GATE_MANIFEST_SHA256=<manifest-byte-sha256> \
  bun --filter e2e test:release-gate
  ```

  **Unset** `RELEASE_GATE_PREVIEW_ID` for production-allowlisted stories even on Vercel preview; omit optional audio pins unless intentionally testing an available release. Reuse the Playwright command/config, **not** the existing `.github/workflows/visual-novel-release-gate.yml` dispatch: that workflow requires a preview ID, mirrors and activates a release in R2 and sets a preview namespace expectation, which is incorrect for this read-only framework migration. Run directly on the available MCP-driven runner; keep HTML report/test results as evidence, use protected CI only if already available, do not add a new deployment/publisher pipeline. Desktop Chromium is enough for acceptance; existing suite may run both configured projects without bespoke cross-device checks.
- Use MCP for a small visual check, not a duplicate functional walkthrough. No ticket mockup: compare baseline and final home plus reader dialogue/choice screenshots under identical locale, viewport, story, release and stable state (disable animations/typewriter when supported). Reuse existing Playwright state/locators, capture only representative images; optional normalized SSR HTML diff for whitespace diagnosis, not a substitute for screenshots. Existing layout/mobile tests remain the regression gate. For desktop, capture equivalent menu/game screenshots via the four-check smoke. If native baseline is blocked use built static SPA screenshots and label the limitation. Store links/artifacts, not image binaries in git. No human sign-off.

## 4. Implementation sequence — same draft PR

- [ ] **Preflight / desktop hook prep:** refresh baseline and Linear; inspect registry metadata, CI and actual Node patch on Vercel (22.23.4+ on 22), identify supported fallback if needed. Capture baseline web screenshots; resolve active visual release and prove deployed gate. Fix Tauri Bun hooks on original deps, attempt native build/launch early; if baseline blocked use the documented contingency. No feature changes.
- [ ] **Web prep (Astro5):** unused MDX removal, environment-aware chunk plugin, Vercel missing-output failure, deployed auth spec + config selection. Build/test web with frozen lock; prove auth spec and release gate on known-good main-based preview (same original framework). Keep `assert-story-chunks.ts` intact.
- [ ] **Shared Vite:** bump game to 8, validate game build/declarations/exports/test and old desktop consumer; ensure peer resolution does not break existing web/desktop. Combine with the first relevant major set if no valid standalone state exists.
- [ ] **Web major:** Astro7, Vercel11, Svelte integration9, direct Svelte Vite plugin7. Regenerate root lock, clean install, build/lint/test, validate the new preview with deployed suite and auth test. Check actual Vercel SSR runtime and expected output; preserve existing cache and story guards.
- [ ] **Desktop prep (Kit2):** move adapter/config and migrate `$app/state`; sync/check, test and static build before proceeding. If the Kit2 tooling cannot support standalone config move with current plugin, combine that minimal change with Kit3 rather than keep a broken commit.
- [ ] **Desktop major:** Kit3 + static4 + Vite8 + plugin7 + TS6 + tsconfig + `#lib` migration; build game, `bun --filter desktop check`, `bun --filter desktop test:coverage`, `bun --filter desktop build`. Validate `build/index.html`, emitted assets, Tauri packaging and one-OS four-check launch or baseline-blocked static contingency. Compare screenshots.
- [ ] **Final SHA:** clean `bun install --frozen-lockfile`, run existing Build & Lint, Unit Tests (Game/Web/Desktop + Codecov), E2E Tests including real-Postgres progress and release-gate config unit tests. Jobs skip draft PRs on pull_request; use their existing `workflow_dispatch` for the PR branch, verify head SHA (or ready-for-review event after implementation). Re-run deployed tests against final Vercel Ready deployment, record screenshots and desktop result. Skipped jobs/stale previews do not count.
- [ ] **Closure / post-merge Dependabot reconciliation:** see section 6. No second implementation PR.

## 5. Acceptance criteria

All checks agent-executed/automated; no human acceptance. Run against final candidate SHA, not docs-only preview.

- [ ] Clean frozen lock; engines/peers supported; target Vite8 across intended consumers if both sets upgraded. Game package output is usable by desktop. Build & Lint, all Unit Tests with required coverage, E2E (ephemeral Postgres, migrations, real progress suite), story compiler, fixture verification and existing chunk guard pass.
- [ ] **Web if upgraded:** Vercel Git preview Ready for final SHA with supported Node build/runtime; `test:release-gate` passes using verified active release and new guest auth spec returns HTTP 200 + baseline guest JSON (no skip). Existing E2E verifies account/progress APIs against disposable test DB; no production/shared preview writes. Use existing reports, verify Vercel metadata/logs and MCP screenshots of matched home/reader states. No unexpected visual regressions. Failures due to framework must be fixed or set retained.
- [ ] **Desktop if upgraded:** game build, desktop check/coverage/static build pass; static fallback and frontendDist correct. If baseline native passed, package and launch candidate on one supported OS using MCP: menu renders, Start navigates to /game, first dialogue renders, advance works; no blank screen or runtime errors. If documented pre-existing native blocker, run those four checks against built SPA using `bun --filter desktop preview` (verify port 1420 and built output, not dev server); record linked native follow-up, no claim of native success. MCP menu/game screenshot comparison on the same baseline/candidate surface; no unexpected visual regressions.
- [ ] Link final SHA, CI run URLs, exact Vercel deployment + Playwright report/selected release, two small sets of screenshot evidence (as applicable), and desktop build/smoke result or baseline blocker. Evidence may be in PR body/comment, not duplicated per package. Complete each disposition below.

## 6. Dependabot reconciliation and closure

The goal is to restore patches for migrated majors without erasing unrelated holds. [GitHub's documented Dependabot commands](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-pull-request-comment-commands) support viewing and removing specific stored conditions on grouped version-update PRs. A self-upgrade may already supersede a hold; inspect first rather than assume it remains. **After merge of the validated set**, use the next appropriate grouped Dependabot PR (or another supported scope) for each of `@astrojs/vercel`, `@sveltejs/kit`, `@sveltejs/adapter-static` and check Astro's historical release-specific condition if relevant:

1. Comment `@dependabot show DEPENDENCY_NAME ignore conditions`; record bot response.
2. If the obsolete condition remains, use `@dependabot unignore DEPENDENCY_NAME IGNORE_CONDITION` with the exact displayed condition. Use `@dependabot unignore DEPENDENCY_NAME` **only** if all shown conditions for that dependency are obsolete. Grouped unignore closes/regenerates the PR; process sequentially on applicable PRs, do not reopen stale single-package PRs. Confirm with show/response that the obsolete condition is gone. If absent already, record no action necessary.
3. Do not unignore retained major(s), clear unrelated rules or dismiss security alerts. No wildcard or mass unignore. #114's release-specific 7.4.7 suppression need not be cleared if it is obsolete after moving past it. If no applicable grouped PR/tool access, link a concrete follow-up to inspect and clear that exact condition at the next eligible bot PR; do not falsely claim removal. Keep HPA-916 open until each item has recorded validated evidence, retain/remove decision or linked gated follow-up as Linear requires.

| Item | Final version or retained decision / follow-up | Hold disposition (bot response or linked gate) |
| --- | --- | --- |
| Astro (#114) | Pending | Pending |
| Vercel adapter (#99) | Pending | Pending |
| SvelteKit (#102) | Pending | Pending |
| Static adapter (#101) | Pending | Pending |

**Rollback:** revert coherent upgrade set and regenerate lock, not one package in isolation; preserve the independent validated set and re-run final checks. No schema or asset rollback. Update Linear with evidence and any scoped follow-up before closing.
