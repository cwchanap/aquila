import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const packageRoot = join(
    dirname(fileURLToPath(import.meta.url)),
    '..',
    '..',
    '..'
);

// Vitest workers run under Node, but the compiler CLI imports TypeScript
// modules without extensions, so it must be launched with Bun (the repo's
// package manager, e.g. `bun src/compiler/cli.ts --report`).
const cliRuntime = process.env.npm_execpath ?? 'bun';

function runReport(args: string[]): string {
    return execFileSync(
        cliRuntime,
        ['src/compiler/cli.ts', '--report', ...args],
        // Pipe explicitly: Bun's execFileSync otherwise tees the child's
        // stderr into the suite output; failure tests assert err.stderr.
        {
            cwd: packageRoot,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
        }
    );
}

/** Runs the CLI expecting failure; returns the child's captured stderr. */
function runReportFailure(args: string[]): string {
    try {
        runReport(args);
    } catch (err) {
        return (err as { stderr: string }).stderr;
    }
    throw new Error(`expected --report ${args.join(' ')} to fail`);
}

describe('cli --report', () => {
    it('prints deterministic cue coverage for theSeventhMirror', () => {
        const report = JSON.parse(runReport(['theSeventhMirror']));

        expect(report.story).toBe('theSeventhMirror');

        const qualifiedIds = report.assets.map(
            (asset: { type: string; key: string }) =>
                `${asset.type}:${asset.key}`
        );
        const sorted = [...qualifiedIds].sort();
        expect(qualifiedIds).toEqual(sorted);

        const doorOpen = report.assets.find(
            (asset: { type: string; key: string }) =>
                asset.type === 'sfx' && asset.key === 'door-open'
        );
        expect(doorOpen?.usageCount).toBeGreaterThan(0);

        expect(report.unused).toEqual([]);
    });

    it('accepts --quiet and keeps stdout to the JSON report', () => {
        const stdout = execFileSync(
            cliRuntime,
            ['src/compiler/cli.ts', '--quiet', '--report', 'theSeventhMirror'],
            { cwd: packageRoot, encoding: 'utf8' }
        );

        expect(JSON.parse(stdout).story).toBe('theSeventhMirror');
    });

    it('fails with a usage error when no story name is given', () => {
        expect(runReportFailure([])).toContain('usage: --report <storyName>');
    });

    it('fails for an unknown story name', () => {
        expect(runReportFailure(['no-such-story'])).toContain(
            '[story-compiler] unknown story "no-such-story"'
        );
    });
});
