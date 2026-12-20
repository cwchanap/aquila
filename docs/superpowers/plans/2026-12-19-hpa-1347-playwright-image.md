# HPA-1347: Playwright image for E2E CI (implementation plan)

**Linear:** [HPA-1347](https://linear.app/cwchanap/issue/HPA-1347/evaluate-a-preinstalled-playwright-image-to-prevent-e2e-setup-stalls)
**Spec:** [`docs/superpowers/specs/2026-12-19-hpa-1347-playwright-image-design.md`](../specs/2026-12-19-hpa-1347-playwright-image-design.md)
**Branch / PR:** `jack65786656/hpa-1347-evaluate-a-preinstalled-playwright`. This one draft PR carries the plan, the benchmark, the final workflow and the evidence. There is no separate implementation PR.

Keep the PR in **draft** until step 6. A draft PR skips the `pull_request` E2E run, so the only runs on this branch are the manual dispatches below.

## Single-PR implementation checklist

### 1. Baseline revision (A)

- [ ] Rebase the branch onto current `main` (main is rebase-merge only).
- [ ] Commit the `resolveSsl()` change from spec §3.4. In `apps/web/src/lib/drizzle/connection.ts`, return `false` when `!isProduction && /sslmode=disable/i.test(connectionString)`, before the `requiresSsl` check. Add the two cases to `apps/web/src/lib/drizzle/__tests__/connection.test.ts`: a remote host with `sslmode=disable` and `NODE_ENV=test` returns `false`, and the same URL with `NODE_ENV=production` returns `{ rejectUnauthorized: true }`. Run `bun --filter web test src/lib/drizzle/__tests__/connection.test.ts`.
- [ ] The head is now **A**. The workflow is identical to `main`, and the app differs only by this code path, which the native runner never reaches.
- [ ] If `bun.lock` no longer pins `playwright@1.65.2`, change the candidate tag in step 2 to the new version. Confirm the exact tag exists; `tags/list` is paginated, so query the manifest instead: `curl -sfI -H 'Accept: application/vnd.oci.image.index.v1+json' -H 'Accept: application/vnd.docker.distribution.manifest.list.v2+json' https://mcr.microsoft.com/v2/playwright/manifests/v<version>-noble` must return 200.
- [ ] Dispatch three baseline runs back to back: `gh workflow run e2e-tests.yml --ref <branch>` ×3.
- [ ] Confirm three distinct run IDs whose `headSha` is A: `gh run list --workflow e2e-tests.yml --branch <branch> --event workflow_dispatch --json databaseId,headSha,status`. Each dispatch falls into its own run-ID concurrency group, so none of them cancels another.

### 2. Candidate revision (B)

- [ ] Commit one change to `.github/workflows/e2e-tests.yml`, exactly as in spec §3.1:
  - [ ] Add `container: { image: mcr.microsoft.com/playwright:v1.65.2-noble, options: --ipc=host }` to job `e2e`, with a one-line comment pointing at the README alignment note.
  - [ ] Remove `PLAYWRIGHT_BROWSERS_PATH: '0'` from the workflow `env`.
  - [ ] Set `DATABASE_URL: postgresql://postgres:postgres@postgres:5432/aquila_e2e?sslmode=disable`, with a short comment on the service hostname and why `sslmode=disable` is needed (spec §3.4).
  - [ ] Remove `ports:` from the `postgres` service. Keep its image, env and health options.
  - [ ] Replace `oven-sh/setup-bun@v2` with a `Setup Bun` step placed **after** `Setup Node.js`: `npm install -g --no-audit --no-fund bun@${{ env.BUN_VERSION }}`, then `which bun && bun --version && node --version`.
  - [ ] Delete the `Install Playwright browsers` step.
  - [ ] Change nothing else: triggers, concurrency, `if`, `runs-on`, `timeout-minutes`, job id, the remaining steps and `playwright.config.ts` all stay as they are.
- [ ] Push B and dispatch **one** smoke run. Check the log:
  - [ ] `Initialize containers` pulls the image and starts `postgres`.
  - [ ] The `Setup Bun` output, which runs after `setup-node` changes `PATH`, shows `bun` at Node 22's global prefix, Bun `1.3.1` and Node 22.x.
  - [ ] `Install dependencies` prints `bun install v1.3.1`.
  - [ ] Migrations and `progress-db.test.ts` pass with no SSL error.
  - [ ] Playwright starts without "Executable doesn't exist".
- [ ] If the smoke run fails on setup, record it as a setup iteration (link, failing step, cause), fix it within spec §3 (for example `--shm-size=1g` if `--ipc=host` is rejected), and push B′. If the failure is an SSL error, the step-1 change is wrong: fix it on A and run the baseline again, so the app code still matches on both sides.
- [ ] Once a smoke run passes on the final candidate SHA, it counts as candidate attempt 1. Dispatch attempts 2 and 3 on the same SHA and confirm their `headSha`.

### 3. Collect measurements (all six attempts, plus any setup iterations)

Use `gh` and GitHub MCP only. Commit no reporting script or ledger file.

- [ ] Step timings: `gh run view <id> --json jobs`. Take job `startedAt` to `completedAt` (queue excluded) and the durations of `Initialize containers`, checkout, the Bun and Node setup steps, `Install dependencies`, release-gate tests, browser install (baseline only), migrations, real-Postgres tests, `Run Playwright tests` and the report upload.
- [ ] Outcomes from `gh run view <id> --log`: the list reporter's final summary (passed, skipped, flaky, failed), passed and skipped counts per project (count the `[chromium]`, `[mobile-chrome]` and `[mobile-safari]` result lines), and any retry lines.
- [ ] Mechanism check on each candidate log: `grep -c 'archive.ubuntu.com\|apt-get'` must be 0. On each baseline log, record the same count and how long the install took.
- [ ] Confirm the report artifact `e2e-playwright-report-<run_id>-<attempt>` exists for every run.
- [ ] Split the cost (spec §4) using medians from those same timings:
  - [ ] **(a) Setup delta:** candidate `Initialize containers` + `Setup Node.js` + `Setup Bun`, compared with baseline `Initialize containers` + `Setup Bun` + `Setup Node.js` + `Install Playwright browsers`.
  - [ ] **(b) `Run Playwright tests` delta.** Compare it with the spread between baseline runs. If (b) is clearly positive, call it out as a permanent cost of running in the container.

### 4. Screenshot evidence pair (throwaway branches, not in the PR)

There is no mock-up (this is an infrastructure change), and the suite has no `toHaveScreenshot`. So capture the existing reader, choice, map and progress flows in each environment once:

- [ ] Create `hpa-1347-shots-native` from A and `hpa-1347-shots-image` from the candidate SHA. Add the same temporary commit to each:
  - [ ] In `playwright.config.ts`, set only `use.screenshot: 'on'`. Leave `testMatch` alone: each mobile project's own `testMatch` overrides the top-level one, so narrowing the top level would still run `reader-mobile` and `endings` on mobile.
  - [ ] In `e2e-tests.yml`, change the test command to `bun run test:e2e tests/reader-visual.spec.ts tests/reader-crossroads.spec.ts tests/story-map.spec.ts tests/my-progress.spec.ts`. CLI file filters intersect with every project's `testMatch`. Also add `packages/e2e/test-results/**` to the upload `path`, so the screenshots land in readable, per-project folders. `reader-crossroads.spec.ts` already attaches `crossroads-*.png` to the report, so use those as well.
- [ ] Dispatch one run on each branch. Download both with `gh run download <id> -D <scratchpad>/<env>`.
- [ ] Pair the same test folders across the two environments, for desktop (`chromium`) and phone (`mobile-chrome` and `mobile-safari`): reader (`reader-visual`), choice (`reader-crossroads`), map (`story-map`) and saved progress with Continue (`my-progress`). View each pair side by side with the image `Read` tool.
- [ ] Look into any font or rendering difference. List the fonts in each environment (`fc-list` in a one-off step on the same throwaway branches if needed), and explain each difference and whether it can affect a layout assertion. Do not accept a difference without explaining it.
- [ ] Delete both throwaway branches after downloading. Mention the evidence in the PR body; commit no screenshot binaries.

### 5. Decide (spec §4) and finish the code

- [ ] Compute the median job execution for each environment and apply all three rules: mechanism removed, unchanged suite with no new instability, and candidate median ≤ baseline median + 90s. Report the setup delta and the Playwright-step delta next to the total.
- [ ] **Adopted:** keep B. In the "Browsers: CI vs local" section of `packages/e2e/README.md`, replace the CI bullet with the image, the tag-alignment rule and the Dependabot fix from spec §3.5, and drop the `PLAYWRIGHT_BROWSERS_PATH=0` mention.
- [ ] **Rejected:** restore `e2e-tests.yml` to `main`'s version (`git checkout origin/main -- .github/workflows/e2e-tests.yml`). The README stays unchanged.
- [ ] Either way, add a `## Results` section at the end of this plan containing: the decision (**adopted** or **not adopted**), the final configuration, the run table below, the medians with the total, setup and Playwright-step deltas, the mechanism-check result and the screenshot findings. The `resolveSsl()` change from step 1 stays in either case: it is correct on its own and covered by tests. If rejected, state that the setup-stall problem is **still unresolved**.

| Env | Attempt | Run | SHA | Result | Job exec | Init containers | Bun + Node | Browser install | Playwright step | Passed / skipped / flaky / failed |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |

### 6. Final PR run

- [ ] Mark the PR ready for review. Its `pull_request` E2E run on the final SHA is the required check.
- [ ] Verify with GitHub MCP that this run is green, along with build-and-lint and unit tests. Write the PR body with the decision, the results table, the medians and a link to the `## Results` section.

## E2E acceptance criteria (MCP)

All checks run through GitHub MCP, `gh` and image inspection on web/Linux. No human or native-device gate.

- [ ] **Runs and versions:** GitHub MCP shows the three baseline and three candidate runs (plus any setup iterations) with their run IDs and head SHAs (A for baseline, a single candidate SHA for the candidate), and that the candidate job's container is `mcr.microsoft.com/playwright:v1.65.2-noble` (or the re-pinned tag matching `bun.lock`). The PR's results table has full step timings and outcomes for every attempt, failures included.
- [ ] **Mechanism:** every candidate log has 0 `archive.ubuntu.com` or `apt-get` lines and no browser-install step. `Install dependencies` still runs `bun install --frozen-lockfile` and compiles stories.
- [ ] **Backend E2E:** in every candidate run, the release-gate unit tests, the drizzle migrations against the `postgres` service and the `AQUILA_PROGRESS_DB_TEST=1` real-Postgres suite run and pass (not skipped). Signed-in specs (auth, progress, bookmarks) pass against the same database through `resolveSsl()`'s `sslmode=disable` path. The new `connection.test.ts` cases pass in the Unit Tests workflow.
- [ ] **Suite identity:** candidate and baseline runs show the same three projects, the same passed and skipped counts per project, and the same skip reasons. Candidate flaky, failed and retry counts are no higher than the baseline's. The HTML report artifact uploads in every run.
- [ ] **Reader flow in the candidate environment:** in every candidate run, the existing `reader-visual`, `reader-crossroads`, `story-map` and `my-progress` specs pass on `chromium`, `mobile-chrome` and `mobile-safari`. Together they cover reading, then a choice, then the story map, then saved progress and Continue. *Deviation:* the agent's Browser MCP runs a browser on the agent's machine, not inside the CI container, so it cannot exercise the candidate environment. The suite running inside the container is the executable proof, and step 4 supplies the visual check.
- [ ] **Visual check:** the step 4 screenshot pairs (desktop plus two phone projects; reader, choice, map and progress) from native and image runs have been inspected. Every font or rendering difference is explained, and none is accepted silently.
- [ ] **Decision:** the PR states **adopted** or **not adopted**, compares the median job execution times (with the numbers, plus the setup and Playwright-step deltas), and says the apt download step is gone (adopted) or still present (rejected). It does not claim new P90/P99 figures or zero future delays. A rejected PR says the stall is still unresolved.
- [ ] **Final check:** the ready-for-review `pull_request` E2E run on the final SHA passes, and job `e2e` reports as the same required check.
