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
- The download grows as the Ubuntu archive moves ahead of the runner image. The stalled run used an image built 15 days earlier and needed 41 upgrades (191 MB). The normal run's image was 6 days old and it needed 4 (140 MB). An image stays in use for about two weeks.

## 2. Goal and scope

**Goal:** a normal run gets its `.deb` files without the Ubuntu mirror. When it can't (a cold cache), the install can hold the job for at most 10 minutes, not 60. The normal-case cost must not regress.

**In scope** (`.github/workflows/e2e-tests.yml` only)

- Cache apt's downloaded `.deb` files with `actions/cache`, keyed on the runner OS and the ISO week.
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
  # A new key each ISO week refreshes the cache as the Ubuntu archive moves on.
  # actions/cache runs as the runner user, so it must be able to write apt's archive dir.
  run: |
    echo "prefix=e2e-apt-${ImageOS:?}-" >> "$GITHUB_OUTPUT"
    echo "key=e2e-apt-${ImageOS:?}-$(date -u +%G-W%V)" >> "$GITHUB_OUTPUT"
    sudo chown "$(id -un)" /var/cache/apt/archives

- name: Cache apt packages
  # apt still picks versions from the fresh index and reuses a restored .deb only when its name
  # (package_version_arch) and size match; it downloads anything else. The cache is saved only
  # when the job succeeds, so a stalled or partial download is never cached.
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
    # apt-get autoclean left a superseded ubuntu26 amd64v3 probe archive in
    # place, so drop .debs whose exact package version is not currently
    # installed; stale files would otherwise move into each weekly cache entry.
    if dpkg-query -W -f='${db:Status-Status}\n' dpkg 2>/dev/null | grep -Fxq installed; then
      shopt -s nullglob
      removed=0
      for deb in /var/cache/apt/archives/*.deb; do
        package=$(dpkg-deb -f "$deb" Package 2>/dev/null || true)
        version=$(dpkg-deb -f "$deb" Version 2>/dev/null || true)
        if [[ -z "$package" || -z "$version" ]] || ! dpkg-query -W -f='${db:Status-Status} ${Version}\n' "$package" 2>/dev/null | grep -Fxq "installed $version"; then
          echo "Removing stale apt archive ${deb##*/}"
          sudo rm -f -- "$deb"
          removed=$((removed + 1))
        fi
      done
      echo "Removed $removed stale apt archive file(s)"
    else
      echo "dpkg-query could not verify installed packages; skipping apt archive pruning"
    fi
```

Everything else stays the same: the triggers, concurrency, draft guard, job id `e2e` (the required check), the 60-minute job timeout, the Bun and Node setup, `--frozen-lockfile`, migrations, the real-Postgres suite, `playwright.config.ts` and the report upload. `actions/cache@v6` (v6.1.0 is the latest release) follows the repo's habit of major tags for first-party actions (`checkout@v7`, `setup-node@v7`).

### 3.2 Why a restored cache is safe

- `apt-get` keeps downloaded archives in `/var/cache/apt/archives`, and the runner image doesn't change that (`configure-apt.sh` sets no `Keep-Downloaded-Packages`).
- On the next run, apt still resolves the package set and every version against the freshly updated index. For each package it needs, apt looks in the archive directory for the file named `package_version_arch.deb`. If that file exists and its size matches the index entry, apt uses it without downloading. Otherwise, for example when a newer version has been published, it downloads the file as usual. So a restored cache changes where the bytes come from, never which packages or versions get installed. The plan checks this by comparing sorted package/version pairs between runs.
- **The cache is trusted input.** apt doesn't re-hash a file that is already in the archive directory: it checks only the size (`pkgAcqArchive::QueueNext` in `apt-pkg/acquire-item.cc`, apt 3.2.x on Ubuntu 26.04). A damaged file of the same size would therefore get through. Only this repo's own workflow runs can write these entries: fork PRs can't write to `main`'s scope, and a PR's entries are visible only to that PR. So the cache is trusted the way the runner image is, and this change adds no separate verifier.
- `apt-get update` still talks to the mirror. It fetches about 5–6 MB of indexes, and it stayed fast even in the stalled run.

### 3.3 Cache key and lifecycle

- **Key:** `e2e-apt-<ImageOS>-<ISO week>` (for example `e2e-apt-ubuntu26-2026-W52`), with restore prefix `e2e-apt-<ImageOS>-`. apt picks package versions from the fresh index, not from the image, so what goes stale is the archive: the 15-day-old image above needed 51 MB more than the 6-day-old one. An exact hit never re-saves, so a key that lasted as long as an image would freeze its cache for about two weeks. A weekly key limits that drift to 7 days. `ImageOS` is an environment variable on GitHub-hosted runners and isn't available as an expression context. So a one-line step writes the key as an output, and `${ImageOS:?}` fails the step loudly if the variable is missing.
- **Each new week:** the exact key misses, the prefix restores last week's files, apt downloads only what changed since then, and the post step saves one new entry.
- **New runner image:** no new key. A newer image already includes more upgrades, so it needs at most the packages the cache already holds. The one exception is a package the new image dropped, which is downloaded until the next week's save.
- **Not keyed on `bun.lock`:** if a Playwright bump adds a dependency, apt downloads that one package, and it joins the cache within a week.
- **Scope:** pull-request runs can read caches saved on the base branch, so a PR (Dependabot's included) can restore an eligible `main` entry — but a particular `main` entry is not guaranteed: PR-local entries, cache eviction, and key changes (a new ISO week or `ImageOS`) can all decide which entry a run actually gets. A PR run that misses saves an entry in its own scope.
- **Saving:** `actions/cache` saves in its post step only if the job succeeds (`post-if: success()`). A timed-out, failed or cancelled run saves nothing.
- **Size:** about 140–190 MB per entry. The repo uses 63 MB of its 10 GB cache quota today. Ubuntu 26.04's arch-specific files use the `amd64v3` architecture-variant suffix, which `apt-get autoclean` does not recognize as a configured architecture, so plain `autoclean` leaves those files in place. The workflow instead deletes any cached `.deb` whose `dpkg-deb` package/version is not the exact version of a currently installed package; a removed package with residual dpkg configuration does not count as installed. That is stricter than `autoclean`, but it matches this cache's purpose: only the workflow's installed dependency set is useful in the next entry.

### 3.4 Restoring into a root-owned directory

`actions/cache` runs `tar` as the runner user, but `/var/cache/apt/archives` is owned by root. `sudo chown "$(id -un)" /var/cache/apt/archives` changes only that directory, not recursively. apt runs as root, so it doesn't care who owns the directory. `partial/` (mode 700, owned by `_apt`) and `lock` stay as they are, and the `*.deb` glob leaves them out of the cache.

**Considered and dropped:** pointing `Dir::Cache::Archives` at a directory under `/home/runner`. It needs just as many lines, and because `_apt` can't enter `/home/runner`, apt would warn on every download that it is running unsandboxed as root.

### 3.5 The bound

`timeout-minutes: 10` on `Install Playwright browsers`:

- A normal step takes about 30s, and the 34 non-stalled runs of the 35 counted each finished in under 2 minutes.
- At the observed 40 KB/s, 10 minutes still downloads about 24 MB. On a warm cache, that has to cover only the packages published since the last weekly save. Two weeks of drift was 51 MB, which is why the key is weekly.
- A cold download of 140–190 MB at that speed would take 60–80 minutes, so a cold stall now fails after 10 minutes instead of 60. The job fails and is rerun; nothing retries automatically.
- The 10-minute limit covers the install step only. The cache restore has no overall limit of its own: `actions/cache` aborts each stuck segment after 10 minutes and continues as a miss, and the existing 60-minute job timeout still covers the whole job. HPA-739 adds no other timeout.

### 3.6 Expected cost

- **Warm (exact hit):** restoring 140–190 MB from the GitHub cache (a few seconds) replaces a 3s mirror download. Installed-version pruning, the key step and the post step's exact-hit check take a few seconds in all. Expected net: within ±5s.
- **New key:** the post step uploads the entry once per ISO week per scope (roughly 10–20s).
- **Benefit:** before this change, about 1 run in 35 lost close to 60 minutes and needed a rerun, roughly 100s per run on average.

## 4. Decision rule

Keep the cache only if **all** of the following hold:

1. **Cached packages are reused:** in each comparable warm run, no package/version pair that the seed run installed is downloaded again.
   - **Seed:** the run that saved the cache key.
   - **Comparable warm run:** one that restores the seed's exact key and runs on the same runner image version.
   - **Package/version pairs:** the sorted pairs from apt's `Unpacking <pkg> (<version>)` lines.
   - **Downloaded pairs:** the pairs named in apt's `.deb` `Get:` lines.
   - **Archive drift:** pairs the seed didn't have, because a newer version was published between runs. Drift is recorded separately with its bytes (`Need to get X/Y`) and its time. It doesn't fail this rule. A run with no drift shows `Need to get 0 B/<N> MB`.
   - **Incomparable run:** a different key or image version. It is recorded and replaced. If three comparable warm runs can't be collected, the result is inconclusive.
2. **Stall bounded:** in the simulated stall (cold cache, apt throttled to 40 KB/s with `Dl-Limit "40"` for both `http` and `https`), `Install Playwright browsers` fails on its 10-minute timeout. Migrations and tests are skipped, the job fails within 15 minutes of starting, and no `e2e-apt-` cache entry is saved. The report upload still runs under `!cancelled()` and may warn that it found no files.
3. **No normal-case regression:** median over the three comparable warm runs of (`Prepare apt package cache` + `Cache apt packages` + `Install Playwright browsers` + `Post Cache apt packages`) ≤ baseline median `Install Playwright browsers` + **10s**. The baseline is the last 10 successful `push` runs on `main`, and all 10 values are reported next to the median so that one slow-mirror outlier can't hide (the 10 runs before this PR: 26–42s, plus one at 146s). Why 10s: it is about 1.4% of the 740s median job, well inside the 103s run-to-run spread HPA-1347 measured, and a tenth of the roughly 100s per run that stalls cost on average.
4. **Coverage unchanged:** in every non-simulated run, every step passes, the report uploads, and the passed/skipped/flaky/failed totals in the job log's Playwright summary equal those of `main`'s latest successful run at the merge base. Log totals are enough: no test or app code changes, and rule 1's package/version pairs already show what was installed.

**If rule 1 or 3 fails:** remove the two cache steps and the archive-pruning loop, keep `timeout-minutes: 10` (the bound alone, at no normal-case cost), and record the numbers. **If rule 1 or 3 is inconclusive:** keep the PR in draft and report; don't fall back on incomplete evidence. **If rule 2 fails:** the timeout is on the wrong step or isn't firing. Fix it and repeat the simulation once. **If rule 2 stays unverified, or rule 4 fails, on either path:** keep the PR in draft.

## 5. Trade-offs

| Option | Verdict |
| --- | --- |
| Cache `.deb` files + step timeout | **Chosen.** On a warm exact hit no unchanged `.deb` is downloaded from the mirror — though apt indexes still download and archive drift still fetches; cold runs are bounded at 10 minutes. A small workflow-only shell loop, no new dependency. |
| Step timeout only | **Fallback** if rule 1 or 3 fails. It bounds the stall at zero cost, but every stall still fails the job. |
| Retry, or switch mirror on timeout | Rejected: tail-case logic HPA-1347 already turned down, and apt's `mirror+file:` fallback only switches on errors, not on slow transfers. |
| Playwright image | Rejected by HPA-1347 (+113s median job). |
| Cache browser binaries | Not the slow part (about 6s). |
| Third-party apt cache action (e.g. `cache-apt-pkgs-action`) | Rejected: a new dependency, and it restores installed files without running the packages' install scripts. |
| Custom image with dependencies baked in | Out of scope: it needs a registry and upkeep. |
| Key on the runner image version | Rejected: an image stays in use for about two weeks while the archive moves on. The 15-day-old image above needed 51 MB more than a 6-day-old one, more than 10 minutes covers at 40 KB/s. |
| Daily key | Not needed: a weekly key already limits drift to 7 days with one save a week per scope. |
