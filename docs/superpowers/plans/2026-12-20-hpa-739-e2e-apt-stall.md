# HPA-739: E2E apt package cache and install bound (implementation plan)

**Linear:** [HPA-739](https://linear.app/cwchanap/issue/HPA-739/prevent-e2e-ci-apt-setup-stalls-playwright-image-rejected)
**Spec:** [`docs/superpowers/specs/2026-12-20-hpa-739-e2e-apt-stall-design.md`](../specs/2026-12-20-hpa-739-e2e-apt-stall-design.md)
**Branch / PR:** `jack65786656/hpa-739-prevent-e2e-ci-apt-setup-stalls`. This one draft PR carries the spec, the plan, the workflow change and the evidence.

Keep the PR in **draft** until step 6. A draft PR skips the `pull_request` E2E run, so the only E2E runs are the dispatches below. Each dispatch gets its own run-ID concurrency group, so none cancels another.

Commands use `B=jack65786656/hpa-739-prevent-e2e-ci-apt-setup-stalls` and these two helpers, which read a run's log. On a normal `main` run, both return the same 191 pairs:

```bash
# Package/version pairs apt installed (from dpkg's "Unpacking <pkg>[:arch] (<version>)" lines).
pairs() { gh run view "$1" --log | sed -n 's/.*Unpacking \([^ :]*\)[^ ]* (\([^)]*\)).*/\1 \2/p' | sort -u; }
# Package/version pairs apt downloaded (from its .deb "Get:" lines).
gets()  { gh run view "$1" --log | sed -n 's/.*Get:[0-9]* http[^ ]* [^ ]* [^ ]* \([^ ]*\) [^ ]* \([^ ]*\) \[.*/\1 \2/p' | sort -u; }
```

## Single-PR implementation checklist

### 1. Workflow change

- [x] Rebase onto current `main` (rebase-merge only). Confirm `.github/workflows/e2e-tests.yml` still has the native `Install Playwright browsers` step from spec §1. (Already satisfied at execution: `origin/main` was the merge base, so no rewrite was needed.)
- [x] Apply spec §3.1 exactly:
  - [x] Add `Prepare apt package cache` (`id: apt-key`) and `Cache apt packages` (`actions/cache@v6`) right before `Install Playwright browsers`.
  - [x] On `Install Playwright browsers`: add `timeout-minutes: 10`, turn `run` into a block, and add archive pruning after the install command. (Initially `sudo apt-get autoclean`; lifecycle probing showed that was ineffective for ubuntu26 `amd64v3` archives, so `7a0a63aa` replaced it with installed-version pruning.)
  - [x] Change nothing else (spec §3.1, last paragraph).
- [x] Parse check: `bun -e 'Bun.YAML.parse(await Bun.file(".github/workflows/e2e-tests.yml").text())'` exits 0. Then `git diff main -- .github/workflows/e2e-tests.yml` shows only the two new steps and the install-step edits.
- [x] Commit `ci(HPA-739): cache apt packages for the E2E browser install` and push.

### 2. Cold run (R1)

- [x] `gh cache list --ref "refs/heads/$B" --key e2e-apt-` is empty. (Performed; the raw output capture is missing — see the evidence limitation below.)
- [x] `gh workflow run e2e-tests.yml --ref "$B"`, then wait for the run to finish.
- [x] From `gh run view <id> --log`, record:
  - [x] `Prepare apt package cache` wrote a key of the form `e2e-apt-<ImageOS>-<YYYY>-W<ww>`, and `Cache apt packages` logged `Cache not found for input keys`.
  - [x] The runner image version (the `Runner Image` group's `Version:` line), apt's `Need to get <N> MB of archives`, and `pairs <R1>` (R1 is the **seed**).
  - [x] `Post Cache apt packages` logged `Cache saved with key: <key>`. `gh cache list --ref "refs/heads/$B" --key e2e-apt-` shows that key with a size close to `<N> MB`.
  - [x] Every step succeeded and `e2e-playwright-report-<run>-1` uploaded.

### 3. Warm runs (R2–R4)

- [x] After R1 completes, dispatch three runs back to back (`gh workflow run e2e-tests.yml --ref "$B"` ×3).
- [x] A warm run is **comparable** if it logs `Cache restored from key: <seed key>` and runs on the seed's runner image version. For each comparable run:
  - [x] `comm -12 <(pairs <seed>) <(gets <run>)` is empty: no seed pair is downloaded again (rule 1).
  - [x] `comm -13 <(pairs <seed>) <(gets <run>)` lists the **drift**: versions published since the seed. Record those pairs, `Need to get X/Y`, and the time between the first and last drift `Get:` lines. With no drift, the log shows `Need to get 0 B/<N> MB of archives`.
  - [x] There is no `Cache saved` in `Post Cache apt packages` (an exact hit skips saving), every step succeeded, and the report uploaded.
- [ ] An **incomparable** run (different key or image version) is recorded but not counted. Dispatch a replacement, at most two in total. (Not applicable — none occurred.)
- [x] Keep R1–R4 within one ISO week (Monday to Sunday, UTC). If the week changes mid-sample, the old key is no longer an exact hit, though its files may still come back through the `restore-keys` prefix — a prefix restoration, not a comparable exact hit, so it doesn't count toward the three warm runs. The first successful run that saves the new key becomes the new seed, so record `pairs` for it and collect three exact hits against it.
- [ ] If three comparable warm runs still can't be collected, rules 1 and 3 are **inconclusive**. Keep the PR in draft and report; don't fall back. (Not applicable — three comparable runs were collected.)

### 4. Simulated stall (S1, throwaway branch)

- [x] `git switch -c hpa-739-stall-sim "$B"`. Commit one throwaway step right before `Install Playwright browsers`:

  ```yaml
  - name: Simulate mirror stall (throwaway, HPA-739)
    run: |
      sudo apt-get update   # indexes at full speed, as in the stalled run
      printf 'Acquire::http::Dl-Limit "40";\nAcquire::https::Dl-Limit "40";\n' | sudo tee /etc/apt/apt.conf.d/99-sim-stall
  ```

  This branch has no cache entry: it can't read `$B`'s caches, and `main` has none. So S1 is a cold run.
- [x] Push and run `gh workflow run e2e-tests.yml --ref hpa-739-stall-sim`.
- [x] Check the run:
  - [x] apt's `Get:` lines arrive at about 40 KB/s (for example, a 3–4 MB file takes about 90s).
  - [x] `Install Playwright browsers` fails with a timeout error about 10 minutes after it starts. The runner records a step timeout as a failure.
  - [x] `Run database migrations`, `Run reading-progress real-Postgres tests` and `Run Playwright tests` are skipped. `Upload Playwright report` may still run (it has `if: !cancelled()`) and warn that no files were found. That is expected.
  - [x] The job concludes `failure`, with execution time (`startedAt` → `completedAt`) ≤ 15 min.
  - [x] `Post Cache apt packages` saves nothing, and `gh cache list --ref refs/heads/hpa-739-stall-sim --key e2e-apt-` is empty.
- [ ] If the downloads were not throttled, `Dl-Limit` didn't apply: record rule 2 as unverified instead of passing it, and keep the PR in draft (step 6). (Not applicable — throttling was verified.)
- [x] Delete the branch: `git push origin --delete hpa-739-stall-sim` and `git branch -D hpa-739-stall-sim`.

### 5. Baseline and cost

- [x] **Baseline:** take the last 10 successful `push` runs of `e2e-tests.yml` on `main` (`gh run list --workflow e2e-tests.yml --branch main --event push --status success --limit 10 --json databaseId`). For each, read job `e2e`'s `Install Playwright browsers` duration from `gh run view <id> --json jobs` (step `startedAt` → `completedAt`). Record all 10 values with their run IDs, and the median.
- [x] **Candidate:** for the three comparable warm runs, sum the durations of `Prepare apt package cache`, `Cache apt packages`, `Install Playwright browsers` and `Post Cache apt packages` (the post step runs on every warm run, even though it skips saving), then take the median. Show each run's drift time next to it, so the sum can be read with and without drift.
- [x] Also report R1's setup and its `Post Cache apt packages` duration. That is the one-time save per ISO week, reported but not part of rule 3.
- [x] **Coverage:** for each of R1–R4, read the Playwright summary lines at the end of `Run Playwright tests` in the job log (`N passed`, `N skipped`, and `N flaky` / `N failed` if any). Compare them with the same lines in `main`'s latest successful run at the merge base. Then confirm the `e2e-playwright-report-<run>-1` artifact exists (`gh run view <id> --json` or `gh api .../artifacts`). There's no need to download the reports.

### 6. Decide, document, finish

- [x] Apply spec §4:
  - [ ] **All rules pass:** keep the change (**cache path**).
  - [ ] **Rule 1 or 3 fails:** remove the cache prepare/restore/save steps and the archive validation, pruning and fingerprint logic, keep `timeout-minutes: 10`, and commit `ci(HPA-739): bound the E2E browser install (cache not adopted)` (**timeout-only path**).
  - [ ] **Rule 1 or 3 inconclusive:** keep the PR in draft and report. Neither path is chosen.
  - [ ] **Rule 2 fails:** fix the timeout placement and repeat step 4 once.
  - [x] **Rule 2 unverified, or rule 4 fails:** keep the PR in draft and report, whichever path was chosen.
- [x] Fill in **Results** below and commit it.
- [ ] **Both paths:** mark the PR ready only after all applicable readiness gates pass, or an authorized human formally waives or changes a failed gate. Its `pull_request` E2E run uses the final PR SHA and the chosen workflow, and it must pass: the GitHub MCP `pull_request_read` check runs must show `e2e` successful. On the cache path that run is not assumed cold: earlier runs in the same PR cache scope can seed it. Cold-cache timeout behavior is covered by S1; production cold-cache observation is qualified in the post-merge check below. On the timeout-only path the install step must still show the 10-minute timeout.
- [ ] **After merge, cache path only:** identify the `push` run on `main` that actually saves the first `e2e-apt-…` entry (`gh cache list --ref refs/heads/main --key e2e-apt-`). Overlapping `main` pushes use separate concurrency groups, so do not assume the nominally first post-merge push is cold: count cold-seed evidence only if the saving run's restore step logs `Cache not found for input keys`; otherwise record it only as publication evidence. A later `main` run must log `Cache restored from key:` for that entry and re-download none of its pairs. Post both run links on HPA-739. The timeout-only path has no cache logs to check.

## E2E acceptance criteria (agent-run, no human steps)

An agent runs every check with the GitHub MCP (`pull_request_read` for check runs and status) and the `gh` CLI for Actions runs, logs, caches and artifacts. The GitHub MCP connector has no Actions-log tool.

- [x] **Cached packages reused (rule 1):** three comparable warm runs restore the seed's exact key on the seed's image version, and `comm -12 <(pairs <seed>) <(gets <run>)` is empty for each. Drift is listed separately with its bytes and time.
- [x] **Stall bounded (rule 2):** S1, throttled to 40 KB/s with a cold cache, fails `Install Playwright browsers` on its 10-minute timeout. Migrations and tests are skipped, the job ends within 15 minutes, and no cache entry is saved.
- [x] **No regression (rule 3):** the comparable warm runs' median setup, including `Post Cache apt packages`, is ≤ the baseline median install + 10s. All 10 baseline values are listed.
- [ ] **Backend E2E unchanged (rule 4):** in R1–R4, any replacement runs, and the PR's final `pull_request` run, the release-gate unit tests, `drizzle:migrate` against the `postgres` service, the `AQUILA_PROGRESS_DB_TEST=1` real-Postgres suite and the full three-project Playwright suite all pass, and the report artifact uploads. The job log's Playwright totals equal `main`'s.
- [x] **UI:** no app or UI files change, so `git diff main --stat` lists only `.github/workflows/e2e-tests.yml` and these two docs. Visual parity is N/A. The suite's existing screenshot-based reader specs run unchanged in every run above.
- [x] **Single platform:** Linux GitHub-hosted runner only. The change is CI-only.

## Results

| Run | Kind | Run link | Image version | Key | Cache | `Need to get` | Seed pairs re-downloaded | Drift pairs / time | Prepare + restore + install | Post step | Job exec | Passed / skipped / flaky / failed |
| --- | --- | --- | --- | --- | --- | --- | ---: | --- | ---: | ---: | ---: | --- |
| R1 | cold (seed) | https://github.com/cwchanap/aquila/actions/runs/50669457390 | 20261214.36.1 | e2e-apt-ubuntu26-2026-W51 | miss → saved | 140 MB | — | — | 28.0s | 3.0s | 836.0s | 385 / 45 / 0 / 0 |
| R2 | warm | https://github.com/cwchanap/aquila/actions/runs/50672514827 | 20261214.36.1 | e2e-apt-ubuntu26-2026-W51 | hit | 0 B/140 MB | 0 | none | 40.0s | 0.0s | 849.0s | 385 / 45 / 0 / 0 |
| R3 | warm | https://github.com/cwchanap/aquila/actions/runs/50672517255 | 20261214.36.1 | e2e-apt-ubuntu26-2026-W51 | hit | 0 B/140 MB | 0 | none | 27.0s | 0.0s | 1023.0s | 385 / 45 / 0 / 0 |
| R4 | warm | https://github.com/cwchanap/aquila/actions/runs/50672519590 | 20261214.36.1 | e2e-apt-ubuntu26-2026-W51 | hit | 0 B/140 MB | 0 | none | 27.0s | 0.0s | 1036.0s | 383 / 45 / 2 / 0 |
| S1 | simulated stall | https://github.com/cwchanap/aquila/actions/runs/50675368542 | 20261214.36.1 | e2e-apt-ubuntu26-2026-W51 | miss, not saved | 140 MB | — | — | timed out at 612.0s | skipped | 665.0s | — |

- Baseline `Install Playwright browsers`, the last 10 successful `e2e-tests.yml` `push` runs on `main` (run ID: seconds), then the median: 50596283788: 42s · 50568810043: 26s · 50499113843: 29s · 49072798148: 33s · 49031472616: 34s · 48939314596: 39s · 48921937926: 28s · 48724115787: 32s · 48700858068: 41s · 48687033962: 146s — median 33.5s.
- Rule 1 **PASS**: R2–R4 each restored `e2e-apt-ubuntu26-2026-W51` on image 20261214.36.1 (exact hit, `Cache hit occurred … not saving cache`); each logged `Need to get 0 B/140 MB of archives.`, had 0 helper-extracted `.deb` gets, `comm -12 pairs(seed) gets(run)` = 0 re-downloaded seed pairs, and `comm -13` drift empty — installed pairs identical to the seed's 191. Rule 2 **PASS**: S1 (run 50675368542 on throwaway branch `hpa-739-stall-sim`, deleted after the run) was a verified cold run (`Cache not found for input keys`), apt `.deb` `Get:` throughput measured ~40.9 kB/s under `Acquire::http::Dl-Limit "40"` / `Acquire::https::Dl-Limit "40"`, `Install Playwright browsers` failed `timed out after 10 minutes` at 612.0s, `Run database migrations` / `Run reading-progress real-Postgres tests` / `Run Playwright tests` skipped, `Upload Playwright report` ran under `!cancelled()` and warned it found no files, job `failure` at 665.0s ≤ 15 min, `Post Cache apt packages` skipped and `gh cache list` + the Caches API confirmed no `e2e-apt-` entry was saved. Rule 3 **PASS**: warm setup sums (Prepare + Cache + Install + Post) R2 40.0s / R3 27.0s / R4 27.0s, median 27.0s ≤ baseline median install 33.5s + 10s = 43.5s, each with no drift; R1 one-time weekly save cost: setup 28.0s + `Post Cache apt packages` 3.0s. Rule 4 **FAIL**: R4's Playwright summary `383 passed / 45 skipped / 2 flaky / 0 failed` does **not** equal merge-base main run 50596283788's `385 passed / 45 skipped / 0 flaky / 0 failed` — the two flaky tests (30s-timeout retries that passed) move 2 tests out of `passed` into `flaky`, so the summary categories differ even though 0 failed and the job succeeded; R1–R3 match main exactly and all four `e2e-playwright-report-<run>-1` artifacts exist, but rule 4 requires equal totals in every non-simulated run. No final PR `pull_request` run existed at that point: the rule-4 failure kept the PR in draft, and draft PRs skip `pull_request` runs.
- Decision: **cache path retained; PR remained draft — not adopted for readiness at that time.** Rules 1–3 pass in this original decision sample: rules 1 and 3 did not fail (a failure would select the timeout-only path) and did not stay inconclusive (which would hold the PR in draft without choosing either path), and rule 2's fix-and-repeat path is not triggered, so the committed change stays as-is: the two cache steps, installed-version archive pruning, and `timeout-minutes: 10`. The separate post-archive-identity rule 1/3 sample is recorded in the hardening addendum below. Rule 4 fails under spec §4's literal requirement that Playwright summary totals equal merge-base `main`'s in every non-simulated run (R4 `383 passed / 45 skipped / 2 flaky / 0 failed` vs main `385 passed / 45 skipped / 0 flaky / 0 failed`), so at that decision point spec §4 required the PR to remain draft and no final PR `pull_request` run had been triggered. The PR was later marked ready for review, but that did not waive the failure. R4's recorded totals cannot be made to match by further sampling, since rule 4 binds every non-simulated run already collected; additional runs would be evidence only, and overcoming the failure needs an authorized waiver of rule 4 or a spec/rule change.

### Lifecycle probe addendum (minors follow-up)

The R1–R4/S1 evidence above was collected with the original `sudo apt-get autoclean` line. Because every evidence run stayed in one ISO week and had zero drift, a targeted throwaway branch (`hpa-739-cache-lifecycle-probe`) replaced the E2E workflow with a minimal cache-only job to probe lifecycle behavior. These probe runs validate `actions/cache`/apt mechanics, not the full E2E workflow. After raw logs, the branch patch, commit list, cache metadata, and cleanup verification were preserved in the local evidence directory, the throwaway remote branch and its four small probe caches were deleted.

- Prefix restore works: seed run [50683364232](https://github.com/cwchanap/aquila/actions/runs/50683364232) saved `probe3-apt-ubuntu26-seed-v1`; verification run [50683428098](https://github.com/cwchanap/aquila/actions/runs/50683428098) missed `probe3-apt-ubuntu26-next-v1` but logged `Cache hit for restore-key: probe3-apt-ubuntu26-seed-v1` and restored it.
- Plain `apt-get autoclean` did not prune the superseded `amd64v3` probe archive on ubuntu26: run [50682801316](https://github.com/cwchanap/aquila/actions/runs/50682801316) restored current `hello_2.10-5build1_amd64v3.deb` plus superseded `hello_0.0~reallyold_amd64v3.deb`, ran `apt-get autoclean`, and both files remained. `apt-config dump` in run [50683060420](https://github.com/cwchanap/aquila/actions/runs/50683060420) showed `APT::Architectures:: "amd64"` but no `amd64v3`.
- Forcing `APT::Architectures::=amd64v3` is not a safe workaround: runs [50683060420](https://github.com/cwchanap/aquila/actions/runs/50683060420) and [50683169877](https://github.com/cwchanap/aquila/actions/runs/50683169877) deleted both the superseded file and the still-current `hello_2.10-5build1` file, even when `apt-cache madison` saw `2.10-5build1` as `resolute/main amd64v3 Packages`.
- Commit `7a0a63aa` therefore replaced `autoclean` with installed-version pruning. In verification run [50683428098](https://github.com/cwchanap/aquila/actions/runs/50683428098), `apt-get install -y hello` logged `Need to get 0 B/26.1 kB`, the loop removed only `hello_0.0~reallyold_amd64v3.deb`, retained `hello_2.10-5build1_amd64v3.deb`, and finished its two-file probe in under 1s (`Removed 1 ... in 0s`).
- Commit `3f9dc675` tightened that predicate after review: `dpkg-query -W` can still report a removed package with residual configuration, so the loop now requires dpkg status `installed` for the exact version and skips pruning if the installed-package database cannot be verified. An isolated Ubuntu 24.04 Docker self-check kept installed `hello`/`logrotate` archives (`Removed 0`), then pruned `logrotate` after it entered `config-files` state while still keeping installed `hello`, and pruned `hello` once it was absent.
- Production-scale validation: full E2E validation run [50683664119](https://github.com/cwchanap/aquila/actions/runs/50683664119) on commit `7a0a63aa` succeeded against the real 191-file cache. It restored exact key `e2e-apt-ubuntu26-2026-W51`, logged `Need to get 0 B/140 MB`, removed zero stale archives, finished the install/cache setup in 27s (0s prepare + 2s restore + 25s install + 0s post), uploaded the report, and ended `385 passed / 45 skipped / 0 flaky / 0 failed` in 717s. Final-workflow validation run [50685268394](https://github.com/cwchanap/aquila/actions/runs/50685268394) on commit `3f9dc675` also succeeded: exact-key restore, `Need to get 0 B/140 MB`, `Removed 0 stale apt archive file(s)`, cache setup 32s (0s prepare + 3s restore + 28s install + 1s post), report uploaded, Playwright `385 passed / 45 skipped / 0 flaky / 0 failed`, job 850s, no cache re-save.

### Post-review hardening addendum (final cache variant)

The R1–R4/S1 results and the lifecycle probes above were collected before review hardening changed the cache mechanics. They remain evidence for the mirror-stall cost, apt archive reuse, the 10-minute bound and installed-version pruning, but they do not by themselves validate the final restore/validate/save workflow.

The current workflow differs from the measured variant in these ways:

1. The job declares `permissions: contents: read`, and checkout uses `persist-credentials: false`, so the job token is not left in `.git/config`.
2. `actions/cache@v6` is split into `actions/cache/restore@v6` and `actions/cache/save@v6`. Restore uses a sentinel primary key and ordered weekly/OS prefixes; the weekly restore prefix has a trailing hyphen so a legacy exact weekly key cannot shadow newer content-keyed entries. The save key appends a fingerprint of the verified, pruned `.deb` contents plus the run id and run attempt as a tie-breaker, so a package update is saved in the run that first observes it and later same-week runs do not download the same drift again, except in the out-of-order concurrent-publication race qualified in spec §3.3. The run id/attempt suffix also prevents a rollback to an older fingerprint from colliding with that older immutable entry, including when a maintainer re-runs the same workflow run. When validation removes an archive and apt downloads the same bytes again, the nonzero `unverified` output forces a fresh repaired save even though the fingerprint is unchanged; without that override the corrupted immutable entry would remain newest and later runs would repeat the download.
3. The install step runs `apt-get update` before Playwright and accepts a restored `.deb` only when its exact package/version stanza in the fresh signed apt index both produces the expected SHA-256 and yields apt's canonical cache filename. This closes apt's same-name/same-size archive reuse hole before `bunx playwright install --with-deps` can consume the file.
4. The validation helper rejects malformed package/version metadata, passes `--` to `apt-cache` and `dpkg-query`, and applies Ubuntu 26.04 `Architecture-Variant` metadata when constructing `<package>_<version-with-%3a>_<arch>.deb` filenames. If no `.deb` files remain, the fingerprint output is empty and the save step is skipped; otherwise the save skip requires zero unverified archives and a matched key beginning with the current `<week-prefix>-<fingerprint>`.

Local validation before the archive-identity review hardening:

- `bun -e 'Bun.YAML.parse(await Bun.file(".github/workflows/e2e-tests.yml").text())'` passed.
- `actionlint -shellcheck= .github/workflows/e2e-tests.yml` passed.
- The extracted install shell passed `bash -n` and shellcheck.
- An isolated Ubuntu 26.04 amd64 Docker self-check with `APT::Architecture-Variants "amd64v3"` enabled seeded valid `hello` and corrupted `logrotate` archives, disabled only Docker's apt-clean hook for the test, and ran the workflow shell with `bunx` mocked as the apt install. The corrupted `amd64v3` archive and a crafted package absent from the apt index were removed before installation, apt re-downloaded the corrupted package, both remaining archives matched the signed-index SHA-256, and the emitted cache key had the expected `<weekly prefix>-<64 hex fingerprint>-<run id>` form. Ubuntu 24.04 performed the same check for non-variant archives.

Review-follow-up validation of archive-identity hardening, the run-attempt key suffix, and repaired-cache saving:

- The same YAML, actionlint, `bash -n` and shellcheck checks passed after hardening.
- The Ubuntu 26.04 amd64v3 self-check seeded valid, corrupted, cross-variant-renamed, noncanonical, malformed and unknown-index fixtures. It retained the valid `amd64v3` archive, removed 13 unverified archives, re-downloaded the corrupted package, ended with zero stale archives, and with `GITHUB_RUN_ATTEMPT=2` emitted the expected `<weekly prefix>-<64 hex fingerprint>-<run id>-2` key.
- A zero-archive run emitted exactly `fingerprint=` and no `key` output.
- Combined `amd64`/`amd64v3` index parser checks matched distinct non-variant and variant `hello` stanzas and the epoch-encoded `passwd_1%3a4.17.4-2ubuntu3.2_amd64v3.deb` filename, while returning no hash for a noncanonical filename. A separate Ubuntu 24.04 check matched non-variant `hello_2.10-3build1_amd64.deb`.
- A repaired-cache Ubuntu 26.04 amd64 self-check seeded a valid `hello` archive, corrupted one byte in place, disabled only Docker's apt-clean hook, and ran the workflow shell with `bunx` mocked as the apt install. Validation removed the archive, apt re-downloaded the same package, the step emitted `unverified=1` plus the expected fingerprint/run/attempt key, and the extracted save condition contained the nonzero-`unverified` override.

Evidence boundary: these checks validate workflow syntax and the archive-verification shell for the current workflow. They are not a substitute for the GitHub Actions smoke runs recorded below. Production drift, weekly rollover, and live repaired-cache publication for the content-keyed lifecycle remain post-merge watch items.

GitHub Actions smoke validation before archive-identity hardening:

- Run [50703476875](https://github.com/cwchanap/aquila/actions/runs/50703476875) completed the cache path before a superseding push cancelled it: it crossed the ISO-week boundary through OS-prefix fallback, restored legacy key `e2e-apt-ubuntu26-2026-W51`, removed `0` unverified archives, reused all 140 MB (`Need to get 0 B`), and saved the first fingerprinted entry `e2e-apt-ubuntu26-2026-W52-922d8e54d7852279a59bca9e6804a8cccfbec89657020889e0fb84911aba9968` (pre-run-id key format).
- Run [50704334853](https://github.com/cwchanap/aquila/actions/runs/50704334853) on `42b4e5fa` passed in full: restored that fingerprinted key, `Removed 0 unverified apt archive file(s)`, `Need to get 0 B/140 MB`, `Removed 0 stale apt archive file(s)`, save skipped on unchanged content, report uploaded, `385 passed / 45 skipped / 0 flaky / 0 failed`, cache setup 45s.
- Run [50706878897](https://github.com/cwchanap/aquila/actions/runs/50706878897) on `c8a5e9a7` — then the final workflow-change SHA, before archive-identity hardening — passed in full: restored the same key through prefix matching (exercising the pre-run-id key-format transition), `Removed 0 unverified apt archive file(s)`, `Need to get 0 B/140 MB`, `Removed 0 stale apt archive file(s)`, save correctly skipped because the restored key is in the current week and contains the computed fingerprint, report uploaded, `385 passed / 45 skipped / 0 flaky / 0 failed`, cache setup 36s (0s prepare + 2s restore + 34s install + skipped save). All 8 PR checks were green on that SHA.

These are warm-cache smoke runs of the new lifecycle, not cold-path evidence. At that point they were not yet a three-run rule-3 sample. Together they exercise legacy fallback, content-keyed save, content-keyed restore across the key-format transition, and unchanged-content save skipping.

GitHub Actions smoke validation of archive-identity hardening:

- Run [50727782926](https://github.com/cwchanap/aquila/actions/runs/50727782926) on `e6fcc515` passed in full: restored the same pre-run-id key through prefix matching, `Removed 0 unverified apt archive file(s)`, `Need to get 0 B/140 MB`, `Removed 0 stale apt archive file(s)`, save correctly skipped because the restored key starts with the current weekly prefix plus the computed fingerprint, report uploaded, `385 passed / 45 skipped / 0 flaky / 0 failed`, cache setup 34s (0s prepare + 2s restore + 32s install + skipped save). All 8 PR checks were green on that SHA.
- Run [50734015794](https://github.com/cwchanap/aquila/actions/runs/50734015794) on `ebc8d134` — then the final workflow-change SHA, before repaired-cache-save hardening — passed in full: restored the same pre-run-id key through prefix matching, `Removed 0 unverified apt archive file(s)`, `Need to get 0 B/140 MB`, `Removed 0 stale apt archive file(s)`, save correctly skipped because the restored key starts with the current weekly prefix plus the computed fingerprint, report uploaded, `385 passed / 45 skipped / 0 flaky / 0 failed`, cache setup 40s (1s prepare + 2s restore + 37s install + skipped save). All 8 PR checks were green on that SHA.
- Run [50751863453](https://github.com/cwchanap/aquila/actions/runs/50751863453) on `463438d8` passed in full. That commit is docs-only and its workflow file is byte-identical to `ebc8d134`. The run restored the same pre-run-id key through prefix matching, logged `Removed 0 unverified apt archive file(s)`, `Need to get 0 B/140 MB`, and `Removed 0 stale apt archive file(s)`, skipped the unchanged save, uploaded artifact `e2e-playwright-report-50751863453-1` (artifact ID `17416843965`), ended `385 passed / 45 skipped / 0 flaky / 0 failed`, and had cache setup 38s (0s prepare + 2s restore + 36s install + skipped save). All 8 PR checks were green on that SHA.

GitHub Actions smoke validation of repaired-cache-save hardening:

- Run [50794399010](https://github.com/cwchanap/aquila/actions/runs/50794399010) on `88de1b41` — the workflow-change SHA for repaired-cache-save hardening — passed in full. It restored the same pre-run-id key through prefix matching, logged `Removed 0 unverified apt archive file(s)`, `Need to get 0 B/140 MB`, and `Removed 0 stale apt archive file(s)`, skipped the save step as expected on the zero-unverified unchanged-content path, uploaded the report, and ended `385 passed / 45 skipped / 0 flaky / 0 failed`. Cache setup was 45s (0s prepare + 3s restore + 42s install + skipped save). All 8 PR checks were green on that SHA. This validates that the output write and nonzero-`unverified` override do not change the normal no-repair path; it does not exercise live repaired-cache publication.

Post-archive-identity rule 1/3 validation sample:

- Run [50703476875](https://github.com/cwchanap/aquila/actions/runs/50703476875) is the content-keyed seed under spec §4: on image `20261214.36.1` it saved exact key `e2e-apt-ubuntu26-2026-W52-922d8e54d7852279a59bca9e6804a8cccfbec89657020889e0fb84911aba9968`. That key predates the run-id/attempt tie-breakers, but it is content-keyed because it contains the verified archive fingerprint; those suffixes are collision tie-breakers, not part of the package-content identity.
- The comparable warm runs are [50727782926](https://github.com/cwchanap/aquila/actions/runs/50727782926), [50734015794](https://github.com/cwchanap/aquila/actions/runs/50734015794), and [50751863453](https://github.com/cwchanap/aquila/actions/runs/50751863453). Each ran on image `20261214.36.1` and restored that exact seed key through the weekly prefix. Run 50727782926 used `e6fcc515`; the only workflow differences from `ebc8d134` were a comment and the save-key run-attempt suffix, and none of the measured warm runs saved, so it is comparable for the restore/reuse/cost rules being measured. The other two runs used that same workflow (`463438d8` only changed docs). The later repaired-cache-save hardening adds one output write and a save override that is false when `unverified=0`; because all three warm runs removed zero unverified archives and skipped saving, it does not affect their comparability for these restore/reuse/cost rules.
- Sorted-set comparison of apt's `Unpacking <pkg> (<version>)` lines found the same 191 package/version pairs in the seed and each warm run (SHA-256 of the normalized sorted pair list: `e18e00a117252b6c142b90f7f8a98c5a43fb6a5647a9bf290fc16cf28155a406`). Each warm run had zero apt package-download `Get` pairs, logged `Need to get 0 B/140 MB of archives.`, and therefore had zero seed pairs re-downloaded and zero drift pairs.
- Rule 1 passes for the post-archive-identity cache path: no seed package/version pair was downloaded again in any of the three comparable warm runs. Rule 3 also passes: setup totals were 34s, 40s and 38s, median 38s ≤ baseline median 33.5s + 10s = 43.5s. This sample validates reuse and cost; it does not reopen rule 4, whose original R4 mismatch remains a permanent recorded failure.

### Execution status and open items

The checkboxes above now double as an execution record: checked means completed, while unchecked means a conditional branch was not taken, the item failed, or the item remains gated. This note disambiguates the important states.

- **Evidence collection is complete** for the original R1–R4/S1 decision sample; the Results table, baseline and rule verdicts are final for that sample. Later lifecycle-probe and pre-archive-identity full-workflow validation runs are implementation-validation evidence only. The post-archive-identity warm runs form the separate rule 1/3 validation sample recorded above; none of these later runs reopen rule 4.
- **R1 pre-dispatch cache-list evidence is limited:** the emptiness check was performed and returned empty, but its raw output was not captured contemporaneously. The in-run exact-key/prefix miss is the raw evidence that R1 itself started cold.
- **Rule 4 failed** — a recorded failure, not an open item. The PR was marked ready for review on 2026-12-20T23:42Z (before the review-hardening commits), so `pull_request` runs on the workflow-change SHAs do exist and passed — see the smoke validation above — but readiness still requires an authorized human to waive or change rule 4; this record takes no position on that decision.
- **Post-merge checks remain contingent on adoption:** the `main` cache-save verification and the next-run restore check apply only if the cache path is adopted; the timeout-only path has no cache logs to check.
- **Steady-state paths are only partially probed:** a targeted minimal workflow verified prefix restore across a changed key and verified installed-version pruning of a genuine superseded `.deb`, while also showing that plain `apt-get autoclean` left the superseded ubuntu26 `amd64v3` probe archive in place. Real production weekly rollover with archive drift remains unobserved and is still a post-merge watch item.
- **Evidence durability:** the Results above are the decision record. The underlying GitHub logs and artifacts have limited retention, and the raw SDD evidence under `.superpowers/sdd/2026-12-20-hpa-739-e2e-apt-stall/` is local and gitignored; that is an evidence-retention limitation, not a defect in the branch.
