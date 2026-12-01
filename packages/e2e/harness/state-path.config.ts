import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';
import { RELEASE_GATE_STORAGE_STATE_PATH } from '../release-gate-automation';

/**
 * Minimal harness config for the storage-state path regression: it reuses the
 * REAL release-gate global setup/teardown and the same `use.storageState`
 * resolution as playwright.release-gate.config.ts, against a local HTTP
 * server supplied via HARNESS_BASE_URL. No browser is launched — the spec
 * only inspects `test.info().project.use` inside a worker process.
 *
 * outputDir must never be the Playwright default (packages/e2e/test-results):
 * the runner clears outputDir at startup and that directory belongs to the
 * real E2E suites. The orchestrating test supplies HARNESS_OUTPUT_DIR inside
 * its own isolated temp root; the fallback is still a unique temp dir.
 */
export default defineConfig({
    testDir: '.',
    testMatch: /state-path\.spec\.ts/,
    globalSetup: '../release-gate-global-setup.ts',
    globalTeardown: '../release-gate-global-teardown.ts',
    workers: 1,
    reporter: [['list']],
    outputDir:
        process.env.HARNESS_OUTPUT_DIR ??
        mkdtempSync(join(tmpdir(), 'aquila-state-path-results-')),
    use: {
        baseURL: process.env.HARNESS_BASE_URL,
        storageState: RELEASE_GATE_STORAGE_STATE_PATH,
    },
    projects: [{ name: 'state-path' }],
});
