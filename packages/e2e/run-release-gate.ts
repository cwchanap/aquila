import { spawnSync } from 'node:child_process';
import { constants, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    assertReleaseGateCredentialPlatformSupported,
    releaseGateCredentialMode,
    releaseGatePwNamespaceDebugEnabled,
} from './release-gate-automation';

/**
 * Supported release-gate entrypoint (`bun run test:release-gate -- <args>`).
 *
 * Playwright's UI mode and test server start their listener BEFORE config
 * evaluation and global setup run, and their allowed file roots include
 * cwd, the config dir, the test dir and the output dirs — so a refusal
 * inside global setup is too late to protect an operator credential file
 * that lives under one of those roots. This wrapper therefore performs
 * the credentialed preflight BEFORE spawning the real CLI:
 *
 * - refuses `--ui`, `--ui-*` and `test-server` arguments (UI/test-server
 *   can enable tracing after global setup returns);
 * - refuses pw-capable positive DEBUG selectors (pw channels quote
 *   credential-bearing headers, cookies and storage state);
 * - refuses Windows for credentialed runs (POSIX owner-only bits are the
 *   privacy mechanism) and cookie-file mode where O_NOFOLLOW is missing;
 * - always pins `playwright.release-gate.config.ts` — every config
 *   override form (`--config`, `--config=`, `-c`, `-c=`, attached
 *   `-cfoo`, clustered short tokens containing `c`) is rejected rather
 *   than allowed to substitute a different suite.
 *
 * Public (uncredentialed) runs skip the credential checks but keep the
 * config pinning. All remaining args forward verbatim to
 * `playwright test`; the child's exit status is preserved.
 */
export function releaseGateWrapperPreflight(options: {
    args: readonly string[];
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
    noFollowSupported?: boolean;
}): string | null {
    const args = options.args;
    const env = options.env ?? process.env;

    // The wrapper exists to pin the release-gate config; a substituted
    // config would bypass its testMatch, global setup and storage-state
    // wiring entirely. Commander accepts --config/--config= plus EVERY
    // short -c form: -c, -c=, attached -cfoo and clustered tokens like
    // -ucfoo where c still consumes a value. Exact cluster semantics
    // depend on the arity of preceding options, so ANY single-dash
    // token containing 'c' fails closed rather than risk a bypass.
    for (const arg of args) {
        if (
            arg === '--config' ||
            arg.startsWith('--config=') ||
            (arg.startsWith('-') && !arg.startsWith('--') && arg.includes('c'))
        ) {
            return (
                'the release-gate wrapper always uses ' +
                'playwright.release-gate.config.ts — drop every ' +
                '--config/-c override form'
            );
        }
    }

    const mode = releaseGateCredentialMode(env);
    if (mode === 'public') {
        return null;
    }

    try {
        assertReleaseGateCredentialPlatformSupported(
            mode,
            options.platform ?? process.platform
        );
    } catch (error) {
        return (error as Error).message.replace(
            /^release-gate-automation: /,
            ''
        );
    }

    if (releaseGatePwNamespaceDebugEnabled(env)) {
        return (
            'DEBUG selectors that can enable Playwright pw debug ' +
            'logging are refused for credentialed runs — unset DEBUG ' +
            'or narrow it before running the gate'
        );
    }

    for (const arg of args) {
        if (
            arg === '--ui' ||
            arg.startsWith('--ui-') ||
            arg === 'test-server'
        ) {
            return (
                'UI/test-server modes are refused for credentialed ' +
                'runs — they can enable tracing after global setup ' +
                'and record the credential into report artifacts'
            );
        }
    }

    if (mode === 'cookie-file') {
        const platformNoFollow: unknown = (
            constants as unknown as Record<string, unknown>
        ).O_NOFOLLOW;
        const noFollowSupported =
            options.noFollowSupported ??
            (typeof platformNoFollow === 'number' && platformNoFollow !== 0);
        if (!noFollowSupported) {
            return (
                'cookie-file mode requires O_NOFOLLOW support to ' +
                'reject symlinks — this platform cannot provide it'
            );
        }
    }

    return null;
}

function main(): void {
    const here = dirname(fileURLToPath(import.meta.url));
    const args = process.argv.slice(2);
    const problem = releaseGateWrapperPreflight({ args });
    if (problem !== null) {
        console.error(`release-gate: ${problem}`);
        process.exit(1);
    }

    // Resolve the installed @playwright/test CLI the same way the worker
    // entry check does: through the declared dependency's package.json,
    // realpath'd so symlinked installs still land on the real cli.js.
    const require = createRequire(import.meta.url);
    const testPkgDir = dirname(
        realpathSync(require.resolve('@playwright/test/package.json'))
    );
    const cliPath = join(testPkgDir, 'cli.js');
    const configPath = join(here, 'playwright.release-gate.config.ts');

    const result = spawnSync(
        'node',
        [cliPath, 'test', '--config', configPath, ...args],
        { stdio: 'inherit' }
    );
    if (result.error !== undefined) {
        console.error(
            `release-gate: could not spawn the Playwright CLI ` +
                `(${result.error.message})`
        );
        process.exit(1);
    }
    process.exit(result.status ?? 1);
}

// Only run when invoked as a script — importing the module (tests) must
// not spawn anything. Both sides are realpath'd so a relative argv[1] or
// a symlinked checkout still compares equal. The catch covers ONLY the
// comparison: a throw from main() must fail the run, never exit silent.
let invokedAsScript = false;
try {
    invokedAsScript =
        process.argv[1] !== undefined &&
        realpathSync(resolve(process.argv[1])) ===
            realpathSync(fileURLToPath(import.meta.url));
} catch {
    // argv[1] unresolvable — not our invocation, stay inert.
}
if (invokedAsScript) {
    main();
}
