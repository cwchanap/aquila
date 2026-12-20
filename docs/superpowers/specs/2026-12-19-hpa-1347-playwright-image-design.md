# HPA-1347: Run E2E CI in the official Playwright image (design)

**Linear:** [HPA-1347: Evaluate a preinstalled Playwright image to prevent E2E setup stalls](https://linear.app/cwchanap/issue/HPA-1347/evaluate-a-preinstalled-playwright-image-to-prevent-e2e-setup-stalls)
**Base inspected:** `main` at `b38cdd70`, after HPA-1345 (PR #192) merged.
**Plan:** [`docs/superpowers/plans/2026-12-19-hpa-1347-playwright-image.md`](../plans/2026-12-19-hpa-1347-playwright-image.md)
**One PR:** this PR holds the design, the benchmark, the adopted (or rejected) workflow change and the evidence.

## 1. Problem

The `e2e` job in `.github/workflows/e2e-tests.yml` runs `bunx playwright install --with-deps --only-shell chromium webkit` on a fresh `ubuntu-latest` VM. The `--with-deps` half runs `apt-get` against `azure.archive.ubuntu.com`, and that mirror sometimes slows to a few hundred KB/s.

The stall still happens after HPA-1345. Across the 35 completed E2E runs from 2026-12-12 to 2026-12-19 that reached the install step:

| Measure | Value |
| --- | --- |
| Browser install step, median | 31s (min 16s) |
| Runs where install exceeded 2 min | 1 of 35 |
| That run | [49330889440](https://github.com/cwchanap/aquila/actions/runs/49330889440/job/151799414375) (Dependabot PR, 2026-12-14): **59m27s** in install, then cancelled by the 60-minute job timeout |

The ticket cites two earlier stalls (20m41s and 12m52s). For recent normal runs, the job takes 15m37s–16m58s, and Playwright takes 853–929s of that ([50554090985](https://github.com/cwchanap/aquila/actions/runs/50554090985), [50539510247](https://github.com/cwchanap/aquila/actions/runs/50539510247), [50536475425](https://github.com/cwchanap/aquila/actions/runs/50536475425), [50512381354](https://github.com/cwchanap/aquila/actions/runs/50512381354)). Browser binaries themselves download in about 10–13s, so caching them would not fix this.

## 2. Goal and scope

**Goal:** make the E2E job independent of the Ubuntu package mirror by using an image that already contains the browsers and their system libraries. Adopt it only if the measured cost is acceptable.

**In scope**

- A small change, before the benchmark, so that `resolveSsl()` honors `sslmode=disable` outside production (§3.4). It lands on the baseline revision, so both sides run the same app code.
- One candidate change to the `e2e` job: run it in `mcr.microsoft.com/playwright:v1.65.2-noble`.
- A matched 3 + 3 benchmark (native vs. candidate) on this PR's branch.
- The decision, adopt or reject, with all attempts recorded.
- A short README note on how the image tag stays aligned with `bun.lock`.

**Non-goals**

- `visual-novel-release-gate.yml` also runs `playwright install --with-deps chromium`. It runs against deployed origins on a different trigger, and the ticket targets the E2E runners. It stays unchanged.
- Self-hosted or paid runners, a custom Dockerfile or registry, image prewarming, new caches, sharding, test or coverage changes, and dependency upgrades.
- Hardening against an MCR pull stall. The image swaps one network dependency (the Ubuntu mirror) for another (MCR). This PR measures the pull; it does not guard it.
- No compatibility layer: if the candidate is adopted, the native install path is removed, not kept behind a switch.

## 3. Candidate design

### 3.1 Workflow change (the whole diff to `e2e-tests.yml`)

```yaml
env:
  BUN_VERSION: '1.3.1'
  NODE_VERSION: '>=22.23.4 <23'
  # PLAYWRIGHT_BROWSERS_PATH removed: the image sets it to /ms-playwright.
  TURBO_TELEMETRY_DISABLED: '1'
  CI: 'true'
  # Service hostname inside a job container. sslmode=disable: see 3.4.
  DATABASE_URL: postgresql://postgres:postgres@postgres:5432/aquila_e2e?sslmode=disable

jobs:
  e2e:
    # if / runs-on / timeout-minutes unchanged
    container:
      # Keep in step with playwright in bun.lock (packages/e2e/README.md).
      image: mcr.microsoft.com/playwright:v1.65.2-noble
      options: --ipc=host
    services:
      postgres: # unchanged except `ports:` removed (unused from a job container)
    steps:
      - checkout                         # unchanged
      - setup-node                       # unchanged, now runs before Bun
      - name: Setup Bun                  # replaces oven-sh/setup-bun (see 3.3)
        run: |
          npm install -g --no-audit --no-fund bun@${{ env.BUN_VERSION }}
          which bun && bun --version && node --version
      - install deps (--frozen-lockfile) # unchanged, still compiles stories
      - release-gate unit tests          # unchanged
      # "Install Playwright browsers" step removed
      - migrations, real-Postgres tests, Playwright tests, report upload  # unchanged
```

Everything else stays the same: the triggers, concurrency group, draft guard, job id `e2e` (the required check), 60-minute timeout, `playwright.config.ts` (projects, 2 workers, 2 retries, trace and screenshot settings, warm-up) and the HTML report artifact.

### 3.2 Image and browsers

- `bun.lock` pins `playwright@1.65.2`. MCR has `v1.65.2-noble` (Ubuntu 24.04, the same release as `ubuntu-latest`). The image contains Chromium, the Chromium headless shell, WebKit, Firefox and ffmpeg under `/ms-playwright`, plus all their system packages, and sets `PLAYWRIGHT_BROWSERS_PATH=/ms-playwright`.
- The workflow-level `PLAYWRIGHT_BROWSERS_PATH: '0'` would override the image's value (step env wins over the container's env), so Playwright would look in `node_modules` and fail. It is removed from `e2e-tests.yml` only. `visual-novel-release-gate.yml` sets it in its own workflow-scoped `env` and keeps it.
- **Root, not `--user 1001`.** The Playwright CI docs use `--user 1001` because of Firefox's HOME check. This suite has no Firefox project. The Docker docs say root is fine for trusted end-to-end tests (root only disables the Chromium sandbox, and Playwright already launches without it by default). Running as root also lets `npm install -g` write to `/usr`.
- `--ipc=host` follows the Docker docs' advice for Chromium (it avoids shared-memory crashes). If GitHub rejects the option, use `--shm-size=1g` instead.

### 3.3 Tools

- **Bun:** `oven-sh/setup-bun` extracts a zip with `@actions/tool-cache`, which calls `io.which('unzip', true)`. The image has no `unzip` (its Dockerfile installs only curl, wget, gpg, ca-certificates, Node.js, git, openssh-client and zstd). Installing `unzip` with apt would bring back the mirror dependency. `npm install -g --no-audit --no-fund bun@1.3.1` uses the npm registry and keeps the same Bun version.
- **Node:** the image ships Node 26. `actions/setup-node` with the same `>=22.23.4 <23` range still runs and puts 22.x first on `PATH`, so the Node version is unchanged.
- **Order:** `Setup Bun` runs after `Setup Node.js`. npm 22.x then installs Bun into Node 22's global prefix, which is already on `PATH`. The step's `which bun`, `bun --version` and `node --version` print the tools that every later step will use, after `PATH` has changed. That rules out a `PATH` mix-up without adding a step.
- **git** is in the image, so `actions/checkout` keeps doing a real clone.

### 3.4 PostgreSQL from a job container

Inside a job container, `localhost` is the container itself. The service is reached at the hostname `postgres`, and `ports:` mapping is unnecessary.

`apps/web/src/lib/drizzle/connection.ts` `resolveSsl()` treats any host other than `localhost`, `127.0.0.1` or `::1` as remote and returns an SSL config. The `postgres:16` service has no SSL, so `postgres:5432` alone would fail with "The server does not support SSL connections".

**Fix:** `resolveSsl()` returns `false` when `NODE_ENV` is not `production` and the URL contains `sslmode=disable`. The check runs before the remote-host rule. Production still always gets SSL, which keeps the safeguard described in the comment at `connection.ts:42-47`. The job's `DATABASE_URL` gets `?sslmode=disable`.

- **Callers of `resolveSsl()`:** `db.ts` (the app, including the dev server that Playwright starts) and `run-migration.ts` now get `false` directly. They no longer depend on `pg` 8.23.1 quietly letting the URL's `sslmode` override an explicit `ssl` option (`Object.assign({}, config, parse(connectionString))`), a known quirk ([brianc/node-postgres#2558](https://github.com/brianc/node-postgres/issues/2558)) that a future `pg` release could change.
- **URL-only consumers:** CI's `drizzle:migrate` (drizzle-kit, `dbCredentials.url`) and `progress-db.test.ts` (`new Pool({ connectionString })`) pass no `ssl` option. For them, `sslmode=disable` simply means no SSL.
- **Tests:** two cases in `apps/web/src/lib/drizzle/__tests__/connection.test.ts`: a remote host with `sslmode=disable` outside production returns `false`, and the same URL with `NODE_ENV=production` returns `{ rejectUnauthorized: true }`.
- **Timing:** the change lands on baseline revision A, before any benchmark run. On the native runner the URL is still `localhost` without `sslmode`, so the code path is unused there but present on both sides, and the app code being compared is identical.

### 3.5 Keeping the image tag and the lockfile aligned

The tag is hardcoded. `container.image` cannot read `env`, and deriving the tag would need an extra job, which isn't worth it yet. When the versions drift, Playwright fails with a message that names the exact fix:

```
Looks like Playwright was just updated to X.
Please update docker image as well.
-  current: mcr.microsoft.com/playwright:v1.65.2-noble
- required: mcr.microsoft.com/playwright:vX-noble
```

Dependabot groups Bun minor and patch updates weekly, so a PR that bumps Playwright will fail E2E until its tag is bumped in the same PR. The README says so. If that becomes frequent, the upgrade is a tiny upstream job that reads the version from `bun.lock` and passes it to `container.image` through `needs` outputs.

## 4. Decision rule

Adopt the image only if **all** of the following hold. Otherwise keep the native setup.

1. **Mechanism removed:** the candidate job logs show no `apt-get` and no `archive.ubuntu.com` traffic, and have no browser-install step. Dependencies still come from `bun install --frozen-lockfile`.
2. **Unchanged suite, no new instability:** all 3 candidate attempts complete. For each project they have the same passed and skipped totals as the baseline, and they show no more failures, flaky tests or retries. Every attempt is recorded, including failed ones.
3. **Acceptable cost:** the median candidate job execution time (start to finish, queue excluded, image pull included) is at most **baseline median + 90s**. Why 90s: one stall in 35 runs, each costing about a 60-minute job plus a rerun, wastes about 1.5–1.7 runner-minutes per run on average. A normal-case slowdown below that is a net expected win.

The results also report the cost in two parts, so a slower test run cannot hide inside the total. Both are medians, computed from timings already collected:

- **(a) Setup delta:** candidate `Initialize containers` + `Setup Node.js` + `Setup Bun`, compared with baseline `Initialize containers` + `Setup Bun` + `Setup Node.js` + `Install Playwright browsers`.
- **(b) `Run Playwright tests` delta.**

If (b) is clearly positive, beyond the spread between baseline runs, the PR calls it out as a permanent per-run cost of the container (for example IPC or CPU overhead), separate from the one-time image pull, even when rule 3 passes.

If any rule fails, the PR keeps the native workflow, records the evidence, and says plainly that the setup-stall problem is **still unresolved**.

Six runs cannot establish a new P90 or P99, and the PR will not claim to. It shows that the apt download no longer exists and what the normal-case cost is.

## 5. Trade-offs

| Option | Verdict |
| --- | --- |
| Official image as a job container | **Chosen candidate.** It removes apt from the job entirely and needs no infrastructure to maintain. It costs an image pull on every run (hosted VMs start empty). |
| Cache browser binaries | Rejected: the binaries are not the slow part. |
| Retry or time out the apt install | Rejected: it does not remove the dependency, and it adds logic for a tail case. |
| Custom image with Bun and Node baked in | Out of scope for this ticket (needs a registry and maintenance). |
| Derive the image tag from `bun.lock` in an upstream job | Deferred. The mismatch failure already names the fix. Build it if Dependabot friction recurs. |
| Rely on `pg` letting URL `sslmode` override `resolveSsl()` | Rejected: it depends on a driver quirk. A small `resolveSsl()` change makes the intent explicit and is unit-tested. |
