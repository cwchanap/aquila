# HPA-1345 — Faster E2E CI and cancellation of superseded PR revisions

**Status:** Revised draft design and implementation plan, 2026-12-05, after [design review](https://github.com/cwchanap/aquila/pull/192#pullrequestreview-6205313558). No implementation or candidate benchmark yet.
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
  group: ${{ github.workflow }}-${{ github.event_name }}-${{ github.event.pull_request.number || github.run_id }}
  cancel-in-progress: true
```

PRs group by number, not SHA. Event/workflow prefix prevents namespace collision; push and manual dispatch each use their own run ID. **Revised decision:** keep main pushes independent (even consecutive merges), so each merged revision gets an attributable validation result. The measured waste is from PRs. This intentionally supersedes the original same-ref push cancellation proposal. Manual runs do not cancel PRs or one another. No path filter, new job, required-check changes or branch protection mutations.

### 2.2 Install only what CI needs

- Change root install in this workflow to `bun install --frozen-lockfile`, matching other repo workflows. Keep all scripts/postinstall and lockfile unchanged.
- Use `bunx playwright install --with-deps --only-shell chromium webkit` in packages/e2e. The review's search found no headed/channel/executablePath/Firefox launch in the local selected specs; verify against the refreshed base and locked CLI. If a real full-Chromium dependency is found, omit only `--only-shell`, still exclude Firefox. The optional warm-up must use standard headless Chromium, not a full browser channel. Keep `PLAYWRIGHT_BROWSERS_PATH: '0'`, local headed/debug install instructions and separate deployed release workflow unchanged.
- Keep all existing local projects/filters/skip predicates, retries, diagnostics and DB/release-gate steps. Preserve the current 60-minute limit.

### 2.3 Address the known dev-server stall before benchmarking

The prior plan treated lazy compilation mainly as a reason to fall back to 1 worker. Instead, try one small, CI-only sequential warm-up in `packages/e2e/tests/global-setup.ts` before workers start (webServer startup precedes globalSetup in the Playwright runner; verify on the locked version). Start with the actual cold paths implicated by existing tests. A raw HTTP request to `/en/reader?story=...` is **not sufficient**: `apps/web/src/pages/[locale]/reader.astro` serves a shell; its DOMContentLoaded bootstrap initializes `ReaderManager`, which asynchronously loads story content and reader shell. Character-notes tests also navigate directly to `/en/notes?story=train_adventure` and `/ja/notes?story=train_adventure`. Warm actual modules, not just HTML.

- Use a headless Chromium session on the same local dev server, in CI only; gate on the known local configured URL, not an arbitrary BASE_URL or remote release target. No new dependencies, no production code/config changes, no remote access/credentials. Sequentially visit the existing cold reader/notes routes with an isolated signed-out browser context; wait for real readiness (existing `reader-ready` test ID and actual notes UI), not network-idle or sleeps. Begin with train_adventure (reader and notes) and another heavily used existing reader fixture (e.g. elevator_game); include a further story/locale only when logs show it materially contributes to stalls. Reuse existing valid scene URLs/anchors and route parameters, check response/readiness, close context/browser in finally, discard storage. Never seed worker state, move through choices, or mutate the shared DB. No need to prewarm every scene, all locales or assets.
- Give warm-up a short bounded total budget (e.g. 60s, with bounded navigation/readiness waits) and log routes, duration, and any failure. If the warm-up cannot reliably complete on the local fixture or proves ineffective, remove it rather than mask genuine app failures or build a new harness. During the experiment surface failures explicitly and count warm-up cost in the Playwright step/job. Do not add blanket retry or timeout increases to existing tests.
- This is a targeted hypothesis, not a guaranteed fix for parallelism. Reader content is loaded lazily per scene/locale, so first-page warming may not cover all later loads; diagnose observed failures before expanding. Keep the warm-up only if supported by results (net benefit or necessary to achieve stable useful parallelism). If both variants fail or regress, remove ineffective warm-up and retain the stable one-worker configuration. Larger test-server redesign/prebuilding is out of scope.

### 2.4 Small, fair benchmark; no permanent controls

Use existing input-free manual dispatch, e.g. `gh workflow run e2e-tests.yml --ref <implementation-branch>`. On this same PR create two pinned revisions with identical optimized workflow, application, test code (including the same warm-up), dependencies and test configuration except CI worker count. Record their SHAs; dispatch two runs on the one-worker revision before moving branch to the two-worker revision (confirm run head SHA before advancing), then two runs on the two-worker revision. Keep same GitHub-hosted Ubuntu runner class; use normal E2E command, no project/filter changes. No extra benchmark workflow, dispatch input, shell switch, reporting script or permanent ledger tooling. A draft skips PR E2E but permits manual dispatch; final normal E2E is run on the ready implementation PR.

Two runs per setting are the initial comparison. If timings are close/variable, results contradictory, or an infra-invalid attempt prevents a fair comparison, add a third pair as needed on the same content; record all attempts (including failed/flaky/cancelled) rather than silently replacing failures. Compare both settings on the same warm-up source; do not compare a warmed two-worker run only to the old cold one-worker baseline. If the warm-up is removed or changed and 2 workers remain a candidate, repeat a matched comparison for the revised source. Recheck the final candidate's default on its normal required PR run.

Use existing Actions step timings and reports, `gh run view <id> --json jobs` for exact timestamps if available and GitHub MCP for run IDs, SHA, step conclusions, logs/report artifacts and acceptance verification. MCP's job listing may omit timestamps; use timestamped logs or gh and label estimates. No separate setup microbenchmark. In the PR description record run link, SHA, worker count, job execution (excluding queue), Playwright step time (including warm-up), and passed/skipped/failed/flaky counts, with noteworthy retries/infra failures. All attempts are visible. Compare median job and Playwright durations; report overall change against fresh pre-change main when source matches, and worker-only change between the same-content variants.

Use 2 only for meaningful measured net improvement and **no increase in flaky tests, failures, retries or unexpected skips** relative to the matched one-worker runs (a green run with a retry is not evidence of stability). Target >=30% lower median job execution for the parallelism experiment; report actual percentage, including target miss. If stable but improvement falls short, justify adopting it; if benefit is small or inconclusive, keep 1. Retain the smallest proven useful warm-up; do not leave it on one worker without evidence that it helps. No weakening tests to reach the target. README documents actual Bun commands, three projects, trigger/draft behavior, headless vs local headed setup, chosen default and CLI `--workers=N` for local experiments.

## 3. Implementation sequence (same PR)

1. Refresh main and confirm successful baseline run/source and current test selection; if changed materially capture a fresh comparable main run. Audit launch overrides and locked browser CLI. Add concurrency, frozen install and Chromium/WebKit-only install. No job-summary code.
2. Add the small CI-only warm-up; verify it actually reaches loaded reader and notes states before workers start, with no leaked state. Run matched 1-worker and 2-worker dispatches as described (2 each initially); report warm-up and test outcomes honestly.
3. Select default, remove ineffective warm-up/temporary config if any, update README and paste short benchmark results in this PR. Keep PR draft during planning and experiments; mark ready only after implementation.
4. Record an actual same-PR supersession pair (natural successive pushes while ready, or controlled harmless docs-only updates if needed). Latest ready revision must complete. Verify distinct PR/main/manual groups by reviewing the expression; do not wait for an unrelated overlapping PR or manufacture independent dispatches for this check. No deliberate failing required-check commit just to prove unchanged diagnostics.
5. Final normal E2E on the exact candidate SHA, including DB integration and release-gate checks. Use the existing suite for functional browser coverage, and one compact MCP visual smoke using existing reader/choice, map and progress flow/fixtures, at desktop and phone viewport with comparable baseline screenshots; no new test framework or standalone duplicate walkthrough suite. Capture evidence outside the repo.

## 4. Automated acceptance criteria

- [ ] GitHub MCP verifies the final diff, unchanged workflow/job/check identity and triggers/draft guard, frozen install including story compilation, Chromium/WebKit install, and unchanged project selection, retry/skip and report settings. One actual same-PR supersession is evidenced by run IDs: obsolete run cancelled, latest completes; expression ensures separate PRs/pushes/dispatches. Existing diagnostics remain configured and final report uploads; no synthetic failure run.
- [ ] GitHub MCP verifies initial two runs per worker setting (plus any justified extra pair/attempt), matching source except worker setting, and complete outcome/timing links in PR description. Use gh for exact step timestamps where necessary. The final default and warm-up retention/removal are justified by measured net benefit and no increased flakiness, failures, retries or unexpected skips; report whether 30% job target is met. Warm-up (if retained) actually loads client content before workers, remains isolated and bounded; warm-up time is included.
- [ ] Final normal E2E and applicable build/lint checks pass at final SHA; all three existing browser projects run their unchanged full selection, release-gate automation unit tests, Postgres migration and `AQUILA_PROGRESS_DB_TEST=1` real DB tests pass (not skipped). GitHub MCP verifies report totals/outcomes and actual logs, including existing reader/crossroads/map/Continue and auth/progress coverage; investigate unexpected count or skip differences rather than force a historical count. No redundant inventory diff when selection configuration and test files are unchanged.
- [ ] No mockup exists for this CI-only change. Browser MCP uses a compact representative existing reading/choice → story map → My Progress/Continue flow with stable local fixtures; assert saved position and capture/compare baseline/candidate screenshots at desktop and phone viewport for reader/map/progress (same locale, mode, fixture and settled UI). Reuse existing automated flow/helpers or outputs where feasible, no extra suite. Record no unexpected clipping/layout/control/readability regression; keep evidence as PR/CI artifacts, not checked-in binaries. Web/Linux MCP acceptance is sufficient, no native or human gate. If MCP access is missing, explicitly mark evidence unverified.

## 5. Out of scope

[HPA-1346](https://linear.app/cwchanap/issue/HPA-1346/skip-full-e2e-ci-for-verified-nonruntime-only-changes) handles verified nonruntime path skipping; [HPA-1347](https://linear.app/cwchanap/issue/HPA-1347/evaluate-a-preinstalled-playwright-image-to-prevent-e2e-setup-stalls) handles preinstalled images. Checkout optimization, sharding, browser caches, permanent benchmarking infrastructure, application/DB/asset publishing changes, dependency upgrades, art and SFX are excluded. No additional PR or native-device requirement.

References: [Playwright CI](https://playwright.dev/docs/ci), [browser installation](https://playwright.dev/docs/browsers), [GitHub concurrency](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency).
