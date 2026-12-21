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

- Cache apt's downloaded `.deb` files with `actions/cache/restore` and `actions/cache/save`, scoped by the runner OS and ISO week and saved under a hash of the verified, pruned archive set.
- Verify restored `.deb` files against the fresh signed apt index before apt can reuse them.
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

The job's token is read-only, checkout does not leave it in `.git/config`, and the apt cache uses separate restore and save steps:

```yaml
permissions:
  contents: read

# In the checkout step:
with:
  persist-credentials: false

- name: Prepare apt package cache
  id: apt-key
  # A new weekly prefix refreshes the cache as the Ubuntu archive moves on.
  # actions/cache runs as the runner user, so it must be able to write apt's archive dir.
  run: |
    echo "os-prefix=e2e-apt-${ImageOS:?}-" >> "$GITHUB_OUTPUT"
    echo "week-prefix=e2e-apt-${ImageOS:?}-$(date -u +%G-W%V)" >> "$GITHUB_OUTPUT"
    sudo chown "$(id -un)" /var/cache/apt/archives

- name: Restore apt package cache
  id: apt-cache
  # The primary key is a sentinel: saved keys end in the archives' content hash.
  # Restore the newest entry from this week, falling back to older entries for the OS.
  uses: actions/cache/restore@v6
  with:
    path: /var/cache/apt/archives/*.deb
    key: ${{ steps.apt-key.outputs.week-prefix }}-restore
    restore-keys: |
      ${{ steps.apt-key.outputs.week-prefix }}-
      ${{ steps.apt-key.outputs.os-prefix }}

# Headless-only CI ... (existing comment unchanged)
- name: Install Playwright browsers
  id: apt-install
  working-directory: packages/e2e
  env:
    APT_CACHE_WEEK_PREFIX: ${{ steps.apt-key.outputs.week-prefix }}
  # Normally ~30s. Bounds a slow-mirror stall on a cold cache (HPA-739).
  timeout-minutes: 10
  run: |
    sudo apt-get update
    # apt reuses a same-name, same-size archive without rehashing it. Drop
    # any restored archive whose bytes do not match the fresh signed index.
    shopt -s nullglob

    valid_deb_metadata() {
      [[ "$1" =~ ^[a-z0-9][a-z0-9+.-]+$ && "$2" =~ ^[0-9A-Za-z.+:~-]+$ ]]
    }

    deb_index_sha256() {
      local deb=$1 package=$2 version=$3 version_file
      version_file=${version//:/%3a}
      apt-cache show -- "$package" 2>/dev/null | awk \
        -v file="${deb##*/}" \
        -v package="$package" \
        -v version="$version" \
        -v version_file="$version_file" '
          BEGIN { RS=""; FS="\n" }
          {
            stanza_package=""
            stanza_version=""
            arch=""
            variant=""
            sha=""
            for (i = 1; i <= NF; i++) {
              if ($i ~ /^Package: /) {
                stanza_package = substr($i, 10)
              } else if ($i ~ /^Version: /) {
                stanza_version = substr($i, 10)
              } else if ($i ~ /^Architecture: /) {
                arch = substr($i, 15)
              } else if ($i ~ /^Architecture-Variant: /) {
                variant = substr($i, 23)
              } else if ($i ~ /^SHA256: /) {
                sha = substr($i, 9)
              }
            }
            if (variant != "") {
              arch = variant
            }
            if (stanza_package == package && stanza_version == version && file == package "_" version_file "_" arch ".deb" && sha != "") {
              print sha
              exit
            }
          }
        ' || true
    }

    unverified=0
    for deb in /var/cache/apt/archives/*.deb; do
      package=$(dpkg-deb -f "$deb" Package 2>/dev/null || true)
      version=$(dpkg-deb -f "$deb" Version 2>/dev/null || true)
      expected=
      if valid_deb_metadata "$package" "$version"; then
        expected=$(deb_index_sha256 "$deb" "$package" "$version")
      fi
      actual=$(sha256sum "$deb" 2>/dev/null | awk '{ print $1 }' || true)
      if [[ -z "$package" || -z "$version" || -z "$expected" || -z "$actual" || "$actual" != "$expected" ]]; then
        echo "Removing unverified apt archive ${deb##*/}"
        sudo rm -f -- "$deb"
        unverified=$((unverified + 1))
      fi
    done
    echo "Removed $unverified unverified apt archive file(s)"
    echo "unverified=${unverified}" >> "$GITHUB_OUTPUT"

    bunx playwright install --with-deps --only-shell chromium webkit
    # apt-get autoclean left a superseded ubuntu26 amd64v3 probe archive in
    # place, so drop .debs whose exact package version is not currently
    # installed; stale files would otherwise move into each later cache entry.
    if dpkg-query -W -f='${db:Status-Status}\n' -- dpkg 2>/dev/null | grep -Fxq installed; then
      removed=0
      for deb in /var/cache/apt/archives/*.deb; do
        package=$(dpkg-deb -f "$deb" Package 2>/dev/null || true)
        version=$(dpkg-deb -f "$deb" Version 2>/dev/null || true)
        if ! valid_deb_metadata "$package" "$version" || ! dpkg-query -W -f='${db:Status-Status} ${Version}\n' -- "$package" 2>/dev/null | grep -Fxq "installed $version"; then
          echo "Removing stale apt archive ${deb##*/}"
          sudo rm -f -- "$deb"
          removed=$((removed + 1))
        fi
      done
      echo "Removed $removed stale apt archive file(s)"
    else
      echo "dpkg-query could not verify installed packages; skipping apt archive pruning"
    fi

    archives=(/var/cache/apt/archives/*.deb)
    if ((${#archives[@]})); then
      fingerprint=$(sha256sum "${archives[@]}" | LC_ALL=C sort | sha256sum | awk '{ print $1 }')
    else
      fingerprint=
    fi
    echo "fingerprint=${fingerprint}" >> "$GITHUB_OUTPUT"
    if [[ -n "$fingerprint" ]]; then
      echo "key=${APT_CACHE_WEEK_PREFIX}-${fingerprint}-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}" >> "$GITHUB_OUTPUT"
    fi

- name: Save apt package cache
  if: ${{ success() && steps.apt-install.outputs.fingerprint != '' && (steps.apt-install.outputs.unverified != '0' || !startsWith(steps.apt-cache.outputs.cache-matched-key, format('{0}-{1}', steps.apt-key.outputs.week-prefix, steps.apt-install.outputs.fingerprint))) }}
  uses: actions/cache/save@v6
  with:
    path: /var/cache/apt/archives/*.deb
    key: ${{ steps.apt-install.outputs.key }}
```

Everything else stays the same: the triggers, concurrency, draft guard, job id `e2e` (the required check), the 60-minute job timeout, the Bun and Node setup, `--frozen-lockfile`, migrations, the real-Postgres suite, `playwright.config.ts` and the report upload. `actions/cache/restore@v6` and `actions/cache/save@v6` follow the repo's habit of major tags for first-party actions (`checkout@v7`, `setup-node@v7`).

### 3.2 How a restored cache stays safe

- `apt-get` keeps downloaded archives in `/var/cache/apt/archives`, and the runner image doesn't change that (`configure-apt.sh` sets no `Keep-Downloaded-Packages`).
- On the next run, the workflow runs `apt-get update` before Playwright's installer. apt still resolves the package set and every version against that fresh signed index. For each package it needs, apt looks in the archive directory for the file named `package_version_arch.deb`. If that file exists and its size matches the index entry, apt uses it without downloading. Otherwise, for example when a newer version has been published, it downloads the file as usual. So a restored cache changes where the bytes come from, never which packages or versions get installed. The plan checks this by comparing sorted package/version pairs between runs.
- apt doesn't re-hash a file that is already in the archive directory: it checks only the size (`pkgAcqArchive::QueueNext` in `apt-pkg/acquire-item.cc`, apt 3.2.x on Ubuntu 26.04). The workflow therefore verifies each restored `.deb` before Playwright invokes apt. `dpkg-deb` supplies the package/version, which must match Debian's package and version syntax before use as CLI input. The workflow then scans that package's signed-index stanzas for the exact package/version whose effective architecture (`Architecture-Variant` when present) produces apt's canonical cache filename `<package>_<version-with-%3a>_<arch>.deb`; only that stanza's `SHA256` is accepted, and the file is deleted unless its `sha256sum` matches. Files with unreadable or invalid metadata, noncanonical names, missing index entries or missing hashes are deleted too. Freshly downloaded replacement files are hash-verified by apt as usual.
- This validation closes the persisted-cache hole: a same-size replacement written into an earlier cache cannot be installed merely because its filename and size match. It is not a boundary against code in the current job itself, which already runs on the runner; it makes the cache data untrusted input and verifies that input at the use site.
- Playwright's `--with-deps` runs `apt-get update` a second time. The duplicate update costs a little time in the measured path and stayed fast even in the stalled run; correctness of the verification index matters more than avoiding it.

### 3.3 Cache key and lifecycle

- **Prefixes and save key:** the weekly prefix is `e2e-apt-<ImageOS>-<ISO week>` (for example `e2e-apt-ubuntu26-2026-W52`). The restore step uses the sentinel primary key `<weekly prefix>-restore`, which never exists, so restoration falls through to the ordered restore keys. A successful install saves `<weekly prefix>-<fingerprint>-<run id>-<run attempt>`, where `fingerprint` is the SHA-256 of the sorted `sha256sum` lines for the pruned `.deb` files. The run id/attempt suffix is only a tie-breaker: it makes a rollback to an earlier fingerprint a new newest entry instead of colliding with the older immutable entry and leaving the newer wrong content sticky. The attempt number is needed because `GITHUB_RUN_ID` is reused when a maintainer re-runs a job. `ImageOS` is an environment variable on GitHub-hosted runners and isn't available as an expression context, so a one-line step writes the prefixes as outputs, and `${ImageOS:?}` fails the step loudly if the variable is missing.
- **Restore order:** try the current weekly prefix with a trailing hyphen first, then the OS prefix `e2e-apt-<ImageOS>-`. The trailing hyphen matters: a legacy un-hashed entry named exactly `e2e-apt-ubuntu26-2026-W51` must not exact-match the weekly restore key and shadow newer content-keyed entries all week. It can still be found through the OS fallback when no current-week entry exists, so the first run of this variant does not have to start cold. For each prefix, `actions/cache` restores the most recently created matching entry.
- **Archive drift within a week:** when Ubuntu publishes a package, apt downloads it, pruning drops any superseded file, the fingerprint changes, and the job saves a new entry immediately. Later runs in the same week restore that newer entry instead of downloading the same drift again. This is why the key cannot be only the ISO week: `actions/cache` entries are immutable, and a fixed weekly key would freeze the first successful save until Monday. Concurrent runs can still publish out of order: if a run that started with older content saves after a newer-content run, creation order can make the older entry newest, so the next run can restore the older content and download the drift once more before republishing it. This design does not serialize publishers.
- **Each new week:** there is no current-week match, so the OS prefix restores last week's files. The new save key differs because its weekly prefix differs, even when the fingerprint is unchanged, so each week still gets a fresh entry.
- **New runner image:** no image key. A newer image already includes more upgrades, so it needs at most the packages the cache already holds. If the image or Playwright needs a package the cache lacks, apt downloads it once and the content-keyed save adds it in the same run.
- **Not keyed on `bun.lock`:** if a Playwright bump adds a dependency, apt downloads that one package, and it joins the cache in the same run.
- **Scope:** pull-request runs can read caches saved on the base branch, so a PR (Dependabot's included) can restore an eligible `main` entry — but a particular `main` entry is not guaranteed: PR-local entries, cache eviction, and key changes (a new ISO week, fingerprint or `ImageOS`) can all decide which entry a run actually gets. A PR run that misses saves an entry in its own scope when its cache token is writable.
- **Saving:** the explicit save step runs immediately after a successful install, before migrations and tests. That is the right completion boundary for this artifact: a finished install proves apt did not stall or stop with a partial package set, while later test results do not change the package bytes. A timed-out or failed install skips the save. An unchanged cache skips the save only when validation removed no archives and the restored matched key starts with the current weekly prefix plus the computed fingerprint; a same-fingerprint fallback from an older week still saves so the weekly rollover happens. If validation removes an archive and apt downloads the same bytes again, `unverified != '0'` forces a fresh save even though the fingerprint matches; the run/attempt suffix makes the repaired entry a new newest entry instead of leaving the corrupted one sticky. If a future runner image needs no downloaded `.deb` files, the fingerprint is empty and the save step is skipped instead of trying to archive an empty glob.
- **Size:** about 140–190 MB per entry. Drift can create more than one entry in a week, but obsolete entries are no longer restored and age out under GitHub's unused-cache eviction. Ubuntu 26.04's arch-specific files use the `amd64v3` architecture-variant suffix, which `apt-get autoclean` does not recognize as a configured architecture, so plain `autoclean` leaves those files in place. The workflow instead deletes any cached `.deb` whose `dpkg-deb` package/version is not the exact version of a currently installed package; a removed package with residual dpkg configuration does not count as installed. That is stricter than `autoclean`, but it matches this cache's purpose: only the workflow's installed dependency set is useful in the next entry.

### 3.4 Restoring into a root-owned directory

`actions/cache` runs `tar` as the runner user, but `/var/cache/apt/archives` is owned by root. `sudo chown "$(id -un)" /var/cache/apt/archives` changes only that directory, not recursively. apt runs as root, so it doesn't care who owns the directory. `partial/` (mode 700, owned by `_apt`) and `lock` stay as they are, and the `*.deb` glob leaves them out of the cache.

**Considered and dropped:** pointing `Dir::Cache::Archives` at a directory under `/home/runner`. It needs just as many lines, and because `_apt` can't enter `/home/runner`, apt would warn on every download that it is running unsandboxed as root.

### 3.5 The bound

`timeout-minutes: 10` on `Install Playwright browsers`:

- A normal step takes about 30s, and the 34 non-stalled runs of the 35 counted each finished in under 2 minutes.
- At the observed 40 KB/s, 10 minutes still downloads about 24 MB. On a warm cache, that has to cover only the packages published since the most recent content-keyed save. Two weeks of drift was 51 MB in the original evidence, but drift is now normally saved in the run that first observes it instead of being downloaded again until Monday; the out-of-order concurrent-publication case in §3.3 can cause an extra out-of-date restore.
- A cold download of 140–190 MB at that speed would take 60–80 minutes, so a cold stall now fails after 10 minutes instead of 60. The job fails and is rerun; nothing retries automatically.
- The 10-minute limit covers the install step only. The cache restore has no overall limit of its own: `actions/cache` aborts each stuck segment after 10 minutes and continues as a miss, and the existing 60-minute job timeout still covers the whole job. HPA-739 adds no other timeout.

### 3.6 Expected cost

- **Warm (same content key):** restoring 140–190 MB from the GitHub cache (a few seconds) replaces a 3s mirror download. SHA-256 validation, installed-version pruning, the key step and the skipped save check take a few seconds in all. The extra upfront `apt-get update` is small on a normal mirror. Expected net: within ±10s.
- **Changed content or new week:** the save step uploads the entry only in the first run that observes the new fingerprint or week (roughly 10–20s).
- **Benefit:** before this change, about 1 run in 35 lost close to 60 minutes and needed a rerun, roughly 100s per run on average.

## 4. Decision rule

Keep the cache only if **all** of the following hold:

1. **Cached packages are reused:** in each comparable warm run, no package/version pair that the seed run installed is downloaded again.
   - **Seed:** the run that saved the content-keyed cache entry.
   - **Comparable warm run:** one whose restored matched key is the seed's saved key and that runs on the same runner image version.
   - **Package/version pairs:** the sorted pairs from apt's `Unpacking <pkg> (<version>)` lines.
   - **Downloaded pairs:** the pairs named in apt's `.deb` `Get:` lines.
   - **Archive drift:** pairs the seed didn't have, because a newer version was published between runs. Drift is recorded separately with its bytes (`Need to get X/Y`) and its time. It doesn't fail this rule. A run with no drift shows `Need to get 0 B/<N> MB`.
   - **Incomparable run:** a different key or image version. It is recorded and replaced. If three comparable warm runs can't be collected, the result is inconclusive.
2. **Stall bounded:** in the simulated stall (cold cache, apt throttled to 40 KB/s with `Dl-Limit "40"` for both `http` and `https`), `Install Playwright browsers` fails on its 10-minute timeout. Migrations and tests are skipped, the job fails within 15 minutes of starting, and no `e2e-apt-` cache entry is saved. The report upload still runs under `!cancelled()` and may warn that it found no files.
3. **No normal-case regression:** median over the three comparable warm runs of (`Prepare apt package cache` + `Restore apt package cache` + `Install Playwright browsers` + `Save apt package cache`) ≤ baseline median `Install Playwright browsers` + **10s**. The baseline is the last 10 successful `push` runs on `main`, and all 10 values are reported next to the median so that one slow-mirror outlier can't hide (the 10 runs before this PR: 26–42s, plus one at 146s). Why 10s: it is about 1.4% of the 740s median job, well inside the 103s run-to-run spread HPA-1347 measured, and a tenth of the roughly 100s per run that stalls cost on average.
4. **Coverage unchanged:** in every non-simulated run, every step passes, the report uploads, and the passed/skipped/flaky/failed totals in the job log's Playwright summary equal those of `main`'s latest successful run at the merge base. Log totals are enough: no test or app code changes, and rule 1's package/version pairs already show what was installed.

**If rule 1 or 3 fails:** remove the cache prepare/restore/save steps and the archive validation, pruning and fingerprint logic, keep `timeout-minutes: 10` (the bound alone, at no normal-case cost), and record the numbers. **If rule 1 or 3 is inconclusive:** keep the PR in draft and report; don't fall back on incomplete evidence. **If rule 2 fails:** the timeout is on the wrong step or isn't firing. Fix it and repeat the simulation once. **If rule 2 stays unverified, or rule 4 fails, on either path:** keep the PR in draft.

## 5. Trade-offs

| Option | Verdict |
| --- | --- |
| Cache `.deb` files + step timeout | **Chosen.** On a warm content-key hit no unchanged `.deb` is downloaded from the mirror — though apt indexes still download and archive drift still fetches; cold runs are bounded at 10 minutes. A small workflow-only shell loop, no new dependency. |
| Step timeout only | **Fallback** if rule 1 or 3 fails. It bounds the stall at zero cost, but every stall still fails the job. |
| Retry, or switch mirror on timeout | Rejected: tail-case logic HPA-1347 already turned down, and apt's `mirror+file:` fallback only switches on errors, not on slow transfers. |
| Playwright image | Rejected by HPA-1347 (+113s median job). |
| Cache browser binaries | Not the slow part (about 6s). |
| Third-party apt cache action (e.g. `cache-apt-pkgs-action`) | Rejected: a new dependency, and it restores installed files without running the packages' install scripts. |
| Custom image with dependencies baked in | Out of scope: it needs a registry and upkeep. |
| Key on the runner image version | Rejected: an image stays in use for about two weeks while the archive moves on. The 15-day-old image above needed 51 MB more than a 6-day-old one, more than 10 minutes covers at 40 KB/s. |
| Daily key | Not needed: the content fingerprint saves archive drift in the run that first observes it, subject to the concurrent-publication race in §3.3; the weekly prefix only bounds fallback rollover. |
