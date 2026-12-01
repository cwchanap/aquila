import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RELEASE_GATE_STORAGE_STATE_DIR_ENV } from '../release-gate-automation';

/**
 * Runs inside a real Playwright worker process. Global setup ran in the
 * runner process and published its random state dir through the environment;
 * this worker re-evaluated the config module and must have resolved the SAME
 * path — proving `use.storageState` points at the file global setup actually
 * wrote, not a fresh per-process random path.
 */
test('worker storage-state path matches the runner-written state', () => {
    const state = test.info().project.use.storageState;
    expect(typeof state).toBe('string');
    if (typeof state !== 'string') {
        throw new Error('expected a storage-state path string');
    }

    const inheritedDir = process.env[RELEASE_GATE_STORAGE_STATE_DIR_ENV];
    if (inheritedDir === undefined) {
        throw new Error(
            `${RELEASE_GATE_STORAGE_STATE_DIR_ENV} was not inherited by the worker`
        );
    }
    expect(state).toBe(join(inheritedDir, 'storage-state.json'));

    const persisted = JSON.parse(readFileSync(state, 'utf8')) as {
        cookies: { name: string }[];
    };
    expect(persisted.cookies.map(cookie => cookie.name)).toContain(
        '_vercel_jwt'
    );
});
