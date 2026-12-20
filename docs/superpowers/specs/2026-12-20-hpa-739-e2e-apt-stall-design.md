# HPA-739: Cache apt packages and bound the E2E browser install (design)

**Linear:** [HPA-739: Prevent E2E CI apt setup stalls (Playwright image rejected)](https://linear.app/cwchanap/issue/HPA-739/prevent-e2e-ci-apt-setup-stalls-playwright-image-rejected)
**Base inspected:** `main` at `02a54453`, after HPA-1347 (PR #213) rejected the Playwright image.
**Plan:** [`docs/superpowers/plans/2026-12-20-hpa-739-e2e-apt-stall.md`](../plans/2026-12-20-hpa-739-e2e-apt-stall.md)
**One PR:** this PR holds the design, the workflow change and the evidence.

## 1. Problem

The `e2e` job in `.github/workflows/e2e-tests.yml` runs `bunx playwright install --with-deps --only-shell chromium webkit`. `--with-deps` runs `apt-get update` and then `apt-get install` for the Chromium and WebKit system packages. Both go to `azure.archive.ubuntu.com` through the runner's `/etc/apt/apt-mirrors.txt`.

The logs show which part stalls. Compare a normal run with the stalled run that HPA-739 cites:

| Phase | Normal: [job 156079436151](https://github.com/cwchanap/aquila/actions/runs/50582792832/job/156079436151), image `ubuntu-26.04` 20261214.36.1 | Stalled: [job 151799414375](https://github.com/cwchanap/aquila/actions/runs/49330889440/job/151799414375), image `ubuntu-26.04` 20261129.15.1 |
| --- | --- | --- |
| `apt-get update` | 5.3 MB in 0s | 6.2 MB in 1s (11.8 MB/s) |
| Package download | 4 upgraded, 187 new: **140 MB in 2s** (61.4 MB/s) | 41 upgraded, 186 new: 191 MB at **~35–45 KB/s**, one file at a time. After 59 min, 148 of 227 files had arrived and the job timeout cancelled it |
| `dpkg` unpack and configure | ~14s | never reached |
| Browser binaries (`cdn.playwright.dev`) | ~6s | never reached |
| Whole step | 29.5s | 59m27s |

Three facts follow:

- The index fetch stayed fast. Only the `.deb` downloads crawled. Downloads go one file at a time because the runner image sets `Acquire::http::Pipeline-Depth 0` ([`configure-apt.sh`](https://github.com/actions/runner-images/blob/main/images/ubuntu/scripts/build/configure-apt.sh)).
- In a normal run, the bytes that stall take about 3s to download. The rest of the step (≈26s) is the index fetch, `dpkg` and the browser download.
- The package set depends on the runner image version (191 MB with 41 upgrades, then 140 MB with 4 upgrades a week later).

## 2. Goal and scope

**Goal:** a normal run gets its `.deb` files without the Ubuntu mirror. When it can't (a cold cache), the install can hold the job for at most 10 minutes, not 60. The normal-case cost must not regress.

**In scope** (`.github/workflows/e2e-tests.yml` only)

- Cache apt's downloaded `.deb` files with `actions/cache`, keyed on the runner image.
- Give `Install Playwright browsers` a 10-minute step timeout.
- The evidence runs in the plan: one cold run, three warm runs and one simulated stall.

**Non-goals**

- `visual-novel-release-gate.yml`: it runs against deployed origins on a different trigger, as HPA-1347 decided. It stays unchanged.
- Automatic retry, mirror switching, custom or Playwright images, caching browser binaries (they take about 6s from Playwright's CDN), and skipping `apt-get update`.
- Removing the mirror from a cold cache: the first run on a new `ImageOS`, or the first after the cache is evicted. That case is bounded, not removed.
- Guarding the GitHub cache download itself. `actions/cache` already aborts a stuck segment after 10 minutes and continues as a miss.
- Any change to the tests, the app, Node or Bun versions, migrations, the real-Postgres suite or the report artifact.

## 3. Design

### 3.1 Workflow change (the whole diff)

These two steps go right before `Install Playwright browsers`, and that step gets a timeout and one extra line:

```yaml
- name: Prepare apt package cache
  id: apt-key
  # The runner image decides which .debs apt needs, so it is the cache key.
  # actions/cache runs as the runner user, so it must be able to write apt's archive dir.
  run: |
    echo "prefix=e2e-apt-${ImageOS:?}-" >> "$GITHUB_OUTPUT"
    echo "key=e2e-apt-${ImageOS:?}-${ImageVersion:?}" >> "$GITHUB_OUTPUT"
    sudo chown "$(id -un)" /var/cache/apt/archives

- name: Cache apt packages
  # apt uses a restored .deb only if it matches the fresh index; it downloads anything else.
  # The cache is saved only when the job succeeds, so a stalled or partial download is never cached.
  uses: actions/cache@v6
  with:
    path: /var/cache/apt/archives/*.deb
    key: ${{ steps.apt-key.outputs.key }}
    restore-keys: ${{ steps.apt-key.outputs.prefix }}

# Headless-only CI ... (existing comment unchanged)
- name: Install Playwright browsers
  working-directory: packages/e2e
  # Normally ~30s. Bounds a slow-mirror stall on a cold cache (HPA-739).
  timeout-minutes: 10
  run: |
    bunx playwright install --with-deps --only-shell chromium webkit
    # Drop superseded .debs so the cache does not grow from one runner image to the next.
    sudo apt-get autoclean
```

Everything else stays the same: the triggers, concurrency, draft guard, job id `e2e` (the required check), the 60-minute job timeout, the Bun and Node setup, `--frozen-lockfile`, migrations, the real-Postgres suite, `playwright.config.ts` and the report upload. `actions/cache@v6` (v6.1.0 is the latest release) follows the repo's habit of major tags for first-party actions (`checkout@v7`, `setup-node@v7`).

### 3.2 Why a restored cache is safe

- `apt-get` keeps downloaded archives in `/var/cache/apt/archives`, and the runner image doesn't change that (`configure-apt.sh` sets no `Keep-Downloaded-Packages`).
- On the next run, apt still resolves the package set against the freshly updated index. Before using a file from the archive directory, apt checks that its size and hash match the index entry. A file that doesn't match (for example, a newer version was published) is downloaded as usual. So a restored cache only changes where the bytes come from. It never changes which packages get installed. The plan checks this by comparing apt's `N upgraded, M newly installed` line between cold and warm runs.
- `apt-get update` still talks to the mirror. It fetches about 5–6 MB of indexes, and it stayed fast even in the stalled run.

### 3.3 Cache key and lifecycle

- **Key:** `e2e-apt-<ImageOS>-<ImageVersion>`, with restore prefix `e2e-apt-<ImageOS>-`. The runner image decides which packages are already installed, so it decides which `.deb` files apt needs (191 MB vs 140 MB above). `ImageOS` and `ImageVersion` are environment variables on GitHub-hosted runners and aren't available as expression contexts. So a one-line step writes them as outputs, and `${VAR:?}` fails the step loudly if either is missing.
- **New runner image:** the exact key misses and the prefix restores the previous image's files. apt downloads only the packages that changed. The post step then saves one new entry for the new image.
- **Not keyed on `bun.lock`:** if a Playwright bump adds a dependency, apt downloads that one package, and it joins the cache at the next image version.
- **Scope:** pull-request runs can read caches from the base branch, so once `main` has saved an entry, every PR (Dependabot's included) restores it. A PR run that misses saves an entry in its own scope.
- **Saving:** `actions/cache` saves in its post step only if the job succeeds (`post-if: success()`). A timed-out, failed or cancelled run saves nothing.
- **Size:** about 140–190 MB per entry. The repo uses 63 MB of its 10 GB cache quota today. `apt-get autoclean` deletes files whose versions are no longer in the index, so files restored from older images don't build up.

### 3.4 Restoring into a root-owned directory

`actions/cache` runs `tar` as the runner user, but `/var/cache/apt/archives` is owned by root. `sudo chown "$(id -un)" /var/cache/apt/archives` changes only that directory, not recursively. apt runs as root, so it doesn't care who owns the directory. `partial/` (mode 700, owned by `_apt`) and `lock` stay as they are, and the `*.deb` glob leaves them out of the cache.

**Considered and dropped:** pointing `Dir::Cache::Archives` at a directory under `/home/runner`. It needs just as many lines, and because `_apt` can't enter `/home/runner`, apt would warn on every download that it is running unsandboxed as root.

### 3.5 The bound

`timeout-minutes: 10` on `Install Playwright browsers`:

- A normal step takes about 30s, and the 34 non-stalled runs of the 35 counted each finished in under 2 minutes.
- At the observed 40 KB/s, 10 minutes still downloads about 24 MB, which covers the packages that change between cache saves on a warm cache.
- A cold download of 140–190 MB at that speed would take 60–80 minutes, so a cold stall now fails after 10 minutes instead of 60. The job fails and is rerun; nothing retries automatically.
- Worst-case setup: a 10-minute cache segment timeout plus the 10-minute install timeout, 20 minutes in all, still well under the 60-minute job timeout.

### 3.6 Expected cost

- **Warm (exact hit):** restoring 140–190 MB from the GitHub cache (a few seconds) replaces a 3s mirror download. `autoclean` and the key step take under a second each. Expected net: within ±5s.
- **New key:** the post step uploads the entry once per image version per scope (roughly 10–20s).
- **Benefit:** before this change, about 1 run in 35 lost close to 60 minutes and needed a rerun, roughly 100s per run on average.

## 4. Decision rule

Keep the cache only if **all** of the following hold:

1. **Mirror bytes removed:** every warm run (exact hit on the cold run's key) logs `Cache restored from key: <key>` and `Need to get 0 B/<N> MB of archives`. Its `N upgraded, M newly installed` line equals the cold run's.
2. **Stall bounded:** in the simulated stall (cold cache, apt throttled to 40 KB/s with `Acquire::http::Dl-Limit "40"`), `Install Playwright browsers` times out at 10 minutes, the job fails within 15 minutes of starting, and no `e2e-apt-` cache entry is saved.
3. **No normal-case regression:** median over the three warm runs of (`Prepare apt package cache` + `Cache apt packages` + `Install Playwright browsers`) ≤ baseline median `Install Playwright browsers` + **10s**. The baseline is the last 10 successful `push` runs on `main`. Why 10s: it is about 1.4% of the 740s median job, well inside the 103s run-to-run spread HPA-1347 measured, and a tenth of the roughly 100s per run that stalls cost on average.
4. **Coverage unchanged:** in every non-simulated run, every step passes, the report uploads, and the per-project passed/skipped/failed/flaky totals equal those of `main`'s latest successful run at the merge base.

**If rule 1 or 3 fails:** remove the two cache steps and the `autoclean` line, keep `timeout-minutes: 10` (the bound alone, at no normal-case cost), and record the numbers. **If rule 2 fails:** the timeout is on the wrong step or isn't firing. Fix it and repeat the simulation once.

## 5. Trade-offs

| Option | Verdict |
| --- | --- |
| Cache `.deb` files + step timeout | **Chosen.** Warm runs fetch nothing from the mirror; cold runs are bounded at 10 minutes. About 10 lines of YAML, no new dependency. |
| Step timeout only | **Fallback** if rule 1 or 3 fails. It bounds the stall at zero cost, but every stall still fails the job. |
| Retry, or switch mirror on timeout | Rejected: tail-case logic HPA-1347 already turned down, and apt's `mirror+file:` fallback only switches on errors, not on slow transfers. |
| Playwright image | Rejected by HPA-1347 (+113s median job). |
| Cache browser binaries | Not the slow part (about 6s). |
| Third-party apt cache action (e.g. `cache-apt-pkgs-action`) | Rejected: a new dependency, and it restores installed files without running the packages' install scripts. |
| Custom image with dependencies baked in | Out of scope: it needs a registry and upkeep. |
| Weekly or daily cache key | Deferred. Adopt it only if the packages downloaded on exact hits (updates published since the last save) grow large. |
