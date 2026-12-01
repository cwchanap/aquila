import { describe, expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const E2E_DIR = dirname(fileURLToPath(import.meta.url));
const PLAYWRIGHT_CLI = join(
    E2E_DIR,
    'node_modules',
    '@playwright',
    'test',
    'cli.js'
);

/**
 * Process-boundary regression for the credentialed storage-state path.
 * `--list` cannot prove this: it never spawns workers or runs global setup.
 * This test runs a REAL `playwright test` invocation (Node runtime, same as
 * CI) against a local dummy HTTP server: global setup bootstraps a dummy
 * `_vercel_jwt` cookie into the runner-chosen random state dir, publishes it
 * to workers through the environment, and the worker-side spec asserts
 * `use.storageState` resolves to the exact file global setup wrote. Without
 * the env inheritance each worker computes a fresh random path and the spec
 * fails on the missing file. The child is spawned asynchronously (never
 * spawnSync) so this process's event loop stays free to answer the dummy
 * server's requests while Playwright runs.
 */
describe('release-gate storage-state path across processes', () => {
    test('worker resolves the runner-written storage state', async () => {
        const server = createServer((_req, res) => {
            res.writeHead(200, {
                'content-type': 'text/plain',
                'set-cookie':
                    '_vercel_jwt=dummy-state-path-jwt; Path=/; HttpOnly',
            });
            res.end('ok');
        });
        await new Promise<void>(resolve =>
            server.listen(0, '127.0.0.1', resolve)
        );
        const address = server.address();
        if (address === null || typeof address === 'string') {
            throw new Error('test server has no TCP address');
        }

        const child = spawn(
            'node',
            [
                PLAYWRIGHT_CLI,
                'test',
                '--config',
                'harness/state-path.config.ts',
            ],
            {
                cwd: E2E_DIR,
                env: {
                    ...process.env,
                    VERCEL_AUTOMATION_BYPASS_SECRET: 'DUMMY-STATE-PATH-SECRET',
                    HARNESS_BASE_URL: `http://127.0.0.1:${address.port}`,
                },
            }
        );
        const killTimer = setTimeout(() => {
            child.kill('SIGKILL');
        }, 110_000);
        killTimer.unref();

        if (child.stdout === null || child.stderr === null) {
            throw new Error('playwright child stdio was not piped');
        }
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', chunk => {
            stdout += chunk;
        });
        child.stderr.on('data', chunk => {
            stderr += chunk;
        });
        const exitCode = await new Promise<number | null>((resolve, reject) => {
            child.on('error', reject);
            child.on('close', code => resolve(code));
        });
        clearTimeout(killTimer);
        server.close();

        expect(
            exitCode,
            `playwright exited ${exitCode}\n${stdout}\n${stderr}`
        ).toBe(0);
        expect(stdout).toContain('1 passed');
    }, 120_000);
});
