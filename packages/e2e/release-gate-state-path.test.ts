import { describe, expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
    RELEASE_GATE_STORAGE_STATE_DIR_ENV,
    RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV,
} from './release-gate-automation';

const E2E_DIR = dirname(fileURLToPath(import.meta.url));
// Resolve the installed CLI through the declared dependency's package.json,
// realpath'd — the same resolution run-release-gate.ts uses, robust to
// bun/npm/pnpm layouts instead of assuming a package-local node_modules.
const PLAYWRIGHT_CLI = join(
    dirname(
        realpathSync(
            createRequire(import.meta.url).resolve(
                '@playwright/test/package.json'
            )
        )
    ),
    'cli.js'
);

const DUMMY_BYPASS_SECRET = 'DUMMY-STATE-PATH-SECRET';

// Internal variables that must never leak from this process's environment
// into the Playwright RUNNER: a pre-seeded state-dir value could false-pass
// the baseline if publishing broke; worker-index markers would make the
// runner itself look like a worker; PLAYWRIGHT_LAST_RUN_OUTPUT_FILE could
// redirect the last-run JSON onto the real E2E suite's test-results; and an
// operator's RELEASE_GATE_VERCEL_STORAGE_STATE_FILE would be forwarded to
// the harness, where the config guard rejects paths inside the checkout.
// Cases that need one of these re-adds it deliberately via extraEnv.
const STRIPPED_ENV_VARS = new Set([
    RELEASE_GATE_STORAGE_STATE_DIR_ENV,
    RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV,
    'TEST_WORKER_INDEX',
    'TEST_PARALLEL_INDEX',
    'PLAYWRIGHT_LAST_RUN_OUTPUT_FILE',
]);

type GateRun = {
    exitCode: number | null;
    stdout: string;
    stderr: string;
    /** Requests the dummy bootstrap server received during the run. */
    requestCount: number;
};

/**
 * Allocate the isolated RUNNER_TEMP for one harness run. os.tmpdir() honors
 * TMPDIR verbatim — a RELATIVE TMPDIR would return a relative path, and
 * mkdtemp/join/rmSync would then resolve against whichever cwd each process
 * happens to have (this test, the Playwright runner, each worker), letting
 * the state dir, harness output and last-run file escape the intended root.
 * resolve() pins an absolute normalized root before allocation; every path
 * derived from runnerTemp (results/, .last-run.json, RUNNER_TEMP itself)
 * stays inside it.
 */
function freshRunnerTemp(): string {
    return mkdtempSync(join(resolve(tmpdir()), 'aquila-state-path-'));
}

/**
 * Run the REAL `playwright test` CLI (Node runtime, same as CI) against a
 * local dummy HTTP server that sets a dummy `_vercel_jwt` cookie. Global
 * setup bootstraps the cookie into the runner-chosen random state dir,
 * publishes it to workers through the environment, and the worker-side spec
 * asserts `use.storageState` resolves to the exact file global setup wrote.
 *
 * `runnerTemp` becomes the child's RUNNER_TEMP, so the runner-owned state
 * dir, the harness output dir and the pinned last-run file all land inside
 * a directory the caller owns and removes wholesale — covering anything a
 * SIGKILLed child leaves behind when Playwright teardown never runs. The
 * child is spawned asynchronously (never spawnSync) so this process's event
 * loop stays free to answer the dummy server's requests while Playwright
 * runs; ALL parent-side cleanup — listen errors, synchronous spawn throws
 * (e.g. E2BIG), and the kill timer — lives in `finally`.
 */
async function runPlaywrightGate(options: {
    runnerTemp: string;
    /** Script the runner process is invoked through; defaults to the real CLI. */
    entryScript?: string;
    extraEnv?: Record<string, string>;
    extraArgs?: string[];
}): Promise<GateRun> {
    let requestCount = 0;
    const server = createServer((_req, res) => {
        requestCount += 1;
        res.writeHead(200, {
            'content-type': 'text/plain',
            'set-cookie': '_vercel_jwt=dummy-state-path-jwt; Path=/; HttpOnly',
        });
        res.end('ok');
    });
    let child: ReturnType<typeof spawn> | undefined;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    let exited = false;
    try {
        // listen() errors must reject this promise — resolving-only would
        // hang until the test timeout instead of failing fast.
        await new Promise<void>((resolve, reject) => {
            server.once('error', reject);
            server.listen(0, '127.0.0.1', resolve);
        });
        const address = server.address();
        if (address === null || typeof address === 'string') {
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

        // spawn() itself can throw synchronously (e.g. E2BIG on a huge env);
        // because it sits inside try, the finally below still closes the
        // server. Async spawn keeps this process's event loop free to serve
        // the dummy HTTP requests while Playwright runs.
        const proc = spawn(
            'node',
            [
                options.entryScript ?? PLAYWRIGHT_CLI,
                'test',
                '--config',
                'harness/state-path.config.ts',
                // Pin the last-run JSON inside the isolated temp root. The
                // CLI flag takes precedence over an inherited
                // PLAYWRIGHT_LAST_RUN_OUTPUT_FILE in Playwright's
                // LastRunReporter, so the harness can never overwrite the
                // real suites' test-results/.last-run.json.
                '--last-failed-file',
                join(options.runnerTemp, '.last-run.json'),
                ...(options.extraArgs ?? []),
            ],
            { cwd: E2E_DIR, env }
        );
        child = proc;
        killTimer = setTimeout(() => {
            proc.kill('SIGKILL');
        }, 110_000);
        killTimer.unref();

        if (proc.stdout === null || proc.stderr === null) {
            throw new Error('playwright child stdio was not piped');
        }
        let stdout = '';
        let stderr = '';
        proc.stdout.on('data', chunk => {
            stdout += chunk;
        });
        proc.stderr.on('data', chunk => {
            stderr += chunk;
        });
        const exitCode = await new Promise<number | null>((resolve, reject) => {
            proc.on('error', reject);
            proc.on('close', code => {
                exited = true;
                resolve(code);
            });
        });
        return { exitCode, stdout, stderr, requestCount };
    } finally {
        if (killTimer !== undefined) {
            clearTimeout(killTimer);
        }
        // A still-running child (spawn 'error' rejection or any other early
        // throw) must not outlive this helper; SIGKILL skips Playwright
        // teardown, which is exactly why callers isolate RUNNER_TEMP.
        if (child !== undefined && !exited) {
            child.kill('SIGKILL');
        }
        if (server.listening) {
            server.close();
        }
    }
}

function stateDirEntries(runnerTemp: string): string[] {
    return readdirSync(runnerTemp)
        .filter(name => name.startsWith('aquila-release-gate-'))
        .sort();
}

/** Shared tail for the pre-seeded-dir cases: run passed, foreign dir intact. */
function expectRunPassed(run: GateRun): void {
    expect(
        run.exitCode,
        `playwright exited ${run.exitCode}\n${run.stdout}\n${run.stderr}`
    ).toBe(0);
    expect(run.stdout).toContain('1 passed');
}

function plantPreseededDir(runnerTemp: string): string {
    // Plausible-shaped foreign directory: a direct child of the runner
    // temp root with the expected prefix — exactly what a stale or hostile
    // pre-seeded env value would name.
    const preseeded = join(runnerTemp, 'aquila-release-gate-preseeded');
    mkdirSync(preseeded, { recursive: true });
    writeFileSync(join(preseeded, 'sentinel.txt'), 'do-not-touch');
    return preseeded;
}

function expectPreseededUntouched(runnerTemp: string, preseeded: string): void {
    expect(readFileSync(join(preseeded, 'sentinel.txt'), 'utf8')).toBe(
        'do-not-touch'
    );
    expect(readdirSync(preseeded)).toEqual(['sentinel.txt']);
    // The runner's own fresh dir was created and torn down inside the same
    // temp root — the only survivor is the pre-seeded one.
    expect(stateDirEntries(runnerTemp)).toEqual([
        'aquila-release-gate-preseeded',
    ]);
}

describe('release-gate storage-state path across processes', () => {
    test('worker resolves the runner-written storage state', async () => {
        const runnerTemp = freshRunnerTemp();
        try {
            const run = await runPlaywrightGate({ runnerTemp });
            expectRunPassed(run);
            // Bypass-secret mode bootstraps through the dummy server.
            expect(run.requestCount).toBeGreaterThan(0);
            // Global teardown removed the runner-owned state dir; only the
            // harness output dir remains inside the isolated temp root.
            expect(stateDirEntries(runnerTemp)).toEqual([]);
        } finally {
            rmSync(runnerTemp, { recursive: true, force: true });
        }
    }, 120_000);

    test('worker resolves state when RUNNER_TEMP has a trailing slash', async () => {
        const runnerTemp = freshRunnerTemp();
        try {
            // runnerTempRoot() must normalize the trailing slash identically
            // in runner and worker, or isPlausibleStateDir rejects the
            // runner-published dir and the worker falls back to a fresh
            // random path the spec then cannot find.
            const run = await runPlaywrightGate({
                runnerTemp: `${runnerTemp}/`,
            });
            expectRunPassed(run);
            expect(stateDirEntries(runnerTemp)).toEqual([]);
        } finally {
            rmSync(runnerTemp, { recursive: true, force: true });
        }
    }, 120_000);

    test('a pre-seeded state dir is ignored by the runner and left untouched', async () => {
        const runnerTemp = freshRunnerTemp();
        try {
            const preseeded = plantPreseededDir(runnerTemp);
            const run = await runPlaywrightGate({
                runnerTemp,
                extraEnv: {
                    [RELEASE_GATE_STORAGE_STATE_DIR_ENV]: preseeded,
                },
            });
            expectRunPassed(run);
            expectPreseededUntouched(runnerTemp, preseeded);
        } finally {
            rmSync(runnerTemp, { recursive: true, force: true });
        }
    }, 120_000);

    test('inherited worker markers cannot turn the runner into a worker', async () => {
        const runnerTemp = freshRunnerTemp();
        try {
            const preseeded = plantPreseededDir(runnerTemp);
            // A runner launched from inside a Playwright worker inherits
            // TEST_WORKER_INDEX/TEST_PARALLEL_INDEX — env markers alone must
            // not make this runner adopt the seeded dir (its argv[1] is the
            // CLI, not workerProcessEntry.js). PLAYWRIGHT_LAST_RUN_OUTPUT_FILE
            // attempts to redirect the last-run JSON; the explicit
            // --last-failed-file inside runnerTemp must win instead.
            const escapedLastRun = join(
                runnerTemp,
                'env-escaped-last-run.json'
            );
            const run = await runPlaywrightGate({
                runnerTemp,
                extraEnv: {
                    TEST_WORKER_INDEX: '0',
                    TEST_PARALLEL_INDEX: '0',
                    [RELEASE_GATE_STORAGE_STATE_DIR_ENV]: preseeded,
                    PLAYWRIGHT_LAST_RUN_OUTPUT_FILE: escapedLastRun,
                },
            });
            expectRunPassed(run);
            expectPreseededUntouched(runnerTemp, preseeded);

            // The env-var redirect never wrote; the pinned flag path did.
            expect(existsSync(escapedLastRun)).toBe(false);
            const lastRun = JSON.parse(
                readFileSync(join(runnerTemp, '.last-run.json'), 'utf8')
            ) as { status?: string };
            expect(lastRun.status).toBe('passed');
        } finally {
            rmSync(runnerTemp, { recursive: true, force: true });
        }
    }, 120_000);

    test('a foreign wrapper at a look-alike worker path cannot spoof worker identity', async () => {
        const runnerTemp = freshRunnerTemp();
        try {
            const preseeded = plantPreseededDir(runnerTemp);
            // Force ESM module scope inside the temp root: with no
            // package.json a .js file defaults to CommonJS, but a relative
            // TMPDIR could place runnerTemp under the ESM-scoped e2e
            // workspace — the wrapper must run in either scope, which is
            // why it uses dynamic import() rather than require().
            writeFileSync(
                join(runnerTemp, 'package.json'),
                '{"type":"module"}\n'
            );
            // An unrelated script parked at a path whose REALPATH ends with
            // .../playwright/lib/worker/workerProcessEntry.js — the old
            // suffix check would accept it; only canonical equality with
            // the installed entry rejects it. It loads the real CLI
            // in-process via dynamic import() of a file URL (realpath'd so
            // the ESM loader cannot be tripped by the @playwright/test
            // symlink), keeping argv[1] on the foreign wrapper.
            const wrapperDir = join(
                runnerTemp,
                'fake',
                'node_modules',
                'playwright',
                'lib',
                'worker'
            );
            mkdirSync(wrapperDir, { recursive: true });
            const wrapper = join(wrapperDir, 'workerProcessEntry.js');
            const cliUrl = pathToFileURL(realpathSync(PLAYWRIGHT_CLI)).href;
            writeFileSync(
                wrapper,
                `import(${JSON.stringify(cliUrl)}).catch(error => {\n` +
                    `    console.error(error);\n` +
                    `    process.exit(1);\n` +
                    `});\n`
            );
            const run = await runPlaywrightGate({
                runnerTemp,
                entryScript: wrapper,
                extraEnv: {
                    TEST_WORKER_INDEX: '0',
                    TEST_PARALLEL_INDEX: '0',
                    [RELEASE_GATE_STORAGE_STATE_DIR_ENV]: preseeded,
                },
            });
            expectRunPassed(run);
            expectPreseededUntouched(runnerTemp, preseeded);
        } finally {
            rmSync(runnerTemp, { recursive: true, force: true });
        }
    }, 120_000);

    test('cookie-file mode: worker receives the operator storage-state cookie', async () => {
        const runnerTemp = freshRunnerTemp();
        try {
            // Operator-prepared Playwright-style storage state: exactly one
            // _vercel_jwt pinned to the harness host (127.0.0.1), Secure +
            // HttpOnly, live expires — the same shape the contract demands.
            const stateFile = join(runnerTemp, 'operator-state.json');
            const stateJson = JSON.stringify({
                cookies: [
                    {
                        name: '_vercel_jwt',
                        value: 'dummy-file-mode-jwt',
                        domain: '127.0.0.1',
                        path: '/',
                        expires: Math.floor(Date.now() / 1000) + 3600,
                        httpOnly: true,
                        secure: true,
                        sameSite: 'Lax',
                    },
                ],
                origins: [],
            });
            writeFileSync(stateFile, stateJson, { mode: 0o600 });
            const run = await runPlaywrightGate({
                runnerTemp,
                extraEnv: {
                    // Empty secret drops bypass-secret mode; the storage
                    // state file selects cookie-file mode instead.
                    VERCEL_AUTOMATION_BYPASS_SECRET: '',
                    [RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV]: stateFile,
                },
            });
            expectRunPassed(run);
            // Cookie-file mode never bootstraps: the dummy server saw
            // zero requests — the credential came only from the file.
            expect(run.requestCount).toBe(0);
            // The operator's source file is read-only input: preserved.
            expect(readFileSync(stateFile, 'utf8')).toBe(stateJson);
            // Private per-run state was published to the worker and the
            // runner-owned dir cleaned up by global teardown.
            expect(stateDirEntries(runnerTemp)).toEqual([]);
        } finally {
            rmSync(runnerTemp, { recursive: true, force: true });
        }
    }, 120_000);

    test('cookie-file mode refuses a --trace override at the boundary', async () => {
        const runnerTemp = freshRunnerTemp();
        try {
            const stateFile = join(runnerTemp, 'operator-state.json');
            writeFileSync(
                stateFile,
                JSON.stringify({
                    cookies: [
                        {
                            name: '_vercel_jwt',
                            value: 'dummy-file-mode-jwt',
                            domain: '127.0.0.1',
                            path: '/',
                            expires: Math.floor(Date.now() / 1000) + 3600,
                            httpOnly: true,
                            secure: true,
                        },
                    ],
                    origins: [],
                }),
                { mode: 0o600 }
            );
            const run = await runPlaywrightGate({
                runnerTemp,
                extraArgs: ['--trace', 'on'],
                extraEnv: {
                    VERCEL_AUTOMATION_BYPASS_SECRET: '',
                    [RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV]: stateFile,
                },
            });
            expect(run.exitCode).not.toBe(0);
            expect(run.stdout + run.stderr).toMatch(/tracing off/);
            expect(stateDirEntries(runnerTemp)).toEqual([]);
        } finally {
            rmSync(runnerTemp, { recursive: true, force: true });
        }
    }, 120_000);

    test('cookie-file mode refuses a pw-capable DEBUG selector at the boundary', async () => {
        const runnerTemp = freshRunnerTemp();
        try {
            const stateFile = join(runnerTemp, 'operator-state.json');
            writeFileSync(
                stateFile,
                JSON.stringify({
                    cookies: [
                        {
                            name: '_vercel_jwt',
                            value: 'dummy-file-mode-jwt',
                            domain: '127.0.0.1',
                            path: '/',
                            expires: Math.floor(Date.now() / 1000) + 3600,
                            httpOnly: true,
                            secure: true,
                        },
                    ],
                    origins: [],
                }),
                { mode: 0o600 }
            );
            const run = await runPlaywrightGate({
                runnerTemp,
                extraEnv: {
                    VERCEL_AUTOMATION_BYPASS_SECRET: '',
                    [RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV]: stateFile,
                    DEBUG: 'pw:api',
                },
            });
            expect(run.exitCode).not.toBe(0);
            expect(run.stdout + run.stderr).toMatch(/pw debug logging/);
            expect(stateDirEntries(runnerTemp)).toEqual([]);
        } finally {
            rmSync(runnerTemp, { recursive: true, force: true });
        }
    }, 120_000);

    test('cookie-file mode refuses a last-run output equal to the operator state file', async () => {
        const runnerTemp = freshRunnerTemp();
        try {
            const stateFile = join(runnerTemp, 'operator-state.json');
            writeFileSync(
                stateFile,
                JSON.stringify({
                    cookies: [
                        {
                            name: '_vercel_jwt',
                            value: 'dummy-file-mode-jwt',
                            domain: '127.0.0.1',
                            path: '/',
                            expires: Math.floor(Date.now() / 1000) + 3600,
                            httpOnly: true,
                            secure: true,
                        },
                    ],
                    origins: [],
                }),
                { mode: 0o600 }
            );
            // PLAYWRIGHT_LAST_RUN_OUTPUT_FILE naming the operator file
            // would make the runner overwrite the credential source on
            // every run — the config-eval guard must refuse before any
            // credential work. (The var is stripped from the inherited
            // env by default; extraEnv re-adds it deliberately.)
            const run = await runPlaywrightGate({
                runnerTemp,
                extraEnv: {
                    VERCEL_AUTOMATION_BYPASS_SECRET: '',
                    [RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV]: stateFile,
                    PLAYWRIGHT_LAST_RUN_OUTPUT_FILE: stateFile,
                },
            });
            expect(run.exitCode).not.toBe(0);
            expect(run.stdout + run.stderr).toMatch(/last-run/);
            // Refused at config eval — before global setup — so the
            // operator file is untouched and no state dir was created.
            expect(existsSync(stateFile)).toBe(true);
            expect(stateDirEntries(runnerTemp)).toEqual([]);
        } finally {
            rmSync(runnerTemp, { recursive: true, force: true });
        }
    }, 120_000);

    test('cookie-file mode refuses an operator file inside the harness output dir', async () => {
        const runnerTemp = freshRunnerTemp();
        try {
            // Playwright clears outputDir before the run — an operator file
            // parked inside it would be deleted before global setup reads
            // it, so the config-eval guard must refuse first.
            const harnessOut = join(runnerTemp, 'results');
            mkdirSync(harnessOut, { recursive: true });
            const stateFile = join(harnessOut, 'operator-state.json');
            writeFileSync(
                stateFile,
                JSON.stringify({
                    cookies: [
                        {
                            name: '_vercel_jwt',
                            value: 'dummy-file-mode-jwt',
                            domain: '127.0.0.1',
                            path: '/',
                            expires: Math.floor(Date.now() / 1000) + 3600,
                            httpOnly: true,
                            secure: true,
                        },
                    ],
                    origins: [],
                }),
                { mode: 0o600 }
            );
            const run = await runPlaywrightGate({
                runnerTemp,
                extraEnv: {
                    VERCEL_AUTOMATION_BYPASS_SECRET: '',
                    [RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV]: stateFile,
                },
            });
            expect(run.exitCode).not.toBe(0);
            expect(run.stdout + run.stderr).toMatch(/inside/);
            // Refused at config eval — before Playwright's output cleanup —
            // so the operator file is untouched and no state dir was made.
            expect(existsSync(stateFile)).toBe(true);
            expect(stateDirEntries(runnerTemp)).toEqual([]);
        } finally {
            rmSync(runnerTemp, { recursive: true, force: true });
        }
    }, 120_000);
});

describe('harness temp allocation', () => {
    test('runner temp root stays absolute under a relative TMPDIR', () => {
        const previous = process.env.TMPDIR;
        // A relative TMPDIR makes os.tmpdir() return a relative path; the
        // helper must still hand back an absolute dir inside the resolved
        // root or runner/worker/cleanup cwd disagreement could escape it.
        process.env.TMPDIR = '.';
        let dir: string | undefined;
        try {
            dir = freshRunnerTemp();
            expect(isAbsolute(dir)).toBe(true);
            expect(dir.startsWith(`${resolve('.')}${sep}`)).toBe(true);
        } finally {
            if (dir !== undefined) {
                rmSync(dir, { recursive: true, force: true });
            }
            if (previous === undefined) {
                delete process.env.TMPDIR;
            } else {
                process.env.TMPDIR = previous;
            }
        }
    });
});
