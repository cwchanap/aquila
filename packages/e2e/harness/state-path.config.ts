import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';
import {
    RELEASE_GATE_STORAGE_STATE_PATH,
    RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV,
    assertReleaseGateStateFileOutsideRoots,
} from '../release-gate-automation';

// The orchestrating test MUST supply an isolated output dir inside its own
// temp root. There is deliberately no fallback: this config is evaluated in
// BOTH the runner and every worker process, so a per-evaluation mkdtemp
// would leak a separate unused dir per process, and the Playwright default
// (packages/e2e/test-results) is cleared at startup and belongs to the real
// E2E suites.
const outputDir = process.env.HARNESS_OUTPUT_DIR;
if (!outputDir) {
    throw new Error(
        'harness/state-path.config.ts requires HARNESS_OUTPUT_DIR pointing ' +
            "inside the orchestrator's isolated temp dir"
    );
}

// Mirror the production config's config-eval guard: whenever the operator
// state path is configured it must sit outside every directory Playwright
// can serve or clean — the harness's own outputDir included — and must not
// BE the last-run output. The harness exercises the real check so a
// colliding --last-failed-file / PLAYWRIGHT_LAST_RUN_OUTPUT_FILE or a file
// under HARNESS_OUTPUT_DIR is refused here exactly as in the gate.
const operatorStateFile =
    process.env[RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV];
if (operatorStateFile !== undefined && operatorStateFile !== '') {
    assertReleaseGateStateFileOutsideRoots({
        storageStatePath: operatorStateFile,
        configDir: dirname(fileURLToPath(import.meta.url)),
        testDir: '.',
        outputDir,
        argv: process.argv,
        env: process.env,
    });
}

/**
 * Minimal harness config for the storage-state path regression: it reuses the
 * REAL release-gate global setup/teardown and the same `use.storageState`
 * resolution as playwright.release-gate.config.ts, against a local HTTP
 * server supplied via HARNESS_BASE_URL. No browser is launched — the spec
 * only inspects `test.info().project.use` inside a worker process.
 */
export default defineConfig({
    testDir: '.',
    testMatch: /state-path\.spec\.ts/,
    globalSetup: '../release-gate-global-setup.ts',
    globalTeardown: '../release-gate-global-teardown.ts',
    workers: 1,
    reporter: [['list']],
    outputDir,
    use: {
        baseURL: process.env.HARNESS_BASE_URL,
        storageState: RELEASE_GATE_STORAGE_STATE_PATH,
    },
    projects: [{ name: 'state-path' }],
});
