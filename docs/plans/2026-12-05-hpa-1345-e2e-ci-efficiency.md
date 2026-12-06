# HPA-1345 — Faster E2E CI and cancellation of superseded PR revisions

**Status:** Implemented in PR #192 (revised after [first](https://github.com/cwchanap/aquila/pull/192#pullrequestreview-6205313558) and [second design review](https://github.com/cwchanap/aquila/pull/192#pullrequestreview-6205536184)). This file remains the design and implementation record; benchmark evidence is in the PR description.
**Linear:** [HPA-1345](https://linear.app/cwchanap/issue/HPA-1345/shorten-e2e-ci-runs-and-cancel-superseded-revisions).
**Base inspected:** [main b1a4eea5](https://github.com/cwchanap/aquila/commit/b1a4eea5f1041c5e497c4edba380e3a6a364d57d).
**One PR:** [#192](https://github.com/cwchanap/aquila/pull/192) contains the plan, implementation and measured acceptance. No separate implementation PR.

## 1. Problem and baseline

November's historical baseline was 19m27s job / 17m30s Playwright, 279 passed and 43 skipped. Six PR #176 revisions consumed 129 runner minutes, approximately 92m27s after a newer revision started ([first job](https://github.com/cwchanap/aquila/actions/runs/45956179133/job/140363057892), [last job](https://github.com/cwchanap/aquila/actions/runs/45957652169/job/140367764770)). The post-Astro-7 baseline is now available: [main push run 47497301561](https://github.com/cwchanap/aquila/actions/runs/47497301561/job/145603167674) on the exact inspected SHA. GitHub MCP confirms the run succeeded, release-gate unit tests, migrations and real Postgres suite ran (6 DB tests passed), and logs show 382 selected with one worker, 339 passed and 43 skipped, no reported flaky or failed cases. Timing below comes from the review's Actions step timestamps and is corroborated approximately by timestamped job logs; the MCP job listing does not expose every exact step timestamp.

| Step | Current main (review timing) |
| --- | ---: |
| Queue (excluded from job execution) | 4s |
| Checkout | 50s |
| Bun install | 3s |
| Playwright browser install | 65s |
| Playwright step | 12m52s |
| Job execution | 15m33s |

At this baseline Playwright occupies ~83% of job execution. A 30% end-to-end reduction would mean ~10m53s (4m40s saved). Frozen lockfile is reproducibility, not a latency win; removing unused browser downloads is small compared with parallelizing Playwright. Do not spend effort optimizing checkout or add timing infrastructure in this ticket.

Current files: `.github/workflows/e2e-tests.yml` has no concurrency, installs all browsers and uses unfrozen Bun install; preserves draft guard, Ubuntu runner, PostgreSQL 16, migrations, DB/release-gate checks and HTML report upload. `packages/e2e/playwright.config.ts` has `fullyParallel: true`, 1 CI worker, 2 CI retries, Astro dev on :5090 and local HTML/list reporters, screenshot on failure and trace on first retry. Three projects: desktop Chromium, mobile Chrome (Pixel 5), mobile Safari (iPhone 12/WebKit); existing local/remote exclusion and mobile selection rules must remain. `tests/global-setup.ts` is a no-op apart from logs; `tests/character-notes.spec.ts:17-20` documents >5s stalls from lazy compilation with two workers. Root postinstall compiles stories; keep Bun 1.3.1 and current Node >=22.23.4 <23. Refresh main before implementation; if source has changed, do not use December's 382 as a fixed selection target or compare against it as an identical-source control.

## 2. Design and scope

### 2.1 Cancel superseded PR revisions only

Add workflow-level concurrency without changing triggers, workflow name, job ID/check, or draft guard:

```yaml
concurrency:
  group: ${{ github.workflow }}-${{ github.event_name }}-${{ (github.run_attempt == '1' && github.event.pull_request.number) || github.run_id }}
  cancel-in-progress: ${{ github.run_attempt == '1' }}
```

First-attempt PR runs group by number, not SHA. Event/workflow prefix prevents namespace collision; push and manual dispatch each use their own run ID. First attempts cancel superseded in-progress work. Re-runs (attempt 2+) fall back to their run ID because GitHub's default single-entry pending queue could otherwise replace the latest pending revision even with `cancel-in-progress: false`; they run independently rather than queueing with PR pushes. **Revised decision:** keep main pushes independent (even consecutive merges), so each merged revision gets an attributable validation result. The measured waste is from PRs. This intentionally supersedes the original same-ref push cancellation proposal. Manual runs do not cancel PRs or one another. No path filter, new job, required-check changes or branch protection mutations.

### 2.2 Install only what CI needs

- Change root install in this workflow to `bun install --frozen-lockfile`, matching other repo workflows. Keep all scripts/postinstall and lockfile unchanged.
- Use `bunx playwright install --with-deps --only-shell chromium webkit` in packages/e2e. The review's search found no headed/channel/executablePath/Firefox launch in the local selected specs; verify against the refreshed base and locked CLI. If a real full-Chromium dependency is found, omit only `--only-shell`, still exclude Firefox. The optional warm-up must use standard headless Chromium, not a full browser channel. Keep `PLAYWRIGHT_BROWSERS_PATH: '0'`, local headed/debug install instructions and separate deployed release workflow unchanged.
- Keep all existing local projects/filters/skip predicates, retries, diagnostics and DB/release-gate steps. Preserve the current 60-minute limit.

### 2.3 Address the known dev-server stall before benchmarking

Use a small CI-only sequential browser warm-up in `packages/e2e/tests/global-setup.ts`, after the Playwright webServer starts and before workers. The second review confirms this ordering on the locked runner. Raw HTML requests do not warm client code: `apps/web/src/pages/[locale]/reader.astro` mounts a shell, and the reader bootstrap/ReaderManager asynchronously loads story content and ReaderShell. `packages/stories/src/async/registry.ts` dynamically imports one module **per story**, whose story index statically imports all authored dialogue maps/locales and flow. A single English reader visit loads that story's authored modules, even for Chinese-only stories; notes are a separate lazy import (train_adventure only on the inspected base). Do not prewarm each scene or locale. The review identifies trainAdventure, theSeventhMirror and dontSaveMeBeforeMidnight as the three largest raw story trees and heavily exercised fixtures; the raw sizes are indicative, not measured compile cost. The smaller elevatorGame is not the initial target.

Use the following four local routes in this order (verify readiness and story ID; use an explicit valid entry anchor only if necessary):

| Route | Readiness |
| --- | --- |
| `/en/reader?story=train_adventure` | `getByTestId('reader-ready')` visible |
| `/en/reader?story=the_seventh_mirror` | same |
| `/en/reader?story=dont_save_me_before_midnight` | same |
| `/en/notes?story=train_adventure` | `.notes-content [role="tablist"]` visible |

Implementation review update: the shipped warm-up also covers `elevator_game`, `three_am_laundromat` and `day_4012` because local specs open those smaller story modules with ordinary 5-second readiness waits. zh/ja localized readers reuse the same compiled story modules; scenes, the story map and crossroads are already inside the warmed reader bundle. The shipped shared budget is 120 seconds.

- Launch standard headless Chromium using the existing dependency, CI only and only for loopback HTTP(S) base URLs (never an external BASE_URL or deployed release). One fresh signed-out context/page, sequential navigation, assert successful response and actual ready state (not merely reader-container, network-idle or arbitrary sleeps). Explicit story query and isolated context; discard local storage by closing context/browser in finally. No choices, auth credentials, worker state or shared DB mutations.
- Bound total warm-up time (e.g. 60s with each navigation/readiness timeout capped by remaining budget), log route/elapsed time and **throw** on navigation/readiness error/timeout; no silent catch-and-continue. Warm-up failures are visible failed experiments, not green runs. No global timeout/retry increases. If ineffective or unreliable, remove the warm-up rather than build a new harness.
- Before the four full CI runs, smoke-test the actual CI branch of globalSetup locally with the standard migrated local Postgres/test env, installed locked headless browsers and free port 5090: `CI=true bun --filter e2e test:e2e tests/navigation.spec.ts --workers=1`. This invokes the existing script and one selected desktop spec; confirm logs show all four ready routes, and the spec passes. It is a small smoke, not a promised 15s duration (cold startup/compile varies). Fix any selector/setup issue before dispatch; if local runner prerequisites are unavailable, explicitly report the missing smoke and use one targeted CI run before the full comparisons rather than claim it passed.
- Include warm-up time in Playwright/job execution. Warming story modules is a hypothesis about the dev-server bottleneck, not proof that two workers are safe; later lazy UI/asset loads or shared fixtures can still contend. Keep the tested warm-up only with demonstrated useful net performance and stability; if retaining one worker, remove the warm-up by default unless independently demonstrated useful. Do not expand beyond these paths without evidence.

### 2.4 Small, fair benchmark; no permanent controls

Use existing input-free manual dispatch, e.g. `gh workflow run e2e-tests.yml --ref <implementation-branch>`. On this same PR create two pinned revisions with identical optimized workflow, application, test code (including the same warm-up), dependencies and test configuration except CI worker count. Record their SHAs; dispatch both one-worker runs back-to-back without waiting for completion; use `gh run list` / `gh run view` to confirm two distinct run IDs and their queued/running head SHAs match the pinned one-worker revision before pushing the config-only two-worker commit. Immediately dispatch both two-worker runs and confirm their pinned SHA in the same way. Independent run-ID groups let all four execute concurrently, subject to GitHub runner capacity; compare execution rather than queue/wall-clock time. Keep same GitHub-hosted Ubuntu runner class; use normal E2E command, no project/filter changes. No extra benchmark workflow, dispatch input, shell switch, reporting script or permanent ledger tooling. A draft skips PR E2E but permits manual dispatch; final normal E2E is run on the ready implementation PR.

Two runs per setting are the initial comparison. If timings are close/variable, results contradictory, or an infra-invalid attempt prevents a fair comparison, add a third pair as needed on the same content; record all attempts (including failed/flaky/cancelled) rather than silently replacing failures. Compare both settings on the same warm-up source; do not compare a warmed two-worker run only to the old cold one-worker baseline. If 2 workers win, retain the tested warm-up/configuration; do not remove it and invalidate the comparison just to reduce setup. If 1 wins or evidence is inconclusive, drop ineffective warm-up and confirm the ordinary final one-worker run (no need to repeat the full 2+2 experiment). If a changed warm-up is genuinely necessary to pursue 2, remeasure a matched pair only as needed before adopting it. Recheck the selected final configuration on its normal required PR run.

Use existing Actions step timings and reports, `gh run view <id> --json jobs` for exact timestamps if available and GitHub MCP for run IDs, SHA, step conclusions, logs/report artifacts and acceptance verification. MCP's job listing may omit timestamps; use timestamped logs or gh and label estimates. No separate setup microbenchmark. In the PR description record run link, SHA, worker count, job execution (excluding queue), Playwright step time (including warm-up), and passed/skipped/failed/flaky counts, with noteworthy retries/infra failures. All attempts are visible. Compare median job and Playwright durations; report overall change against fresh pre-change main when source matches, and worker-only change between the same-content variants.

Use 2 only for meaningful measured net improvement and **no increase in flaky tests, failures, retries or unexpected skips** relative to the matched one-worker runs (a green run with a retry is not evidence of stability). Target >=30% lower median job execution for the parallelism experiment; report actual percentage, including target miss. If stable but improvement falls short, justify adopting it; if benefit is small or inconclusive, keep 1. Retain the proven warm-up with the winning two-worker configuration; do not leave it on one worker without evidence that it helps. No weakening tests to reach the target. README documents actual Bun commands, three projects, trigger/draft behavior, headless vs local headed setup, chosen default and CLI `--workers=N` for local experiments.

## 3. Implementation sequence (same PR)

1. Refresh main and confirm successful baseline run/source and current test selection; if changed materially capture a fresh comparable main run. Audit launch overrides and locked browser CLI. Add concurrency, frozen install and Chromium/WebKit-only install. No job-summary code.
2. Add the four-route CI-only warm-up; run the short local CI-mode navigation smoke, verifying loaded content and no leaked state. Dispatch the 2+2 matched full runs in parallel once run IDs and pinned SHAs are confirmed. Record all outcomes and include warm-up cost.
3. Select default and retain the measured winning warm-up or drop ineffective warm-up/temporary config. Keep draft during experiments. Once code/config is settled, mark ready to start the required `ready_for_review` E2E run. Prepare the real README and benchmark-evidence update, then push that substantive final documentation commit once the first E2E run is in progress (normal `synchronize` trigger). This gives a natural same-PR cancellation without a synthetic commit. Verify old run cancelled and final run completed; if the first completes before the next starts, do not manufacture commits just to force overlap. Record that live cancellation evidence remains unverified until a natural overlapping revision occurs; do not claim it passed.
4. Final normal E2E on the exact final SHA, including full unchanged browser selection, DB integration and release-gate checks. GitHub MCP verifies outcomes; no duplicate local full walkthrough. Confirm no app/story/DB/asset source changes. For the standing screenshot acceptance requirement, use one representative candidate reader screenshot on web via browser MCP (or reuse an existing same-candidate visual artifact and inspect it), with stable local fixture and normal ready state; check visible layout/readability only. No paired baseline screenshots, multi-viewport comparison or additional test suite for a CI-only PR. No committed screenshot binaries or separate upload workflow.

## 4. Automated acceptance criteria

- [ ] GitHub MCP verifies the final diff, unchanged workflow/job/check identity and triggers/draft guard, frozen install including story compilation, Chromium/WebKit install, and unchanged project selection, retry/skip and report settings. Use the natural ready-for-review → substantive README/evidence commit supersession pair: record actual run IDs, obsolete run cancelled and latest completes; expression ensures separate PRs/pushes/dispatches. If the runs did not overlap, mark live cancellation evidence unverified; no synthetic commit. Existing diagnostics remain configured and final report uploads; no synthetic failure run.
- [ ] GitHub MCP verifies initial two runs per worker setting (plus any justified extra pair/attempt), matching source except worker setting, and complete outcome/timing links in PR description. Use gh for exact step timestamps where necessary. The final default and warm-up retention/removal are justified by measured net benefit and no increased flakiness, failures, retries or unexpected skips; report whether 30% job target is met. The short CI-mode navigation smoke verifies all four routes' actual readiness before workers; warm-up (if retained) stays isolated, bounded and fails loudly; warm-up time is included.
- [ ] Final normal E2E and applicable build/lint checks pass at final SHA; all three existing browser projects run their unchanged full selection, release-gate automation unit tests, Postgres migration and `AQUILA_PROGRESS_DB_TEST=1` real DB tests pass (not skipped). GitHub MCP verifies report totals/outcomes and actual logs, including existing reader/crossroads/map/Continue and auth/progress coverage; investigate unexpected count or skip differences rather than force a historical count. No redundant inventory diff when selection configuration and test files are unchanged.
- [ ] Confirm zero product UI/story changes in final diff; full existing three-project E2E supplies functional/layout coverage. Paired baseline/candidate visual parity and multi-viewport MCP walkthrough are N/A for this CI-only diff. To satisfy standing screenshot acceptance without another suite, capture or reuse one representative ready candidate reader screenshot via MCP on web with a stable local fixture; inspect visible layout/readability and retain an evidence reference in the PR (no separate upload workflow or checked-in binary). Web/Linux MCP acceptance is sufficient; no human/native gate. If MCP evidence is unavailable, mark only that evidence unverified.

## 5. Out of scope

[HPA-1346](https://linear.app/cwchanap/issue/HPA-1346/skip-full-e2e-ci-for-verified-nonruntime-only-changes) handles verified nonruntime path skipping; [HPA-1347](https://linear.app/cwchanap/issue/HPA-1347/evaluate-a-preinstalled-playwright-image-to-prevent-e2e-setup-stalls) handles preinstalled images. Checkout optimization, sharding, browser caches, permanent benchmarking infrastructure, application/DB/asset publishing changes, dependency upgrades, art and SFX are excluded. No additional PR or native-device requirement.

References: [Playwright CI](https://playwright.dev/docs/ci), [browser installation](https://playwright.dev/docs/browsers), [GitHub concurrency](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency).
