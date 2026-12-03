import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pruneVercelViteMetadata } from '../prune-vercel-vite-metadata';

describe('pruneVercelViteMetadata', () => {
    it('removes only the target .vite metadata directory and is idempotent', () => {
        const dir = mkdtempSync(join(tmpdir(), 'prune-vite-metadata-'));
        try {
            const metadataDirectory = join(dir, '.vite');
            const siblingDirectory = join(dir, 'assets');
            mkdirSync(metadataDirectory, { recursive: true });
            mkdirSync(siblingDirectory, { recursive: true });
            writeFileSync(join(metadataDirectory, 'manifest.json'), '{}\n');
            writeFileSync(join(siblingDirectory, 'app.js'), 'x');

            pruneVercelViteMetadata(metadataDirectory);

            expect(existsSync(metadataDirectory)).toBe(false);
            expect(existsSync(siblingDirectory)).toBe(true);
            expect(() =>
                pruneVercelViteMetadata(metadataDirectory)
            ).not.toThrow();
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
