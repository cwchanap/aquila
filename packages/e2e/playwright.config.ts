import { defineConfig, devices } from '@playwright/test';
import { isCiEnabled } from './tests/support/ci';

const REMOTE_RELEASE_GATE_SPEC =
    /(visual-novel-deployed|auth-deployed)\.spec\.ts/;
const CI = isCiEnabled(process.env.CI);

export default defineConfig({
    testDir: './tests',
    // Bun-only support tests run through test:release-gate-config, not under
    // Playwright's Node loader. Keep the broad browser suite spec-only.
    testMatch: /.*\.spec\.ts/,
    globalSetup: './tests/global-setup.ts',
    testIgnore: REMOTE_RELEASE_GATE_SPEC,
    webServer: {
        command: 'cd ../../apps/web && bun run dev',
        url: 'http://localhost:5090',
        reuseExistingServer: !CI,
        timeout: 120_000,
        env: {
            DATABASE_URL:
                process.env.DATABASE_URL ??
                'postgresql://postgres:postgres@localhost:5432/aquila_e2e',
            NODE_ENV: process.env.NODE_ENV ?? 'test',
            CI: CI ? (process.env.CI ?? 'true') : '',
        },
    },
    fullyParallel: true,
    forbidOnly: CI,
    retries: CI ? 2 : 0,
    workers: CI ? 2 : undefined,
    reporter: [['html', { open: 'never' }], ['list']],
    use: {
        baseURL: process.env.BASE_URL ?? 'http://localhost:5090',
        trace: 'on-first-retry',
        screenshot: 'only-on-failure',
    },
    projects: [
        {
            name: 'chromium',
            use: { ...devices['Desktop Chrome'] },
            // Project-level testIgnore replaces the top-level value, so keep
            // the remote-only spec excluded alongside the desktop-only rule.
            testIgnore: [REMOTE_RELEASE_GATE_SPEC, /reader-mobile\.spec\.ts/],
        },
        {
            name: 'mobile-chrome',
            use: { ...devices['Pixel 5'] },
            testMatch:
                /(reader-(mobile|visual|crossroads)|story-map|my-progress|endings)\.spec\.ts/,
        },
        {
            name: 'mobile-safari',
            use: { ...devices['iPhone 12'] },
            testMatch:
                /(reader-(mobile|visual|crossroads)|story-map|my-progress|endings)\.spec\.ts/,
        },
    ],
});
