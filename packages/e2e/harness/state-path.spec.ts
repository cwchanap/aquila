import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    RELEASE_GATE_STORAGE_STATE_DIR_ENV,
    releaseGateCredentialMode,
} from '../release-gate-automation';

/**
 * Runs inside a real Playwright worker process. Global setup ran in the
 * runner process and published its random state dir through the environment;
 * this worker re-evaluated the config module and must have resolved the SAME
 * path — proving `use.storageState` points at the file global setup actually
 * wrote, not a fresh per-process random path.
 *
 * The persisted cookie shape depends on the credential mode the runner
 * selected: cookie-file mode re-homes the operator's exact dummy cookie,
 * bypass-secret mode keeps whatever the dummy server minted. Both must be
 * exactly the scoped `_vercel_jwt` — never session extras.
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
        cookies: Record<string, unknown>[];
        origins?: unknown[];
    };
    expect(persisted.origins ?? []).toEqual([]);

    // Same precedence as global setup: an empty file env or a set bypass
    // secret both land on bypass-secret mode, not cookie-file.
    const fileMode = releaseGateCredentialMode() === 'cookie-file';
    if (fileMode) {
        // Cookie-file mode: the operator file's single cookie is re-homed
        // verbatim — exact value, host pin, flags and a live expiry.
        expect(persisted.cookies).toHaveLength(1);
        const cookie = persisted.cookies[0];
        expect(cookie).toMatchObject({
            name: '_vercel_jwt',
            value: 'dummy-file-mode-jwt',
            domain: '127.0.0.1',
            path: '/',
            httpOnly: true,
            secure: true,
            sameSite: 'Lax',
        });
        expect(typeof cookie.expires).toBe('number');
        expect(cookie.expires as number).toBeGreaterThan(
            Math.floor(Date.now() / 1000)
        );
    } else {
        // Bypass-secret mode: exactly the scoped protection cookie the
        // dummy bootstrap minted — never a session extra alongside it.
        expect(persisted.cookies).toHaveLength(1);
        expect(persisted.cookies[0]).toMatchObject({
            name: '_vercel_jwt',
            value: 'dummy-state-path-jwt',
            domain: '127.0.0.1',
            path: '/',
        });
    }
});
