import { rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultMetadataDirectory = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../.vercel/output/static/.vite'
);

// The client .vite metadata is needed by assert-story-chunks.ts, but the copy
// in the Vercel static output is deployment weight and exposes source-module
// details. Prune only the deployment copy after the assertion has run.
export function pruneVercelViteMetadata(
    metadataDirectory = defaultMetadataDirectory
): void {
    rmSync(metadataDirectory, { recursive: true, force: true });
}

/* v8 ignore next */
if (import.meta.main) {
    pruneVercelViteMetadata();
}
