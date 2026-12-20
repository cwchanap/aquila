# HPA-739: E2E apt package cache and install bound (implementation plan)

**Linear:** [HPA-739](https://linear.app/cwchanap/issue/HPA-739/prevent-e2e-ci-apt-setup-stalls-playwright-image-rejected)
**Spec:** [`docs/superpowers/specs/2026-12-20-hpa-739-e2e-apt-stall-design.md`](../specs/2026-12-20-hpa-739-e2e-apt-stall-design.md)
**Branch / PR:** `jack65786656/hpa-739-prevent-e2e-ci-apt-setup-stalls`. This one draft PR carries the spec, the plan, the workflow change and the evidence.

Keep the PR in **draft** until step 6. A draft PR skips the `pull_request` E2E run, so the only E2E runs are the dispatches below. Each dispatch gets its own run-ID concurrency group, so none cancels another.

Commands use `B=jack65786656/hpa-739-prevent-e2e-ci-apt-setup-stalls`.

## Single-PR implementation checklist

### 1. Workflow change

- [ ] Rebase onto current `main` (rebase-merge only). Confirm `.github/workflows/e2e-tests.yml` still has the native `Install Playwright browsers` step from spec §1.
- [ ] Apply spec §3.1 exactly:
  - [ ] Add `Prepare apt package cache` (`id: apt-key`) and `Cache apt packages` (`actions/cache@v6`) right before `Install Playwright browsers`.
  - [ ] On `Install Playwright browsers`: add `timeout-minutes: 10`, turn `run` into a block, and add `sudo apt-get autoclean` after the install command.
  - [ ] Change nothing else (spec §3.1, last paragraph).
- [ ] Parse check: `bun -e 'Bun.YAML.parse(await Bun.file(".github/workflows/e2e-tests.yml").text())'` exits 0. Then `git diff main -- .github/workflows/e2e-tests.yml` shows only the two new steps and the install-step edits.
- [ ] Commit `ci(HPA-739): cache apt packages for the E2E browser install` and push.

### 2. Cold run (R1)

- [ ] `gh cache list --ref "refs/heads/$B" --key e2e-apt-` is empty.
- [ ] `gh workflow run e2e-tests.yml --ref "$B"`, then wait for the run to finish.
- [ ] From `gh run view <id> --log`, record:
  - [ ] `Prepare apt package cache` wrote a key of the form `e2e-apt-<ImageOS>-<YYYY>-W<ww>`, and `Cache apt packages` logged `Cache not found for input keys`.
  - [ ] apt's `N upgraded, M newly installed` line and `Need to get <N> MB of archives`.
  - [ ] `Post Cache apt packages` logged `Cache saved with key: <key>`. `gh cache list --ref "refs/heads/$B" --key e2e-apt-` shows that key with a size close to `<N> MB`.
  - [ ] Every step succeeded and `e2e-playwright-report-<run>-1` uploaded.

### 3. Warm runs (R2–R4)

- [ ] After R1 completes, dispatch three runs back to back (`gh workflow run e2e-tests.yml --ref "$B"` ×3).
- [ ] In each run's log:
  - [ ] `Cache restored from key: <R1 key>`.
  - [ ] `Need to get 0 B/<N> MB of archives`, and the same `N upgraded, M newly installed` as R1.
  - [ ] No `Cache saved` in `Post Cache apt packages` (an exact hit skips saving).
  - [ ] Every step succeeded and the report uploaded.
- [ ] Run R1–R4 within one ISO week (Monday to Sunday, UTC). If a warm run's key still differs from R1's because the week changed mid-sample, record it. It still counts toward cost (rule 3). Dispatch one replacement so three runs can be checked against rule 1.

### 4. Simulated stall (S1, throwaway branch)

- [ ] `git switch -c hpa-739-stall-sim "$B"`. Commit one throwaway step right before `Install Playwright browsers`:

  ```yaml
  - name: Simulate mirror stall (throwaway, HPA-739)
    run: |
      sudo apt-get update   # indexes at full speed, as in the stalled run
      printf 'Acquire::http::Dl-Limit "40";\nAcquire::https::Dl-Limit "40";\n' | sudo tee /etc/apt/apt.conf.d/99-sim-stall
  ```

  This branch has no cache entry: it can't read `$B`'s caches, and `main` has none. So S1 is a cold run.
- [ ] Push and run `gh workflow run e2e-tests.yml --ref hpa-739-stall-sim`.
- [ ] Check the run:
  - [ ] apt's `Get:` lines arrive at about 40 KB/s (for example, a 3–4 MB file takes about 90s).
  - [ ] `Install Playwright browsers` ends with a timeout error about 10 minutes after it starts, and the later steps are skipped.
  - [ ] The job concludes `failure`, with execution time (`startedAt` → `completedAt`) ≤ 15 min.
  - [ ] `gh cache list --ref refs/heads/hpa-739-stall-sim --key e2e-apt-` is empty.
- [ ] If the downloads were not throttled, `Dl-Limit` didn't apply: record rule 2 as unverified instead of passing it.
- [ ] Delete the branch: `git push origin --delete hpa-739-stall-sim` and `git branch -D hpa-739-stall-sim`.

### 5. Baseline and cost

- [ ] **Baseline:** take the last 10 successful `push` runs of `e2e-tests.yml` on `main` (`gh run list --workflow e2e-tests.yml --branch main --event push --status success --limit 10 --json databaseId`). For each, read job `e2e`'s `Install Playwright browsers` duration from `gh run view <id> --json jobs` (step `startedAt` → `completedAt`). Record all 10 values with their run IDs, and the median.
- [ ] **Candidate:** for R2–R4, sum the durations of `Prepare apt package cache`, `Cache apt packages`, `Install Playwright browsers` and `Post Cache apt packages` (the post step runs on every warm run, even though it skips saving), then take the median.
- [ ] Also report R1's setup and its `Post Cache apt packages` duration. That is the one-time save per ISO week, reported but not part of rule 3.
- [ ] **Coverage:** for each of R1–R4, read the Playwright summary lines at the end of `Run Playwright tests` in the job log (`N passed`, `N skipped`, and `N flaky` / `N failed` if any). Compare them with the same lines in `main`'s latest successful run at the merge base. Then confirm the `e2e-playwright-report-<run>-1` artifact exists (`gh run view <id> --json` or `gh api .../artifacts`). There's no need to download the reports.

### 6. Decide, document, finish

- [ ] Apply spec §4:
  - [ ] **All rules pass:** keep the change.
  - [ ] **Rule 1 or 3 fails:** remove the two cache steps and the `autoclean` line, keep `timeout-minutes: 10`, and commit `ci(HPA-739): bound the E2E browser install (cache not adopted)`.
  - [ ] **Rule 2 fails:** fix the timeout placement and repeat step 4 once.
- [ ] Fill in **Results** below and commit it.
- [ ] Mark the PR ready. Its `pull_request` E2E run is cold in its own scope and must pass. The GitHub MCP `pull_request_read` check runs must show `e2e` successful.
- [ ] **After merge:** the first `push` run on `main` saves `e2e-apt-…` (`gh cache list --ref refs/heads/main --key e2e-apt-`). The next PR or `main` run logs `Cache restored from key:` and `Need to get 0 B/`. Post both run links on HPA-739.

## E2E acceptance criteria (agent-run, no human steps)

An agent runs every check with the GitHub MCP (`pull_request_read` for check runs and status) and the `gh` CLI for Actions runs, logs, caches and artifacts. The GitHub MCP connector has no Actions-log tool.

- [ ] **Mirror bytes removed (rule 1):** R2–R4 each restore R1's exact key, show `Need to get 0 B/<N> MB of archives`, and install the same package set as R1.
- [ ] **Stall bounded (rule 2):** S1, throttled to 40 KB/s with a cold cache, times out at `Install Playwright browsers` after 10 minutes, the job ends within 15 minutes, and no cache entry is saved.
- [ ] **No regression (rule 3):** the R2–R4 median setup, including `Post Cache apt packages`, is ≤ the baseline median install + 10s. All 10 baseline values are listed.
- [ ] **Backend E2E unchanged (rule 4):** in R1–R4 and the PR's `pull_request` run, the release-gate unit tests, `drizzle:migrate` against the `postgres` service, the `AQUILA_PROGRESS_DB_TEST=1` real-Postgres suite and the full three-project Playwright suite all pass, and the report artifact uploads. The job log's Playwright totals equal `main`'s.
- [ ] **UI:** no app or UI files change, so `git diff main --stat` lists only `.github/workflows/e2e-tests.yml` and these two docs. Visual parity is N/A. The suite's existing screenshot-based reader specs run unchanged in every run above.
- [ ] **Single platform:** Linux GitHub-hosted runner only. The change is CI-only.

## Results

_To fill in at step 6._

| Run | Kind | Run link | Key | Cache | `Need to get` | Upgraded / new | Prepare + restore + install | Post step | Job exec | Passed / skipped / flaky / failed |
| --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | --- |
| R1 | cold | | | miss → saved | | | | | | |
| R2 | warm | | | hit | | | | | | |
| R3 | warm | | | hit | | | | | | |
| R4 | warm | | | hit | | | | | | |
| S1 | simulated stall | | | miss, not saved | | | timed out at | — | | — |

- Baseline `Install Playwright browsers`, last 10 `main` pushes (run ID: seconds), then the median:
- Rule 1: · Rule 2: · Rule 3: · Rule 4:
- Decision:
