/**
 * Build-time guard that the deployed server function can actually load
 * better-auth.
 *
 * better-auth 1.7 needs zod v4 while the app (and Astro) pin zod v3. The
 * function only works when better-auth and @better-auth/core each find their
 * own nested `node_modules/zod` (v4). If that nested copy is missing from the
 * function, `import 'zod'` falls back to the hoisted v3 and auth init throws
 * (`sessionSchema.loose is not a function`), so every /api/auth/* call and
 * every session lookup fails in production while the build still "succeeds".
 *
 * This imports better-auth from inside the emitted function with Node (the
 * production runtime), exactly like the function does at cold start, and fails
 * the build if that throws. A failed build leaves the previous deployment
 * live instead of shipping a site nobody can sign in to.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const defaultFunctionDir = resolve(
    webRoot,
    '.vercel/output/functions/_render.func'
);

/**
 * Returns a human-readable problem, or `undefined` when better-auth loads.
 */
export function findAuthBundleProblem(functionDir: string): string | undefined {
    if (!existsSync(resolve(functionDir, 'node_modules/better-auth'))) {
        return `better-auth is missing from ${functionDir}/node_modules, so the deployed function cannot start auth.`;
    }

    const result = spawnSync(
        'node',
        ['--input-type=module', '-e', "await import('better-auth')"],
        { cwd: functionDir, encoding: 'utf8' }
    );
    if (result.error) {
        return `Could not run node to check the auth bundle: ${result.error.message}`;
    }
    if (result.status === 0) {
        return undefined;
    }

    const detail = (result.stderr || '')
        .split('\n')
        .find(line => /\w*Error:/.test(line));
    return (
        `better-auth fails to load from the built function: ${detail?.trim() ?? `node exited with ${result.status}`}\n` +
        'This usually means the nested zod v4 under better-auth or @better-auth/core is missing, ' +
        'so zod v3 was picked up. Reinstall node_modules from scratch and rebuild.'
    );
}

if (import.meta.main) {
    if (!existsSync(defaultFunctionDir)) {
        console.log(
            `${defaultFunctionDir} not found; skipping the auth bundle check`
        );
        process.exit(0);
    }

    const problem = findAuthBundleProblem(defaultFunctionDir);
    if (problem) {
        console.error(problem);
        process.exit(1);
    }
    console.log('Auth bundle verified: better-auth loads from the function');
}
