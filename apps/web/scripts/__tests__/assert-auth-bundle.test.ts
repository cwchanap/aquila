/**
 * Tests for assert-auth-bundle.ts.
 *
 * Builds tiny fake function directories so the guard is exercised against the
 * states it has to tell apart: better-auth loads (wherever the install layout
 * put it), better-auth is missing, and better-auth throws on import (the
 * production failure, where zod v3 was picked up instead of v4).
 */
import {
    mkdirSync,
    mkdtempSync,
    rmSync,
    writeFileSync,
    existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    findAuthBundleProblem,
    runAuthBundleCheck,
} from '../assert-auth-bundle';

const dirs: string[] = [];

interface FakeOptions {
    /** Source of the better-auth entry; omit for a function without it. */
    betterAuthSource?: string;
    /** Where node_modules sits, relative to the function dir. */
    nodeModulesAt?: string;
    /** Handler path relative to the function dir; null skips .vc-config.json. */
    handler?: string | null;
    /** Build the function in `<parent>/fn` instead of a fresh temp dir. */
    parent?: string;
}

function fakeFunctionDir({
    betterAuthSource,
    nodeModulesAt = 'node_modules',
    handler = 'apps/web/dist/server/entry.mjs',
    parent,
}: FakeOptions = {}): string {
    const dir = parent
        ? join(parent, 'fn')
        : mkdtempSync(join(tmpdir(), 'auth-bundle-'));
    mkdirSync(dir, { recursive: true });
    dirs.push(dir);
    if (handler !== null) {
        const entry = join(dir, handler);
        mkdirSync(join(entry, '..'), { recursive: true });
        writeFileSync(entry, 'export default {};\n');
        writeFileSync(
            join(dir, '.vc-config.json'),
            JSON.stringify({ runtime: 'nodejs22.x', handler })
        );
    }
    if (betterAuthSource !== undefined) {
        const pkg = join(dir, nodeModulesAt, 'better-auth');
        mkdirSync(pkg, { recursive: true });
        writeFileSync(
            join(pkg, 'package.json'),
            JSON.stringify({
                name: 'better-auth',
                type: 'module',
                exports: './index.mjs',
            })
        );
        writeFileSync(join(pkg, 'index.mjs'), betterAuthSource);
    }
    return dir;
}

afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true });
    }
});

const LOADS = 'export const betterAuth = () => {};';

describe('findAuthBundleProblem', () => {
    it('accepts a function whose better-auth loads', () => {
        const dir = fakeFunctionDir({ betterAuthSource: LOADS });
        expect(findAuthBundleProblem(dir)).toBeUndefined();
    });

    it('finds better-auth wherever the install put it, like the function does', () => {
        const dir = fakeFunctionDir({
            betterAuthSource: LOADS,
            nodeModulesAt: 'apps/web/node_modules',
        });
        expect(findAuthBundleProblem(dir)).toBeUndefined();
    });

    it('rejects a better-auth that only resolves from outside the function', () => {
        // The checkout's node_modules is an ancestor of the function dir; the
        // deployed function would not have it.
        const checkout = fakeFunctionDir({ betterAuthSource: LOADS });
        const fn = fakeFunctionDir({ parent: checkout });
        expect(findAuthBundleProblem(fn)).toContain('outside');
    });

    it('leaves no probe file behind', () => {
        const dir = fakeFunctionDir({ betterAuthSource: LOADS });
        findAuthBundleProblem(dir);
        expect(
            existsSync(
                join(dir, 'apps/web/dist/server/.assert-auth-bundle.mjs')
            )
        ).toBe(false);
    });

    it('reports a function with no better-auth', () => {
        const dir = fakeFunctionDir();
        expect(findAuthBundleProblem(dir)).toContain(
            'better-auth is missing from'
        );
    });

    it('reports the import error when better-auth throws on load', () => {
        const dir = fakeFunctionDir({
            betterAuthSource:
                "throw new TypeError('sessionSchema.loose is not a function');",
        });
        const problem = findAuthBundleProblem(dir);
        expect(problem).toContain('sessionSchema.loose is not a function');
        expect(problem).toContain('resolved zod v3 instead of v4');
    });

    it('names the exit code when better-auth fails without an error message', () => {
        const dir = fakeFunctionDir({ betterAuthSource: 'process.exit(3);' });
        expect(findAuthBundleProblem(dir)).toContain('node exited with 3');
    });

    it('reports a function without a handler', () => {
        const dir = fakeFunctionDir({ handler: null });
        expect(findAuthBundleProblem(dir)).toContain('has no handler');
    });

    it('reports a handler that is not a string', () => {
        const dir = fakeFunctionDir({ betterAuthSource: LOADS });
        writeFileSync(
            join(dir, '.vc-config.json'),
            JSON.stringify({ handler: 42 })
        );
        expect(findAuthBundleProblem(dir)).toContain('has no handler');
    });

    it('reports when node itself cannot run', () => {
        const dir = fakeFunctionDir({ betterAuthSource: LOADS });
        expect(findAuthBundleProblem(dir, 'no-such-node-binary')).toContain(
            'Could not run node'
        );
    });
});

describe('runAuthBundleCheck', () => {
    it('skips when there is no built function', () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        expect(runAuthBundleCheck(join(tmpdir(), 'no-such-function-dir'))).toBe(
            0
        );
        expect(log).toHaveBeenCalledWith(
            expect.stringContaining('skipping the auth bundle check')
        );
    });

    it('passes when better-auth loads', () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        const dir = fakeFunctionDir({ betterAuthSource: LOADS });
        expect(runAuthBundleCheck(dir)).toBe(0);
        expect(log).toHaveBeenCalledWith(
            expect.stringContaining('Auth bundle verified')
        );
    });

    it('fails and prints the problem when better-auth is missing', () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        const dir = fakeFunctionDir();
        expect(runAuthBundleCheck(dir)).toBe(1);
        expect(error).toHaveBeenCalledWith(
            expect.stringContaining('better-auth is missing from')
        );
    });
});
