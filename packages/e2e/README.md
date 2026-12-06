# Playwright Tests for Aquila

This directory contains end-to-end tests for the Aquila game application using Playwright.

## Test Structure

- `tests/*.spec.ts` - Browser specs: navigation, reader (`reader-layout`, `reader-visual`, `reader-crossroads`, `reader-mobile`, `reader-lazy-loading`), story tests (`story-select`, `story-map`, `story-mysteries`), `my-progress`, `bookmarks`, `character-notes`, `ocean-page-shell`, `r2-delivery`, `simple-auth-e2e`
- `tests/*-deployed.spec.ts` - Release-gate specs (`visual-novel-deployed`, `auth-deployed`) that run against a deployed origin via `BASE_URL` and the release-gate config, not the default config
- `tests/support/` - Shared helpers and Bun-only support unit tests (run via `bun --filter e2e test:release-gate-config`, not under Playwright)
- `tests/utils.ts` - Shared utilities and Page Object Models
- `tests/global-setup.ts` - CI-only warm-up of exercised reader routes (see Warm-up below)
- `release-gate-*.ts`, `run-release-gate.ts` - Release-gate automation (`bun --filter e2e test:release-gate`)

## Running Tests

All commands use [Bun](https://bun.sh) and run from the repo root unless noted.

### Basic Commands

```bash
# Run all tests
bun test:e2e

# Same, via the e2e workspace filter
bun --filter e2e test:e2e

# Run tests with UI mode (interactive)
bun test:ui

# Run tests in headed mode (see browser)
bun test:headed

# Debug tests step by step
bun test:debug

# Show test report
bun test:report
```

### Advanced Commands

```bash
# Run a specific test file
bun --filter e2e test:e2e tests/navigation.spec.ts

# Run a single project
bun --filter e2e test:e2e --project=chromium

# Run tests matching a pattern
bun --filter e2e test:e2e --grep "navigation"

# Local experiments: override the worker count.
# CI uses 2 workers (measured in PR #192); --workers=1 reproduces the pre-change CI setting.
bun --filter e2e test:e2e --workers=1
```

## Projects and Browsers

The config (`playwright.config.ts`) defines exactly three projects:

- **`chromium`** (Desktop Chrome) - all specs except `reader-mobile.spec.ts` and the two `*-deployed.spec.ts`
- **`mobile-chrome`** (Pixel 5) and **`mobile-safari`** (iPhone 12, WebKit) - the `reader-mobile`, `reader-visual`, `reader-crossroads`, `story-map` and `my-progress` specs only

There is no Firefox project.

### Browsers: CI vs local

- **CI** installs only the headless Chromium shell and WebKit (`bunx playwright install --with-deps --only-shell chromium webkit`, with `PLAYWRIGHT_BROWSERS_PATH=0`) and runs headless.
- **Locally**, run `bunx playwright install --with-deps chromium webkit` once from `packages/e2e`. `bun test:headed` / `bun test:debug` need the full Chromium build (the `--only-shell` install is not enough for them).
- A `BASE_URL` pointing at a deployed origin is only for the release-gate configs (`playwright.release-gate.config.ts`) - never set it for the default config, which serves `http://localhost:5090`.

## Test Categories

### 🧭 Navigation Tests

- Full user journey flow
- Browser back/forward navigation
- Responsive design on different viewports
- Mobile and tablet compatibility (via the mobile projects)

### 📖 Reader Tests

- Reader layout, visual novel flow, crossroads choices
- Mobile reader experience (`reader-mobile`, run on Pixel 5 and iPhone 12)
- Lazy loading of story modules

### 📚 Story Tests

- Story selection and story-specific specs (`story-select`, `story-map`, `story-mysteries`)
- Progress tracking (`my-progress`, `bookmarks`, `character-notes`)

### 🚢 Release-gate Tests

- `visual-novel-deployed` and `auth-deployed` against a deployed origin via the release-gate config

## Page Object Model

The tests use the Page Object Model pattern for better maintainability:

```typescript
import { MainMenuPage, StoriesPage } from './utils';

test('example', async ({ page }) => {
  const mainMenu = new MainMenuPage(page);
  await mainMenu.goto();
  await mainMenu.clickStartGame();
});
```

## Configuration

The tests are configured to:

- Run on three projects: `chromium` (Desktop Chrome), `mobile-chrome` (Pixel 5) and `mobile-safari` (iPhone 12/WebKit) - no Firefox project
- Start the Astro dev server automatically on port 5090 (`cd ../../apps/web && bun run dev`)
- Use 2 workers on CI (local runs use Playwright's default)
- Retry failed tests 2 times on CI (0 locally)
- Capture a trace on first retry and a screenshot on failure
- Generate HTML reports

### Warm-up

On CI only, and only when the base URL is a loopback HTTP(S) origin, `tests/global-setup.ts` visits the six reader stories exercised by this suite (`train_adventure`, `the_seventh_mirror`, `dont_save_me_before_midnight`, `elevator_game`, `three_am_laundromat`, `day_4012`) and the train notes route once before workers start. The Astro dev server compiles story modules lazily on first request, and two workers used to stall it (see `character-notes.spec.ts`). Route navigation and readiness share a 120-second hard budget, and setup fails loudly if any route does not become ready in time. Browser cleanup is unconditional and outside that budget, so cleanup can add extra time after the final readiness check. Local runs skip it.

## CI/CD

Tests run via the GitHub Actions workflow `.github/workflows/e2e-tests.yml` (workflow name `E2E Tests`, job `e2e`) on:

- Push to `main`
- Pull requests to `main` (`opened`, `synchronize`, `reopened`, `ready_for_review`) - draft PRs skip the job (the required check reports skipped)
- Manual `workflow_dispatch`

Concurrency: first-attempt PR runs are grouped by PR number, so a newer push cancels the older in-progress run. Re-runs (attempt 2+) use their own run-ID group instead of the PR group, so they cannot replace a pending latest-revision run; they run independently rather than queueing with PR pushes. `main` pushes and manual dispatches each get their own concurrency group and never cancel each other.

The job uses a PostgreSQL 16 service container (started before the steps). It installs dependencies with `bun install --frozen-lockfile`, runs the release-gate automation unit tests, the database migrations and the reading-progress real-Postgres tests, then launches Playwright. The HTML report is uploaded as artifact `e2e-playwright-report-<run_id>-<attempt>` after non-cancelled runs, and retained for 30 days.

## Best Practices

1. **Use Page Objects** - For reusable page interactions
2. **Wait for Elements** - Use proper waiting strategies
3. **Descriptive Tests** - Write clear test descriptions
4. **Parallel Safe** - Ensure tests can run in parallel
5. **Clean State** - Each test should be independent
6. **Responsive Testing** - Test different viewport sizes
7. **Accessibility** - Include accessibility checks

## Debugging

### Visual Debugging

```bash
# Run with headed browser
bun test:headed

# Debug mode with step-by-step execution
bun test:debug
```

### Screenshots and Traces

Screenshots on failure and traces on first retry are configured in `playwright.config.ts` (`use.screenshot: 'only-on-failure'`, `use.trace: 'on-first-retry'`). For a one-off trace:

```bash
# Generate a trace
bun --filter e2e test:e2e --trace=on

# View traces
bunx playwright show-trace trace.zip
```

## Common Issues

### Port Conflicts

If port 5090 is in use, update `playwright.config.ts` — `webServer.url` and `use.baseURL` must point at the same origin (`bun run dev` hardcodes `--port 5090`, so run its prerequisite steps and launch Astro directly):

```typescript
use: {
  baseURL: process.env.BASE_URL ?? 'http://127.0.0.1:3000',
},
webServer: {
  command: 'cd ../../apps/web && bun --filter @aquila/stories compile --quiet && bun scripts/generate-zh-proxy-pages.ts && bunx astro dev --host 127.0.0.1 --port 3000',
  url: 'http://127.0.0.1:3000',
}
```

### Flaky Tests

Use proper waiting strategies:

```typescript
// Wait for element to be visible
await expect(page.locator('#element')).toBeVisible();

// Wait for network to be idle
await page.waitForLoadState('networkidle');
```

### Test Isolation

Ensure tests don't depend on each other:

```typescript
test.beforeEach(async ({ page }) => {
  // Reset to clean state
  await page.goto('/');
});
```
