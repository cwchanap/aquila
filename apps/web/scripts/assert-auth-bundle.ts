/**
 * Build-time guard that the deployed server function can actually load
 * better-auth.
 *
 * better-auth 1.7 needs zod v4, which the workspaces pin at the repo root. If
 * the function ends up with a zod v3 under better-auth instead, auth init
 * throws (`sessionSchema.loose is not a function`), so every /api/auth/* call
 * and every session lookup fails in production while the build still
 * "succeeds". That happened once, when a Vercel incremental install dropped a
 * nested zod v4 that better-auth needed back then.
 *
 * This imports better-auth from next to the function's entry file with Node
 * (the production runtime), so the package is found exactly where the function
 * would find it, whatever layout bun installed (hoisted or isolated). It also
 * requires the package to resolve inside the function: Node would happily
 * fall back to the checkout's node_modules, which the deployed function does
 * not have. A failed build leaves the previous deployment live instead of
 * shipping a site nobody can sign in to.
 */
import { spawnSync } from 'node:child_process';
import {
    existsSync,
    readFileSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const defaultFunctionDir = resolve(
    webRoot,
    '.vercel/output/functions/_render.func'
);

function readHandler(functionDir: string): string | undefined {
    try {
        const config = JSON.parse(
            readFileSync(resolve(functionDir, '.vc-config.json'), 'utf8')
        ) as { handler?: unknown };
        return typeof config.handler === 'string' ? config.handler : undefined;
    } catch {
        return undefined;
    }
}

/**
 * A probe module next to the entry file resolves `better-auth` the way the
 * function does at cold start, and prints where it found it. It is removed
 * again so it never ships.
 */
function runProbe(probe: string, functionDir: string, nodeBin: string) {
    writeFileSync(
        probe,
        [
            "const resolved = import.meta.resolve('better-auth');",
            "await import('better-auth');",
            'console.log(resolved);',
            '',
        ].join('\n')
    );
    try {
        return spawnSync(nodeBin, [probe], {
            cwd: functionDir,
            encoding: 'utf8',
        });
    } finally {
        rmSync(probe, { force: true });
    }
}

/**
 * Returns a human-readable problem, or `undefined` when better-auth loads.
 * `nodeBin` exists so a test can point at a binary that cannot run.
 */
export function findAuthBundleProblem(
    functionDir: string,
    nodeBin = 'node'
): string | undefined {
    const handler = readHandler(functionDir);
    if (!handler) {
        return `${functionDir}/.vc-config.json has no handler, so the auth bundle cannot be checked.`;
    }

    const probe = resolve(
        dirname(resolve(functionDir, handler)),
        '.assert-auth-bundle.mjs'
    );
    const result = runProbe(probe, functionDir, nodeBin);
    if (result.error) {
        return `Could not run node to check the auth bundle: ${result.error.message}`;
    }
    if (result.status === 0) {
        const found = realpathSync(fileURLToPath(result.stdout.trim()));
        return found.startsWith(realpathSync(functionDir) + sep)
            ? undefined
            : `better-auth resolved to ${found}, outside ${functionDir}, so the deployed function would not find it.`;
    }

    if (/Cannot find package 'better-auth' imported from/.test(result.stderr)) {
        return `better-auth is missing from ${functionDir}, so the deployed function cannot start auth.`;
    }
    const detail = result.stderr
        .split('\n')
        .find(line => /\w*Error:/.test(line));
    return (
        `better-auth fails to load from the built function: ${detail?.trim() ?? `node exited with ${result.status}`}\n` +
        'This usually means better-auth resolved zod v3 instead of v4. ' +
        'Check that every workspace pins zod ^4 and reinstall node_modules from scratch.'
    );
}

/**
 * Checks the built function and returns the process exit code. Skips when
 * there is no built function (for example a plain `astro build` elsewhere).
 */
export function runAuthBundleCheck(functionDir = defaultFunctionDir): number {
    if (!existsSync(functionDir)) {
        console.log(`${functionDir} not found; skipping the auth bundle check`);
        return 0;
    }

    const problem = findAuthBundleProblem(functionDir);
    if (problem) {
        console.error(problem);
        return 1;
    }
    console.log('Auth bundle verified: better-auth loads from the function');
    return 0;
}

if (import.meta.main) {
    process.exit(runAuthBundleCheck());
}
