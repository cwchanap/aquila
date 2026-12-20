# HPA-1347: Playwright image for E2E CI (implementation plan)

**Linear:** [HPA-1347](https://linear.app/cwchanap/issue/HPA-1347/evaluate-a-preinstalled-playwright-image-to-prevent-e2e-setup-stalls)
**Spec:** [`docs/superpowers/specs/2026-12-19-hpa-1347-playwright-image-design.md`](../specs/2026-12-19-hpa-1347-playwright-image-design.md)
**Branch / PR:** `jack65786656/hpa-1347-evaluate-a-preinstalled-playwright`. This one draft PR carries the plan, the benchmark, the final workflow and the evidence. There is no separate implementation PR.

Keep the PR in **draft** until step 6. A draft PR skips the `pull_request` E2E run, so the only runs on this branch are the manual dispatches below.

## Single-PR implementation checklist

### 1. Baseline revision (A)

- [ ] Rebase the branch onto current `main` (main is rebase-merge only). The head is then **A**: docs only, so the workflow, app and tests are identical to `main`. No app code changes on A or B (spec §3.4).
- [ ] If `bun.lock` no longer pins `playwright@1.65.2`, change the candidate tag in step 2 to the new version. Confirm the exact tag exists; `tags/list` is paginated, so query the manifest instead: `curl -sfI -H 'Accept: application/vnd.oci.image.index.v1+json' -H 'Accept: application/vnd.docker.distribution.manifest.list.v2+json' https://mcr.microsoft.com/v2/playwright/manifests/v<version>-noble` must return 200.
- [ ] Freeze the baseline sample by dispatching all three runs back to back before any result arrives: `gh workflow run e2e-tests.yml --ref <branch>` ×3.
- [ ] Confirm three distinct run IDs whose `headSha` is A: `gh run list --workflow e2e-tests.yml --branch <branch> --event workflow_dispatch --json databaseId,headSha,status`. Each dispatch falls into its own run-ID concurrency group, so none of them cancels another.

### 2. Candidate revision (B)

- [ ] Commit one change to `.github/workflows/e2e-tests.yml`, exactly as in spec §3.1:
  - [ ] Add `container: { image: mcr.microsoft.com/playwright:v1.65.2-noble, options: --ipc=host }` to job `e2e`, with a one-line comment pointing at the README alignment note.
  - [ ] Remove `PLAYWRIGHT_BROWSERS_PATH: '0'` from the workflow `env`.
  - [ ] Set `DATABASE_URL: postgresql://postgres:postgres@postgres:5432/aquila_e2e?sslmode=disable`, with a short comment on the service hostname and why `sslmode=disable` is needed (spec §3.4).
  - [ ] Remove `ports:` from the `postgres` service. Keep its image, env and health options.
  - [ ] Replace `oven-sh/setup-bun@v2` with a `Setup Bun` step placed **after** `Setup Node.js`: `npm install -g --no-audit --no-fund bun@${{ env.BUN_VERSION }}`, then `which bun && bun --version && node --version`.
  - [ ] Delete the `Install Playwright browsers` step.
  - [ ] Change nothing else: triggers, concurrency, `if`, `runs-on`, `timeout-minutes`, job id, the remaining steps, `playwright.config.ts` and all app code stay as they are.
- [ ] Push B and dispatch candidate **attempt 1**. It counts whatever its outcome. While it runs, check that:
  - [ ] `Initialize containers` pulls the image and starts `postgres`.
  - [ ] The `Setup Bun` output, which runs after `setup-node` changes `PATH`, shows `bun` at Node 22's global prefix, Bun `1.3.1` and Node 22.x.
  - [ ] `Install dependencies` prints `bun install v1.3.1`.
  - [ ] Migrations and `progress-db.test.ts` pass with no SSL error.
  - [ ] Playwright starts without "Executable doesn't exist".
- [ ] As soon as attempt 1 reaches `Run Playwright tests`, freeze the candidate sample: dispatch attempts 2 and 3 on the same SHA without waiting for attempt 1's outcome, and confirm their `headSha`.
- [ ] **Setup iteration (the only exclusion):** attempt 1 fails before `Run Playwright tests` because of a diagnosed configuration error in the workflow (for example, `--ipc=host` rejected, so switch to `--shm-size=1g`; or `bun` missing from `PATH`). Record it separately (run, failing step, diagnosis), fix it in an actual new revision B′, and restart the count on B′. Everything else stays in the sample: a failed or flaky test, or an image-pull timeout or other infrastructure delay on an unchanged revision.

### 3. Collect measurements (all attempts, setup iterations listed separately)

Use `gh` and GitHub MCP. Any parsing helper lives in the session scratchpad. Commit no reporting script, reporter or ledger file.

- [ ] **Completeness:** an attempt is *complete* when `Run Playwright tests` finished and the HTML report uploaded. Record any other attempt as "did not reach Playwright" or "no report", with the reason; the [cited stalled job](https://github.com/cwchanap/aquila/actions/runs/49330889440/job/151799414375) is an example, since it skipped both tests and upload. An incomplete attempt counts toward aggregate runner time, is never read as a fast success, and is left out of the medians and the identity comparison.
- [ ] **Bounded replacement:** if an environment has fewer than three complete attempts, dispatch at most **one** replacement on the same SHA. If it still has fewer than three, the evidence is **inconclusive**. Go to step 5 as not adopted.
- [ ] **Step timings:** `gh run view <id> --json jobs`. Record job `startedAt` to `completedAt` (queue excluded) and a per-step breakdown: `Initialize containers`, checkout, `Setup Node.js`, `Setup Bun`, `Install dependencies`, release-gate tests, `Install Playwright browsers` (baseline only), migrations, real-Postgres tests, `Run Playwright tests` and the report upload.
- [ ] **Test identities:** download each report (`gh run download <id> -n e2e-playwright-report-<id>-<attempt>`) and read the data embedded in its `index.html`. For every test, compare across environments: project, file, full title, final outcome, and skip annotation where present. Equal counts per project are not enough, because two skips can swap places. Count retries separately, and check that each retried or failed test has its trace and screenshot links. Link each report next to its run.
- [ ] **Mechanism:** on each candidate log, `grep -c 'archive.ubuntu.com\|apt-get'` must be 0. On each baseline log, record the same count and how long the install took.
- [ ] **Cost**, from the same timings:
  - [ ] the median job execution time per environment over complete attempts;
  - [ ] the aggregate runner time per environment: the sum of the job durations of every attempt, incomplete ones included, with setup iterations shown separately;
  - [ ] **(a) Setup delta:** candidate `Initialize containers` + `Setup Node.js` + `Setup Bun`, compared with baseline `Initialize containers` + `Setup Bun` + `Setup Node.js` + `Install Playwright browsers`;
  - [ ] **(b) `Run Playwright tests` delta.** Compare it with the spread between baseline runs. If (b) is clearly positive, call it out as a permanent cost of running in the container.

### 4. Evidence branches (throwaway, not in the PR)

There is no mock-up (this is an infrastructure change), and the suite has no `toHaveScreenshot`. The six timed runs stay untouched. This one extra pair of runs captures screenshots, follows the whole journey in one session, and checks the app's own database connection.

- [ ] Create `hpa-1347-shots-native` from A and `hpa-1347-shots-image` from the candidate SHA. Add the same temporary commit to each:
  - [ ] In `playwright.config.ts`, set only `use.screenshot: 'on'`. Leave `testMatch` alone: each mobile project's own `testMatch` overrides the top-level one.
  - [ ] In `e2e-tests.yml`, change the test command to `bun run test:e2e tests/reader-visual.spec.ts tests/reader-crossroads.spec.ts tests/story-map.spec.ts tests/my-progress.spec.ts`. CLI file filters intersect with every project's `testMatch`. Add `packages/e2e/test-results/**` to the upload `path`.
  - [ ] **One continuous journey:** in `reader-crossroads.spec.ts`, extend `selects a route once and updates the URL, progress and story map` after its final story-map assertion, using the attachment pattern at lines 211–215. First attach a `journey-map.png` screenshot. Then, in the same page and without seeding, `page.goto('/en/progress')` and attach a `journey-progress.png` screenshot of the `train_adventure` row. Click that row's link (`a[data-story-id="train_adventure"]`, as `my-progress.spec.ts:235` does). Finally, assert `sceneUrl(taken.nextScene)` and `dialogueUrl(1)`, and that the visible passage shows "The air inside the car had gone still". Both environments run it on `chromium`, `mobile-chrome` and `mobile-safari`.
- [ ] On `hpa-1347-shots-image` only, add an **app connectivity check** step after `Run database migrations`. In `apps/web`, a `bun -e` one-off builds a `pg` `Pool` exactly as `db.ts:32-37` does (the URL plus `ssl: resolveSsl(connectionString)`). From one checked-out client it logs `connectionParameters.ssl`, which must be `false`, and runs `SELECT 1`. This is the evidence that the app's own connection settings reach the `postgres` service. The browser specs are UI coverage only: they simulate signed-in state and never query through the app's pool.
- [ ] Dispatch one run on each branch. Download both artifacts with `gh run download <id> -D <scratchpad>/<env>`.
- [ ] Pair the same test folders across the two environments, for desktop (`chromium`) and phone (`mobile-chrome` and `mobile-safari`): reader (`reader-visual`), choice (`crossroads-*.png`), map, progress row and Continue (the `journey-*` attachments plus `story-map` and `my-progress`). View each pair side by side with the image `Read` tool.
- [ ] Look into any font or rendering difference. List the fonts in each environment (an `fc-list` one-off step on the same branches if needed), and explain each difference and whether it can affect a layout assertion. Do not accept a difference without explaining it.
- [ ] Delete both throwaway branches after downloading. Mention the evidence in the PR body; commit no screenshot binaries.

### 5. Decide (spec §4) and finish the code

- [ ] Apply the three rules to the complete attempts: mechanism removed, identical tests with no new instability, and candidate median ≤ baseline median + 90s. Report the setup and Playwright-step deltas and the aggregate runner time next to them. If the evidence is inconclusive (step 3), the image is not adopted.
- [ ] **Adopted:** keep B. In the "Browsers: CI vs local" section of `packages/e2e/README.md`, replace the CI bullet with the image, the tag-alignment rule and the Dependabot fix from spec §3.5, and drop the `PLAYWRIGHT_BROWSERS_PATH=0` mention.
- [ ] **Not adopted:** restore `e2e-tests.yml` to `main`'s version (`git checkout origin/main -- .github/workflows/e2e-tests.yml`). The README stays unchanged.
- [ ] Either way, add a `## Results` section at the end of this plan with:
  - [ ] the decision (**adopted** or **not adopted**, or **inconclusive**) and the final configuration;
  - [ ] the run table below, with setup iterations in a separate table;
  - [ ] the medians, the setup and Playwright-step deltas, and the aggregate runner time per environment;
  - [ ] the identity comparison, the mechanism check, the connectivity check, the journey results and the screenshot findings;
  - [ ] if not adopted, a plain statement that the setup-stall problem is **still unresolved**.

| Env | Attempt | Run | Report | SHA | Result | Complete? | Job exec | Init containers | Setup Node + Bun | Browser install | Playwright step | Passed / skipped / flaky / failed | Retries |
| --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: |

### 6. Final PR run

- [ ] Mark the PR ready for review. Its `pull_request` E2E run on the final SHA is the required check.
- [ ] Verify with GitHub MCP that this run is green, along with build-and-lint and unit tests. Write the PR body with the decision, the results table, the medians and a link to the `## Results` section.

## E2E acceptance criteria (MCP)

All checks run through GitHub MCP, `gh` and image inspection on web/Linux. No human or native-device gate.

- [ ] **Runs and versions:** GitHub MCP shows every baseline and candidate attempt, plus any replacement and setup iteration, with run IDs and head SHAs (A for baseline, a single candidate SHA for the candidate). The candidate job's container is `mcr.microsoft.com/playwright:v1.65.2-noble` (or the re-pinned tag matching `bun.lock`). Every attempt counts from the first run on its SHA, whatever its outcome. Incomplete attempts appear with their reason.
- [ ] **Mechanism:** every candidate log has 0 `archive.ubuntu.com` or `apt-get` lines and no browser-install step. `Install dependencies` still runs `bun install --frozen-lockfile` and compiles stories.
- [ ] **Backend E2E:** in every complete candidate attempt, the release-gate unit tests, the drizzle migrations against the `postgres` service and the `AQUILA_PROGRESS_DB_TEST=1` real-repository suite run and pass (not skipped). The image evidence run's connectivity check logs `ssl: false` and a successful `SELECT 1` through the app's own `Pool` options. Signed-in browser specs count as UI coverage, not database evidence.
- [ ] **Suite identity:** compared across environments, the per-test records from the HTML reports match: project, file, full title, final outcome and skip annotation. Candidate failed and flaky tests and retries are no higher than the baseline's. Retried or failed tests have their trace and screenshot links. Every complete attempt's report is linked.
- [ ] **Reader journey in the candidate environment:** in the image evidence run, the extended crossroads test passes on `chromium`, `mobile-chrome` and `mobile-safari`. It goes from reading to a choice, the story map, the progress row, and Continue to `taken.nextScene` at its saved line, all in one session. *Deviation:* the agent's Browser MCP runs a browser on the agent's machine, not inside the CI container, so it cannot exercise the candidate environment. This in-container test is the executable proof.
- [ ] **Visual check:** the step 4 screenshot pairs from the native and image runs (desktop plus two phone projects; reader, choice, map, progress and Continue) have been inspected. Every font or rendering difference is explained, and none is accepted silently.
- [ ] **Decision:** the PR states **adopted**, **not adopted** or **inconclusive**. It compares the median job execution times with numbers, along with the setup and Playwright-step deltas and the aggregate runner time per environment. It says the apt download step is gone (adopted) or still present (otherwise). It claims no new P90/P99 figures and no zero future delays. If not adopted, it says the stall is still unresolved.
- [ ] **Final check:** the ready-for-review `pull_request` E2E run on the final SHA passes, and job `e2e` reports as the same required check.

## Results

**Decision: not adopted.** The candidate satisfies rules 1 and 2 but fails rule 3: median job execution is 853s against a limit of 830s (baseline 740s + 90s), 23s over. The final configuration is the native setup: `.github/workflows/e2e-tests.yml` is restored to `main`'s version, `packages/e2e/README.md` is unchanged, and the Playwright image is not used. The apt download step is still present on the native runner, and **the setup-stall problem is still unresolved**.

**Revisions:** baseline **A** = `3e02ef123cc7223616f557f1b42d86ad03d5de1b` (docs only; workflow, app and tests identical to `main`); candidate **B** = `753c1c8a7730255b222e33be177ff754e860a307` (workflow change on A; job `e2e` container `mcr.microsoft.com/playwright:v1.65.2-noble`, `--ipc=host`).

### Sample integrity

- **6/6 attempts complete:** `Run Playwright tests` finished and `Upload Playwright report` succeeded (`e2e-playwright-report-<run>-1` contains `index.html` + `data/`). 0 incomplete attempts, 0 replacements, 0 setup iterations. All six are attempt 1, `completed`/`success`, and each report's `commitHash` and `buildHref` match its run and SHA.
- Baseline A: the three runs were dispatched back to back at 04:50:26–29Z on A (runs created 04:50:27–30Z).
- Candidate B: attempt 1 reached `Run Playwright tests` at 04:54:16Z; attempts 2 and 3 were dispatched at 04:54:35Z and 04:54:37Z (runs created 04:54:37Z and 04:54:38Z) on B, without waiting for attempt 1's outcome. The first run on the fixed SHA counts.
- Job execution is job `startedAt` → `completedAt` (queue excluded), from second-granular GitHub API timestamps.

### Timed runs

| Env | Attempt | Run | Report | SHA | Result | Complete? | Job exec | Init containers | Setup Node + Bun | Browser install | Playwright step | Passed / skipped / flaky / failed | Retries |
| --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| baseline | 1 | [50582792832](https://github.com/cwchanap/aquila/actions/runs/50582792832) | [artifact](https://github.com/cwchanap/aquila/actions/runs/50582792832/artifacts/17348442811) | 3e02ef1 | success | yes | 698s | 23s | 4s | 29s | 615s | 385 / 45 / 0 / 0 | 0 |
| baseline | 2 | [50582795056](https://github.com/cwchanap/aquila/actions/runs/50582795056) | [artifact](https://github.com/cwchanap/aquila/actions/runs/50582795056/artifacts/17348299684) | 3e02ef1 | success | yes | 801s | 27s | 1s | 28s | 718s | 385 / 45 / 0 / 0 | 0 |
| baseline | 3 | [50582797169](https://github.com/cwchanap/aquila/actions/runs/50582797169) | [artifact](https://github.com/cwchanap/aquila/actions/runs/50582797169/artifacts/17348058839) | 3e02ef1 | success | yes | 740s | 24s | 7s | 40s | 641s | 385 / 45 / 0 / 0 | 0 |
| candidate | 1 | [50582988012](https://github.com/cwchanap/aquila/actions/runs/50582988012) | [artifact](https://github.com/cwchanap/aquila/actions/runs/50582988012/artifacts/17348743121) | 753c1c8 | success | yes | 853s | 49s | 5s | — | 766s | 385 / 45 / 0 / 0 | 0 |
| candidate | 2 | [50583139695](https://github.com/cwchanap/aquila/actions/runs/50583139695) | [artifact](https://github.com/cwchanap/aquila/actions/runs/50583139695/artifacts/17349276424) | 753c1c8 | success | yes | 974s | 42s | 5s | — | 894s | 385 / 45 / 0 / 0 | 0 |
| candidate | 3 | [50583141813](https://github.com/cwchanap/aquila/actions/runs/50583141813) | [artifact](https://github.com/cwchanap/aquila/actions/runs/50583141813/artifacts/17349260694) | 753c1c8 | success | yes | 729s | 52s | 9s | — | 641s | 385 / 45 / 0 / 0 | 0 |

Setup iterations (separate from the sample; none occurred):

| Env | Run | Failing step | Diagnosis | New revision |
| --- | --- | --- | --- | --- |
| — | — | — | — | — |

### Cost (medians over the 3 complete attempts per environment)

| Measure | Baseline (native) | Candidate (image) | Delta |
| --- | ---: | ---: | --- |
| Median job execution | 740s | 853s | **+113s** — limit 740s + 90s = 830s, **fails by 23s** |
| Setup median | 56s | 54s | **−2s** |
| — `Initialize containers` median | 24s | 49s | +25s |
| — `Setup Node.js` + `Setup Bun` median | 4s | 5s | +1s |
| — `Install Playwright browsers` median | 29s | removed | −29s |
| `Run Playwright tests` median | 641s (615–718, spread 103s) | 766s (641–894, spread 253s) | **+125s** |
| Aggregate runner time (all attempts) | 2239s (37m19s) | 2556s (42m36s) | **+317s** (5m17s) |

- The `Run Playwright tests` median delta of **+125s** exceeds the baseline spread of 103s, and the candidate median (766s) is 48s above the baseline maximum (718s). Per spec §4 this is clearly positive: it is called out as a **permanent per-run container cost** (IPC/CPU or similar overhead), separate from the one-time image pull included in `Initialize containers`.
- No P90/P99 figures are claimed — six runs cannot establish them — and nothing here guarantees zero future setup delays.

### Decision-rule checks (spec §4)

1. **Mechanism removed — PASS.** Every candidate log has 0 lines matching `archive.ubuntu.com|apt-get` (baseline: 209 each); candidate jobs and logs have no browser-install step. Candidate `Install dependencies` still runs `bun install --frozen-lockfile` (Bun 1.3.1) and compiles stories (`compiled 8 stories (870 scenes)`, exit 0) in all three attempts. Baseline `Install Playwright browsers` durations: 29s / 28s / 40s.
2. **Identical tests, no new instability — PASS.** Three complete attempts per environment. All **430** per-test records match across all six attempts on project, file, full title, final outcome and skip annotation (multisets exactly equal; missing 0, extra 0, no swapped skips). Every report: **385 passed / 45 skipped / 0 failed / 0 flaky / 0 retries** (chromium 206/10, mobile-chrome 90/17, mobile-safari 89/18). Candidate failed/flaky/retries are equal to baseline (all 0). The retried/failed trace-and-screenshot condition is vacuous: **0 tests were retried or failed** in any attempt, so there are no such cases and no exceptions.
3. **Acceptable cost — FAIL.** Candidate median job execution 853s > baseline median 740s + 90s = 830s, by 23s (delta +113s). Because not all three rules hold, the adoption condition is not met.

**Backend E2E in candidate attempts:** in all three complete candidate attempts the release-gate unit tests, the drizzle migrations against the `postgres` service, and the `AQUILA_PROGRESS_DB_TEST=1` real-repository suite ran and passed (step conclusions success, not skipped). Signed-in browser specs count as UI coverage only; the connectivity check below is the database evidence.

### Evidence runs (not part of the timed sample)

Throwaway branches `hpa-1347-shots-native` and `hpa-1347-shots-image` were deleted after downloading; no screenshot binaries were committed.

- **Native:** run [50585712072](https://github.com/cwchanap/aquila/actions/runs/50585712072) on temp commit `7c9d570274306b9e64ab8cb6abd4b892f3555af1`, success; report artifact [17350081172](https://github.com/cwchanap/aquila/actions/runs/50585712072/artifacts/17350081172) (`e2e-playwright-report-50585712072-1`).
- **Image:** run [50585717069](https://github.com/cwchanap/aquila/actions/runs/50585717069) on temp commit `c45b36444f48f5888bd76559924d17ab5882b3d7`, success; report artifact [17349907005](https://github.com/cwchanap/aquila/actions/runs/50585717069/artifacts/17349907005) (`e2e-playwright-report-50585717069-1`).
- **Connectivity (image run):** `App connectivity check` exited 0. Using the app's own `Pool` options (URL plus `resolveSsl()`, as in `db.ts:32-37`) with `DATABASE_URL=postgresql://postgres:postgres@postgres:5432/aquila_e2e?sslmode=disable`, it logged `connectionParameters.ssl = false` and `SELECT 1 = [{"ok":1}]`.
- **Narrowed suite (4 spec files × 3 projects):** 237 test records in both environments — 197 passed / 40 skipped / 0 failed / 0 flaky / 0 retries; identity multiset (project, file, full title, outcome) exactly equal.
- **Continuous reader journey** (`reader-crossroads.spec.ts`: reading → choice → story map → progress row → Continue to `taken.nextScene` at its saved line, one session): passed on `chromium`, `mobile-chrome` and `mobile-safari` in both environments, 0 retries.

### Visual check

- Visual acceptance: **Approved** for the infrastructure change, with two pre-existing test-timing caveats.
- **260 screenshot pairs** (desktop `chromium` plus `mobile-chrome` and `mobile-safari`; reader, choice, map, progress row and Continue) from the two report artifacts: 57 pixel-identical (40 skipped-test captures + 17 passing-test captures) and 203 differing, all with equal dimensions (0 dimension mismatches, 0 unpaired).
- Differences are explained: font-fallback glyph shapes and metrics (e.g. the `☰` menu glyph heavier/wider; `⋯` and triangle symbols; default 404 page system fonts; Japanese bilingual/furigana 7 and 10 pixels with max RGB delta 1), rasterization/compositing, animations/typewriter frames/smooth scrolling, the development toolbar, and a relative-time label ("4 seconds ago" vs "3 seconds ago"). No rendering or font difference was found that affects layout assertions; all layout and readiness assertions passed in both environments.
- Font inventory: native 88 unique font files vs image 48; 48 shared, 0 image-only, 40 native-only (DejaVu family 22 files + Lato family 18 files; the origin of those 40 files is unconfirmed from the captured logs). The native runner reported **Ubuntu 26.04.1**, not 24.04 noble as spec §3.2 assumed; the image is `noble` (24.04).
- Two pre-existing test-timing caveats, not container-specific layout regressions; the screenshots are not identical settled states:
  - Largest-AE pair `6a52483a8c` (1,445,723 changed pixels): the existing conditional-click race in `reader-visual.spec.ts:289–309` leaves native mobile Chrome on page 7/29 and image mobile Chrome on 8/29, with a different speaker/active portrait.
  - Safari mode-switch capture `630726d17e`: captured before portraits finished loading (background and portraits load independently; the test does not wait for portrait readiness), not a missing asset — other Safari captures and explicit readiness assertions show both portraits render in the image.
- The shared phone progress-row overflow (ending dots behind the Continue button / beyond the row edge) exists in both environments and was not introduced by the image.
