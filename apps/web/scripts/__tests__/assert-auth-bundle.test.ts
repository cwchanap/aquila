/**
 * Tests for assert-auth-bundle.ts.
 *
 * Builds tiny fake function directories so the guard is exercised against the
 * states it has to tell apart: better-auth loads (wherever the install layout
 * put it), better-auth or one of its dependencies is missing (also when the
 * checkout the function sits in could supply it), and better-auth throws on
 * import (the production failure, where zod v3 was picked up instead of v4).
 */
import {
    mkdirSync,
    mkdtempSync,
    readdirSync,
    rmSync,
    symlinkSync,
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
        addPackage(dir, 'better-auth', betterAuthSource, nodeModulesAt);
    }
    return dir;
}

/** Writes an ES module package at `<dir>/<nodeModulesAt>/<name>`. */
function addPackage(
    dir: string,
    name: string,
    source: string,
    nodeModulesAt = 'node_modules'
): void {
    const pkg = join(dir, nodeModulesAt, name);
    mkdirSync(pkg, { recursive: true });
    writeFileSync(
        join(pkg, 'package.json'),
        JSON.stringify({ name, type: 'module', exports: './index.mjs' })
    );
    writeFileSync(join(pkg, 'index.mjs'), source);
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

    it('does not borrow better-auth from the checkout the function sits in', () => {
        // The checkout's node_modules is an ancestor of the function dir; the
        // deployed function would not have it.
        const checkout = fakeFunctionDir({ betterAuthSource: LOADS });
        const fn = fakeFunctionDir({ parent: checkout });
        expect(findAuthBundleProblem(fn)).toContain(
            'better-auth is missing from'
        );
    });

    describe('dependencies of better-auth', () => {
        const AUTH_NEEDS_CORE = "import '@better-auth/core';";
        const CORE_NEEDS_ZOD = "import 'zod';";
        const ZOD = 'export const z = {};';

        it('accepts a function that carries them all', () => {
            const dir = fakeFunctionDir({ betterAuthSource: AUTH_NEEDS_CORE });
            addPackage(dir, '@better-auth/core', CORE_NEEDS_ZOD);
            addPackage(dir, 'zod', ZOD);
            expect(findAuthBundleProblem(dir)).toBeUndefined();
        });

        it('does not borrow zod from the checkout the function sits in', () => {
            // better-auth and @better-auth/core ship inside the function; zod
            // only exists in the checkout, which the deployed function lacks.
            const checkout = fakeFunctionDir();
            addPackage(checkout, 'zod', ZOD);
            const fn = fakeFunctionDir({
                parent: checkout,
                betterAuthSource: AUTH_NEEDS_CORE,
            });
            addPackage(fn, '@better-auth/core', CORE_NEEDS_ZOD);
            expect(findAuthBundleProblem(fn)).toContain(
                "Cannot find package 'zod'"
            );
        });

        it('follows relative symlinks inside the function, like the isolated layout', () => {
            const fn = fakeFunctionDir();
            // node_modules/better-auth -> .store/better-auth, with its own
            // dependencies next to it in .store/node_modules.
            addPackage(fn, 'better-auth', "import 'zod';", '.store');
            addPackage(fn, 'zod', ZOD, '.store/node_modules');
            mkdirSync(join(fn, 'node_modules'), { recursive: true });
            symlinkSync(
                '../.store/better-auth',
                join(fn, 'node_modules/better-auth')
            );
            expect(findAuthBundleProblem(fn)).toBeUndefined();
        });

        it('keeps symlinks relative, so a link cannot lead back into the checkout', () => {
            const checkout = fakeFunctionDir();
            addPackage(checkout, 'zod', ZOD);
            const fn = fakeFunctionDir({ parent: checkout });
            addPackage(fn, 'better-auth', "import 'zod';", '.store');
            mkdirSync(join(fn, 'node_modules'), { recursive: true });
            symlinkSync(
                '../.store/better-auth',
                join(fn, 'node_modules/better-auth')
            );
            expect(findAuthBundleProblem(fn)).toContain(
                "Cannot find package 'zod'"
            );
        });
    });

    it('leaves the function untouched and no probe copy behind', () => {
        const probeCopies = () =>
            readdirSync(tmpdir()).filter(name =>
                name.startsWith('auth-probe-')
            );
        const before = probeCopies();
        const dir = fakeFunctionDir({ betterAuthSource: LOADS });
        findAuthBundleProblem(dir);
        expect(probeCopies()).toEqual(before);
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
