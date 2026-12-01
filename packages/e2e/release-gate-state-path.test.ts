import { describe, expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RELEASE_GATE_STORAGE_STATE_DIR_ENV } from './release-gate-automation';

const E2E_DIR = dirname(fileURLToPath(import.meta.url));
const PLAYWRIGHT_CLI = join(
    E2E_DIR,
    'node_modules',
    '@playwright',
    'test',
    'cli.js'
);

const DUMMY_BYPASS_SECRET = 'DUMMY-STATE-PATH-SECRET';

// Internal variables that must never leak from this process's environment
// into the Playwright RUNNER: a pre-seeded state-dir value could false-pass
// the baseline if publishing broke, and a stray TEST_WORKER_INDEX would make
// the runner itself look like a worker and adopt a foreign directory.
const STRIPPED_ENV_VARS = new Set([
    RELEASE_GATE_STORAGE_STATE_DIR_ENV,
    'TEST_WORKER_INDEX',
    'TEST_PARALLEL_INDEX',
]);

type GateRun = {
    exitCode: number | null;
    stdout: string;
    stderr: string;
};

/**
 * Run the REAL `playwright test` CLI (Node runtime, same as CI) against a
 * local dummy HTTP server that sets a dummy `_vercel_jwt` cookie. Global
 * setup bootstraps the cookie into the runner-chosen random state dir,
 * publishes it to workers through the environment, and the worker-side spec
 * asserts `use.storageState` resolves to the exact file global setup wrote.
 *
 * `runnerTemp` becomes the child's RUNNER_TEMP, so the runner-owned state
 * dir and the harness output dir land inside a directory the caller owns
 * and removes wholesale — covering anything a SIGKILLed child leaves behind
 * when Playwright teardown never runs. The child is spawned asynchronously
 * (never spawnSync) so this process's event loop stays free to answer the
 * dummy server's requests while Playwright runs; all parent-side cleanup
 * lives in `finally` so spawn errors cannot leak the server or timer.
 */
async function runPlaywrightGate(options: {
    runnerTemp: string;
    extraEnv?: Record<string, string>;
}): Promise<GateRun> {
    const server = createServer((_req, res) => {
        res.writeHead(200, {
            'content-type': 'text/plain',
            'set-cookie': '_vercel_jwt=dummy-state-path-jwt; Path=/; HttpOnly',
        });
        res.end('ok');
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (address === null || typeof address === 'string') {
        server.close();
        throw new Error('test server has no TCP address');
    }

    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
        if (value !== undefined && !STRIPPED_ENV_VARS.has(key)) {
            env[key] = value;
        }
    }
    Object.assign(env, {
        VERCEL_AUTOMATION_BYPASS_SECRET: DUMMY_BYPASS_SECRET,
        HARNESS_BASE_URL: `http://127.0.0.1:${address.port}`,
        RUNNER_TEMP: options.runnerTemp,
        HARNESS_OUTPUT_DIR: join(options.runnerTemp, 'results'),
    });
    Object.assign(env, options.extraEnv);

    const child = spawn(
        'node',
        [PLAYWRIGHT_CLI, 'test', '--config', 'harness/state-path.config.ts'],
        { cwd: E2E_DIR, env }
    );
    let exited = false;
    const killTimer = setTimeout(() => {
        child.kill('SIGKILL');
    }, 110_000);
    killTimer.unref();
    try {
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
            child.on('close', code => {
                exited = true;
                resolve(code);
            });
        });
        return { exitCode, stdout, stderr };
    } finally {
        clearTimeout(killTimer);
        // A still-running child (spawn error path or an await that threw)
        // must not outlive this helper; SIGKILL skips Playwright teardown,
        // which is exactly why callers isolate RUNNER_TEMP.
        if (!exited) {
            child.kill('SIGKILL');
        }
        server.close();
    }
}

function stateDirEntries(runnerTemp: string): string[] {
    return readdirSync(runnerTemp)
        .filter(name => name.startsWith('aquila-release-gate-'))
        .sort();
}

describe('release-gate storage-state path across processes', () => {
    test('worker resolves the runner-written storage state', async () => {
        const runnerTemp = mkdtempSync(join(tmpdir(), 'aquila-state-path-'));
        try {
            const run = await runPlaywrightGate({ runnerTemp });
            expect(
                run.exitCode,
                `playwright exited ${run.exitCode}\n${run.stdout}\n${run.stderr}`
            ).toBe(0);
            expect(run.stdout).toContain('1 passed');
            // Global teardown removed the runner-owned state dir; only the
            // harness output dir remains inside the isolated temp root.
            expect(stateDirEntries(runnerTemp)).toEqual([]);
        } finally {
            rmSync(runnerTemp, { recursive: true, force: true });
        }
    }, 120_000);

    test('worker resolves state when RUNNER_TEMP has a trailing slash', async () => {
        const runnerTemp = mkdtempSync(join(tmpdir(), 'aquila-state-path-'));
        try {
            // runnerTempRoot() must normalize the trailing slash identically
            // in runner and worker, or isPlausibleStateDir rejects the
            // runner-published dir and the worker falls back to a fresh
            // random path the spec then cannot find.
            const run = await runPlaywrightGate({
                runnerTemp: `${runnerTemp}/`,
            });
            expect(
                run.exitCode,
                `playwright exited ${run.exitCode}\n${run.stdout}\n${run.stderr}`
            ).toBe(0);
            expect(run.stdout).toContain('1 passed');
            expect(stateDirEntries(runnerTemp)).toEqual([]);
        } finally {
            rmSync(runnerTemp, { recursive: true, force: true });
        }
    }, 120_000);

    test('a pre-seeded state dir is ignored by the runner and left untouched', async () => {
        const runnerTemp = mkdtempSync(join(tmpdir(), 'aquila-state-path-'));
        try {
            // Plausible-shaped foreign directory: a direct child of the
            // runner temp root with the expected prefix — exactly what a
            // stale or hostile pre-seeded env value would name.
            const preseeded = join(runnerTemp, 'aquila-release-gate-preseeded');
            mkdirSync(preseeded, { recursive: true });
            writeFileSync(join(preseeded, 'sentinel.txt'), 'do-not-touch');

            const run = await runPlaywrightGate({
                runnerTemp,
                extraEnv: {
                    [RELEASE_GATE_STORAGE_STATE_DIR_ENV]: preseeded,
                },
            });
            expect(
                run.exitCode,
                `playwright exited ${run.exitCode}\n${run.stdout}\n${run.stderr}`
            ).toBe(0);
            expect(run.stdout).toContain('1 passed');

            // The runner never adopted the pre-seeded dir: nothing was
            // written into it, its sentinel survives, and teardown did not
            // delete it.
            expect(readFileSync(join(preseeded, 'sentinel.txt'), 'utf8')).toBe(
                'do-not-touch'
            );
            expect(readdirSync(preseeded)).toEqual(['sentinel.txt']);
            // The runner's own fresh dir was created and torn down inside
            // the same temp root — the only survivor is the pre-seeded one.
            expect(stateDirEntries(runnerTemp)).toEqual([
                'aquila-release-gate-preseeded',
            ]);
        } finally {
            rmSync(runnerTemp, { recursive: true, force: true });
        }
    }, 120_000);
});
