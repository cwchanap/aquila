/**
 * Tests for vercel-asset-cache-headers.ts.
 *
 * Covers the patch contract:
 *  - an existing `.vercel/output/config.json` gets the two immutable VN asset
 *    routes prepended ahead of the adapter's own routes;
 *  - a missing config is skipped outside deployments (local builds have no
 *    `.vercel/output` at all) but fails the build when `VERCEL_ENV` is
 *    'preview' or 'production', where the adapter must have emitted it;
 *  - read/parse errors other than ENOENT propagate unchanged.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { main, patchAssetCacheHeaders } from '../vercel-asset-cache-headers';

const tempDirs: string[] = [];

function tempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'vercel-cache-headers-'));
    tempDirs.push(dir);
    return dir;
}

function configPathIn(dir: string): string {
    return join(dir, 'config.json');
}

function writeConfig(dir: string, routes: unknown[] = []): string {
    const path = configPathIn(dir);
    writeFileSync(path, `${JSON.stringify({ version: 3, routes })}\n`, 'utf8');
    return path;
}

function readConfig(path: string): { routes: Array<Record<string, unknown>> } {
    return JSON.parse(readFileSync(path, 'utf8')) as {
        routes: Array<Record<string, unknown>>;
    };
}

afterEach(() => {
    while (tempDirs.length > 0) {
        rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
});

describe('patchAssetCacheHeaders', () => {
    it('prepends the two immutable routes ahead of existing routes', async () => {
        const dir = tempDir();
        const existing = {
            src: '^/_astro/.*$',
            headers: { 'cache-control': 'public, max-age=31536000, immutable' },
            continue: true,
        };
        const path = writeConfig(dir, [existing]);

        await expect(patchAssetCacheHeaders(path, {})).resolves.toBe('patched');

        const { routes } = readConfig(path);
        expect(routes).toHaveLength(3);
        expect(routes[0]).toEqual({
            src: '^/assets/vn/objects/.*$',
            headers: {
                'cache-control': 'public, max-age=31536000, immutable',
            },
            continue: true,
        });
        expect(routes[1]).toEqual({
            src: '^/assets/vn/(?:stories|previews)/.*/releases/.*$',
            headers: {
                'cache-control': 'public, max-age=31536000, immutable',
            },
            continue: true,
        });
        expect(routes[2]).toEqual(existing);
    });

    it('creates a routes array when the config has none', async () => {
        const dir = tempDir();
        const path = configPathIn(dir);
        writeFileSync(path, '{"version":3}\n', 'utf8');

        await expect(patchAssetCacheHeaders(path, {})).resolves.toBe('patched');
        expect(readConfig(path).routes).toHaveLength(2);
    });

    it.each([undefined, '', 'development', 'production '])(
        'skips a missing config when VERCEL_ENV is %j',
        async vercelEnv => {
            const dir = tempDir();
            const path = configPathIn(dir);

            await expect(
                patchAssetCacheHeaders(path, { VERCEL_ENV: vercelEnv })
            ).resolves.toBe('skipped');
            expect(() => readFileSync(path, 'utf8')).toThrow();
        }
    );

    it.each(['preview', 'production'])(
        'throws on a missing config when VERCEL_ENV is %s',
        async vercelEnv => {
            const dir = tempDir();
            const path = configPathIn(dir);

            await expect(
                patchAssetCacheHeaders(path, { VERCEL_ENV: vercelEnv })
            ).rejects.toThrow(/does not exist.*VERCEL_ENV/);
        }
    );

    it('propagates a malformed config instead of skipping', async () => {
        const dir = tempDir();
        const path = configPathIn(dir);
        writeFileSync(path, 'not json{', 'utf8');

        await expect(
            patchAssetCacheHeaders(path, { VERCEL_ENV: 'production' })
        ).rejects.toThrow();
    });

    it('propagates a non-ENOENT read failure unchanged', async () => {
        const dir = tempDir();
        const blocker = join(dir, 'blocker');
        writeFileSync(blocker, 'not a directory', 'utf8');
        const path = join(blocker, 'config.json');

        await expect(
            patchAssetCacheHeaders(path, { VERCEL_ENV: 'production' })
        ).rejects.toMatchObject({ code: 'ENOTDIR' });
    });
});

function captureStream(): {
    chunks: string[];
    stream: { write(chunk: string): void };
} {
    const chunks: string[] = [];
    return {
        chunks,
        stream: {
            write(chunk: string) {
                chunks.push(chunk);
            },
        },
    };
}

describe('main', () => {
    it('patches the supplied config path and reports success', async () => {
        const dir = tempDir();
        const path = writeConfig(dir);
        const stdout = captureStream();
        const stderr = captureStream();

        await expect(
            main({}, stdout.stream, stderr.stream, path)
        ).resolves.toBe(0);

        expect(readConfig(path).routes).toHaveLength(2);
        expect(stdout.chunks.join('')).toContain('Patched');
        expect(stderr.chunks).toEqual([]);
    });

    it('reports a missing supplied config as skipped outside deployments', async () => {
        const dir = tempDir();
        const stdout = captureStream();
        const stderr = captureStream();

        await expect(
            main({}, stdout.stream, stderr.stream, configPathIn(dir))
        ).resolves.toBe(0);

        expect(stdout.chunks.join('')).toContain('skipping');
        expect(stderr.chunks).toEqual([]);
    });

    it('reports patch failures on stderr and returns 1', async () => {
        const dir = tempDir();
        const path = configPathIn(dir);
        writeFileSync(path, 'not json{', 'utf8');
        const stdout = captureStream();
        const stderr = captureStream();

        await expect(
            main({}, stdout.stream, stderr.stream, path)
        ).resolves.toBe(1);

        expect(stdout.chunks).toEqual([]);
        expect(stderr.chunks.join('')).toContain('vercel-asset-cache-headers:');
    });
});
