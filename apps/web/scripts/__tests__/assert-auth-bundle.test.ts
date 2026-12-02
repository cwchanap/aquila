/**
 * Tests for assert-auth-bundle.ts.
 *
 * Builds tiny fake function directories so the guard is exercised against the
 * three states it has to tell apart: better-auth loads, better-auth is missing,
 * and better-auth throws on import (the production failure, where the nested
 * zod v4 was absent and zod v3 was picked up).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findAuthBundleProblem } from '../assert-auth-bundle';

const dirs: string[] = [];

function fakeFunctionDir(betterAuthSource?: string): string {
    const dir = mkdtempSync(join(tmpdir(), 'auth-bundle-'));
    dirs.push(dir);
    if (betterAuthSource !== undefined) {
        const pkg = join(dir, 'node_modules/better-auth');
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
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true });
    }
});

describe('findAuthBundleProblem', () => {
    it('accepts a function whose better-auth loads', () => {
        const dir = fakeFunctionDir('export const betterAuth = () => {};');
        expect(findAuthBundleProblem(dir)).toBeUndefined();
    });

    it('reports a function with no better-auth in node_modules', () => {
        const dir = fakeFunctionDir();
        expect(findAuthBundleProblem(dir)).toContain(
            'better-auth is missing from'
        );
    });

    it('reports the import error when better-auth throws on load', () => {
        const dir = fakeFunctionDir(
            "throw new TypeError('sessionSchema.loose is not a function');"
        );
        const problem = findAuthBundleProblem(dir);
        expect(problem).toContain('sessionSchema.loose is not a function');
        expect(problem).toContain('resolved zod v3 instead of v4');
    });
});
