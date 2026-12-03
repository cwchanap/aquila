import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Content-addressed objects and release manifests never change under a given
// path — the bytes are named by their hashes. The Vercel adapter only marks
// `/_astro/*` immutable, so this patches the generated routes to give the
// bundled VN store the same treatment. `continue: true` mirrors the
// adapter's own pattern: headers attach, then filesystem serving proceeds.
const IMMUTABLE_ROUTES = [
    '^/assets/vn/objects/.*$',
    '^/assets/vn/(?:stories|previews)/.*/releases/.*$',
].map(src => ({
    src,
    headers: { 'cache-control': 'public, max-age=31536000, immutable' },
    continue: true,
}));

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const configPath = resolve(webRoot, '.vercel/output/config.json');

function isEnoent(error: unknown): boolean {
    return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

/**
 * Prepend the immutable VN asset routes to a Vercel output config at an
 * explicit path. Returns 'patched' when the routes were written and 'skipped'
 * when the config is absent outside a deployment build.
 *
 * A missing config is only tolerable locally: on Vercel (`VERCEL_ENV` is
 * 'preview' or 'production', already declared in turbo.json's build env so it
 * survives strict env mode) the adapter must have emitted
 * `.vercel/output/config.json`, so ENOENT fails the build instead of
 * silently shipping mutable cache headers for content-addressed assets.
 * Read/parse errors other than ENOENT always propagate.
 */
export async function patchAssetCacheHeaders(
    path: string,
    env: Record<string, string | undefined>
): Promise<'patched' | 'skipped'> {
    let raw: string;
    try {
        raw = await readFile(path, 'utf8');
    } catch (error) {
        if (isEnoent(error)) {
            if (
                env.VERCEL_ENV === 'preview' ||
                env.VERCEL_ENV === 'production'
            ) {
                throw new Error(
                    `vercel-asset-cache-headers: ${path} does not exist but ` +
                        `VERCEL_ENV=${env.VERCEL_ENV} — the Vercel adapter ` +
                        'must emit the output config before this script runs.'
                );
            }
            return 'skipped';
        }
        throw error;
    }

    const config = JSON.parse(raw) as { routes?: unknown[] };
    config.routes = [...IMMUTABLE_ROUTES, ...(config.routes ?? [])];
    await writeFile(path, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
    return 'patched';
}

/**
 * The CLI body: patch the web app's `.vercel/output/config.json`, reporting
 * the outcome on the provided streams. Separated from the `import.meta.main`
 * guard so the composition is testable in-process. Returns the process exit
 * code.
 */
export async function main(
    env: Record<string, string | undefined>,
    stdout: { write(chunk: string): void },
    stderr: { write(chunk: string): void },
    targetConfigPath = configPath
): Promise<number> {
    try {
        const result = await patchAssetCacheHeaders(targetConfigPath, env);
        if (result === 'skipped') {
            stdout.write(
                '.vercel/output/config.json not found; skipping asset cache headers\n'
            );
        } else {
            stdout.write(
                'Patched .vercel/output/config.json with immutable VN asset routes\n'
            );
        }
        return 0;
    } catch (error) {
        stderr.write(
            `vercel-asset-cache-headers: ${error instanceof Error ? error.message : String(error)}\n`
        );
        return 1;
    }
}

// Entry-point guard, intentionally false whenever this module is imported
// (including by tests); the true branch is exercised by the build itself.
/* v8 ignore next */
if (import.meta.main)
    process.exit(await main(process.env, process.stdout, process.stderr));
