# HPA-1345 — Faster E2E CI and cancellation of superseded revisions

**Status:** Draft design and implementation plan, 2026-12-05. No implementation or new benchmark results yet.
**Linear:** [HPA-1345](https://linear.app/cwchanap/issue/HPA-1345/shorten-e2e-ci-runs-and-cancel-superseded-revisions) (High, Todo; no blocking relation).
**Inspected base:** [main b1a4eea5](https://github.com/cwchanap/aquila/commit/b1a4eea5f1041c5e497c4edba380e3a6a364d57d).
**Delivery:** One PR for this ticket, starting with this design commit and continuing with implementation, measured results and acceptance evidence. Refresh main and re-pin the comparison before implementing. Do not open a separate implementation PR.

## 1. Problem and current evidence

The November 27–28 investigation used main `7a9d9fcf71caf045ce1bd20c9e63f55a529e7a8b`. A [representative job](https://github.com/cwchanap/aquila/actions/runs/45952443012/job/140351166260) took 19m27s, of which 17m30s was Playwright; the sample had 279 passes and 43 skips across 322 cases. Across six revisions of PR #176, approximately 92m27s of 129 runner minutes ran after a newer revision started. These are historical measurements, not a fresh benchmark or a fixed test-count target.

The inspected December main still has the bottlenecks, even after the Astro 7 upgrade:

| File | Observed state |
| --- | --- |
| `.github/workflows/e2e-tests.yml` | `E2E Tests`, job ID `e2e`, Ubuntu latest, 60-minute job limit, main push/PR plus manual dispatch; PR job skips drafts; no concurrency; Bun install without frozen flag; all Playwright browser engines installed. PostgreSQL 16, migrations and real progress DB tests, release-gate-config unit tests, HTML report upload with `always()`. |
| `packages/e2e/playwright.config.ts` | `fullyParallel: true`; CI 1 worker, 2 retries; non-CI default workers/0 retries; Astro dev server at localhost:5090; HTML/list reporters, trace on first retry, screenshot only on failure. |
| `packages/e2e/package.json` | Playwright ^1.65.1; `test:e2e` runs `playwright test`; separate headed/debug and deployed release-gate commands. |
| `packages/e2e/tests/character-notes.spec.ts` | Documented lazy story compilation stalls (>5s) at two workers; existing async wait is 15s. Do not assume two workers are stable after the framework migration. |
| Root `package.json` / `AGENTS.md` | Bun 1.3.1, root postinstall compiles generated stories. Current workflow pins Node >=22.23.4 <23 for Astro 7. Keep toolchain and compile behavior. |
| `packages/e2e/README.md` | Stale pnpm/npx examples, browser/project/branch and workflow filename claims. |

The local browser coverage is desktop Chromium plus mobile Chrome (Pixel 5) and mobile Safari (iPhone 12 / WebKit). The desktop project excludes reader-mobile and both remote-only deployed specs; mobile projects select reader-mobile/visual/crossroads, story-map and my-progress. Separate release-gate automation and real Postgres checks must remain. New tests on main (e.g. mysteries) must not be dropped to match the historical count.

## 2. Design

### 2.1 Cancel obsolete revisions, not independent work

Add workflow-level concurrency to the existing workflow (not a new workflow/job/check):

```yaml
concurrency:
  group: ${{ github.workflow }}-${{ github.event_name }}-${{ github.event_name == 'workflow_dispatch' && github.run_id || github.event.pull_request.number || github.ref }}
  cancel-in-progress: true
```

PR group identity is the PR number (not its changing SHA); pushes use the full ref; event and workflow namespaces avoid cross-event/workflow collisions. Manual dispatch uses a unique run ID, allowing independent comparisons including multiple dispatches on one branch. Preserve the existing trigger types, main branch filters, draft job condition, workflow name and job ID/check-result behavior. Do not add path filters or an always-green replacement check. Keep the current timeout unless evidence requires a change; no blanket timeouts/retries increase.

Draft PR updates continue to skip the normal E2E job; a branch manual dispatch can run E2E for benchmarking without converting the plan into a second PR. Verify the dispatch mechanism on the candidate ref first. For final required PR validation, use the existing ready-for-review trigger after implementation is ready, not while this plan is being reviewed.

### 2.2 Reduce browser setup and freeze dependency resolution

- Change only this workflow's root install to `bun install --frozen-lockfile`. Do not skip scripts or postinstall; confirm story compilation succeeded and the lockfile is unchanged.
- Audit the selected specs/support helpers and config for channel, executablePath, headed launches, Firefox or other direct launch dependencies. Check the locked Playwright CLI supports the flags (`bunx playwright install --help`).
- CI uses the existing `PLAYWRIGHT_BROWSERS_PATH: '0'`. Install `bunx playwright install --with-deps --only-shell chromium webkit` if the audit and actual suite prove headless shell suffices; otherwise use `bunx playwright install --with-deps chromium webkit` and document why full Chromium is required. Do not install unused Firefox. Leave local headed/debug and remote release workflow installation paths unchanged. Do not use a prebuilt image, browser cache, or skip OS deps here.
- Keep Node/Bun versions, PostgreSQL 16 service, service health check, DB migration, progress DB integration suite, release-gate unit checks, browser projects/filters, retries, trace/screenshots and report artifact name/retention. Do not modify production app/DB/asset publishing code.

### 2.3 Benchmark before choosing CI workers

Keep default CI workers at 1 while measuring. Use a bounded optional manual-dispatch worker selector (choice: default, 1, 2; default uses config) in the existing workflow and pass its validated value as a CLI override to the existing `bun run test:e2e` step. No change to non-CI behavior. Example step logic, using an env variable (not direct interpolation in shell):

```sh
case "${PW_WORKERS:-default}" in
  default) bun run test:e2e ;;
  1|2) bun run test:e2e --workers="$PW_WORKERS" ;;
  *) echo "Invalid benchmark worker count"; exit 1 ;;
esac
```

Set PW_WORKERS from the dispatch input only (unset/default on PR or push). Validate workflow dispatch input availability on the branch; if it cannot be dispatched with a new input before merge, use the existing input-free dispatch on two explicitly pinned config-only revisions on this same PR branch. Keep all application/test/lockfile content identical; record the two SHAs and their exact config diff. Do not merge merely to unlock benchmarking. No permanent extra benchmark workflow.

- Re-pin current main. Inventory the selected cases by project + spec + full title (and duplicates/parameters if present) using `bun run test:e2e --list` from packages/e2e. Record runtime skip reasons and expected skip counts from actual reports (listing alone does not prove runtime skips); do not require November's 322 cases. Ensure both worker variants discover identical test identities, including newly landed tests.
- First establish a fresh comparable baseline with current toolchain and record the existing workflow setup and timings (at least one fresh one-worker run before the setup changes; use an existing matching main run if it has complete evidence). Historical timings only provide context.
- Then compare three planned runs each at 1 and 2 workers with the same optimized install, same pinned application/test/lockfile content, same runner class and environment, same local DB fixtures, same Playwright version, same test selection and retry policy. Prefer sequential interleaving 1,2,1,2,1,2 to reduce time/runner drift and avoid launching a burst of CI jobs. Every attempt counts, including failed, cancelled, infra-invalid and flaky attempts; label reasons rather than cherry-picking. If an attempt is invalid for comparison, report that and any explicitly justified replacement separately. Do not treat an absent report as a pass or silently exclude a failed attempt.
- Capture job execution (job start to completion, excluding queue), queue time (run created to first job start, identify any approximation), install/Playwright step durations, runner image/OS, source and workflow SHAs, actual workers, selected/passed/skipped/failed/flaky cases, retries, conclusion, and report/run URLs. Compare medians over comparable completed measurements and separately account for all attempted runner minutes. Use existing job timestamps and HTML/report or Playwright list logs; a small Actions job summary with SHA, worker setting, and observed outcomes or PR ledger is enough, no service or telemetry infrastructure. Record cancellations separately and do not claim cancelled runs provide full coverage.
- Compute `100 * (median_1 - median_2) / median_1` on job execution duration with equal setup; also compare Playwright-only duration and historical/fresh pre-change setup timing separately. Target >=30% job median improvement. 10–13 minutes is aspirational, not a guaranteed SLA. Select two workers only when the measured improvement is useful (prefer meeting the target) and all six planned comparisons have sufficient evidence, with no additional observed failures, flaky/retry or runtime-skip regressions attributable to concurrency. If the target is missed but a meaningful stable improvement is observed, state actual savings and justify the decision; if results are inconclusive or instability increases, retain one worker. No hiding failures with larger timeouts, retries, skips, or broad test rewrites.
- Check lazy Astro compilation, shared port/server, signed-in fixtures and DB isolation if two-worker failures occur. Existing global setup is a no-op apart from logs; it does not prove worker isolation. Diagnose a reproducible problem; prefer retaining 1 over expanding scope. If a narrow test-isolation correction is necessary, re-run both worker comparisons at identical revised source; do not compare different app/tests. Larger test-server redesign, sharding or prebuild investigations are separate work.
- Set the chosen CI default in the Playwright config only after the experiment, keeping manual 1/2 override. Final normal PR run must use the selected default without override. Restore any temporary benchmark/failure-only config before final validation.

### 2.4 Documentation and evidence

Correct `packages/e2e/README.md` to describe Bun commands, `packages/e2e/playwright.config.ts`, the three existing projects, actual main/draft/dispatch triggers, `.github/workflows/e2e-tests.yml`, browser setup and worker selection. Retain headed/debug instructions for local developers (full browser install if required). Document how to dispatch comparisons, and where to find HTML reports and timing evidence.

Use this plan/PR for a concise benchmark ledger:

| Run / attempt link | App SHA / workflow SHA | Worker / runner image | Queue | Install (deps / browsers) | Playwright | Job execution | Cases (selected/pass/skip/fail/flaky) / retries | Conclusion / notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| To be filled from actual Actions results | | | | | | | | |

Include old/current baseline, all six attempts, selected default, medians and decision, and superseded-run verification. Store visual screenshots and reports in CI/PR artifacts, not checked-in binaries. No mockup is attached to the ticket; this is CI-only and screenshots establish unchanged UI.

## 3. Implementation sequence — one PR

1. Refresh from main if needed; pin the source SHA. Inspect workflow/check names, locked Playwright flags and test selection. Capture the fresh pre-change baseline and run inventory, including current skip reasons. Check for existing browser launch overrides.
2. Add workflow concurrency, frozen install, narrowly scoped Chromium/WebKit install, manual benchmark control, and simple timing evidence. Preserve the existing check name, all steps and reporters. Verify workflow syntax and local spec discovery.
3. Run the six comparison dispatches at identical source (or same-content config-only revisions as above). Record all attempts; keep one worker if stability or meaningful benefit is not demonstrated. Apply the chosen default and update README and ledger.
4. Exercise cancellation and failure paths. Use controlled successive updates on this same implementation PR when ready (a harmless temporary change is sufficient), observe obsolete/current run results via GitHub MCP. Use a naturally occurring independent ready PR run for cross-PR isolation, without changing that PR; verify manual-dispatch independence as well. Do not create a second implementation/validation PR. If no other ready PR overlaps, record the missing cross-PR runtime evidence as outstanding until observed, rather than falsely claim it. Verify a deliberately failing local browser assertion on a temporary PR revision produces a failed E2E check and usable report, trace on retry and screenshot; remove it and verify the final SHA is clean.
5. On final candidate run normal full E2E including the PostgreSQL integration checks and release-gate unit checks. Execute browser MCP walkthrough/visual comparison below and record evidence. Retain only intended configuration/docs changes. Complete the same PR; no app redesign or native gate.

## 4. Acceptance criteria (all automated / MCP)

- [ ] GitHub MCP verifies the current baseline and candidate workflow source, unchanged E2E workflow/job identity, normal ready PR and main push triggers, draft skip, and no new required check. Workflow syntax/lint checks pass where available.
- [ ] GitHub MCP records the six planned runs (3 per worker setting), any invalid/extra attempts, their actual source/config/runner/worker data, timing and outcomes, medians and total attempted runner minutes. Report target achievement or miss and a measured keep-1/use-2 decision. No historical-only comparison.
- [ ] Selected default executes the same full test identities and three project definitions as the pinned baseline, with expected skip reasons and unchanged retry/report semantics; newly added tests are included. Frozen install succeeds with compilation; no Firefox installation; Chromium and WebKit projects pass (or existing expected skips only).
- [ ] GitHub MCP verifies a controlled same-PR supersession cancels the obsolete run and the latest completes; a different already-existing PR's overlapping run is not cancelled; separately verify distinct manual dispatches can complete independently. Confirm push/ref namespace and workflow identity in configuration. Record run IDs/conclusions; missing live evidence is outstanding, not an automatic pass.
- [ ] Temporary deterministic failing browser test produces the actual required E2E failure and usable HTML report/screenshot and trace on retry; final revision removes the temporary failure. Final normal PR check passes and retains reports. Do not change branch protection or bypass failures to satisfy this.
- [ ] Existing PostgreSQL 16 service becomes healthy; migrations, `AQUILA_PROGRESS_DB_TEST=1` real progress database suite and release-gate-config unit tests run and pass before full Playwright. Existing authenticated progress/API E2E cases retain their behavior and expected skip conditions; prove the DB integration ran (not skipped). No production DB or asset release mutation.
- [ ] Browser MCP on the candidate web build runs an actual local reading session: open story, advance to a choice, select a branch, open/close story map and verify branch/visited state; leave to My Progress and Continue restores the saved scene/line. Use the existing local fixture/story and helpers where appropriate; no production login needed for the guest walkthrough. Record URLs, assertions and results; do not merely seed the final state and call it a walkthrough.
- [ ] Browser MCP compares same-content baseline vs candidate at desktop (e.g. 1440x900) and phone (e.g. Pixel 5 viewport) for visual reader/choice, story map and My Progress/Continue. Use same browser version, fixture, locale, mode, settled animation/asset state and equivalent progress; capture screenshots and compare layout, clipping/overflow, visible controls and readability, accounting only for known nondeterministic timestamps/animations. No unexpected visual differences; record artifacts/links, not repo screenshots. No ticket mockup exists. A CI-only change does not require new UI or art.
- [ ] Existing build/lint/CI checks applicable to changed files pass. Review final PR changed files, final SHA and evidence. Web/Linux via MCP is sufficient; no native device or human acceptance gate. If required MCP/runner access is unavailable, mark the relevant check unverified instead of claiming success.

## 5. Out of scope / related work

[HPA-1346](https://linear.app/cwchanap/issue/HPA-1346/skip-full-e2e-ci-for-verified-nonruntime-only-changes) handles verified nonruntime path skipping and [HPA-1347](https://linear.app/cwchanap/issue/HPA-1347/evaluate-a-preinstalled-playwright-image-to-prevent-e2e-setup-stalls) handles the preinstalled image experiment. Neither is bundled in this PR. No sharding, generalized orchestration, dependency upgrades, monitoring service, new native acceptance, new art/SFX, or unrelated app/test changes. The maintenance change already on main requires a fresh timing baseline; no production migration or publishing work.

References: [Playwright CI](https://playwright.dev/docs/ci), [browser installation](https://playwright.dev/docs/browsers), [GitHub concurrency](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency).
