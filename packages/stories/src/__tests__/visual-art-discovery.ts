import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const ART_FILE = /\.(png|jpe?g|webp)$/i;
const REFERENCE = '_reference';

function isMissing(error: unknown): boolean {
    return (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error.code === 'ENOENT' || error.code === 'ENOTDIR')
    );
}

function readEntries(dir: string) {
    try {
        return readdirSync(dir, { withFileTypes: true });
    } catch (error) {
        if (isMissing(error)) return [];
        throw error;
    }
}

function isPointer(name: string): boolean {
    return name.endsWith('.dvc');
}

/** True when the directory contains artwork or a DVC pointer for it. */
function containsArt(dir: string): boolean {
    return readEntries(dir).some(entry => {
        const path = join(dir, entry.name);
        if (entry.isFile()) {
            return isPointer(entry.name) || ART_FILE.test(entry.name);
        }
        return entry.isDirectory() && containsArt(path);
    });
}

function hasKind(storyDir: string, kind: 'backgrounds' | 'characters') {
    if (
        readEntries(storyDir).some(
            entry => entry.isFile() && entry.name === `${kind}.dvc`
        )
    ) {
        return true;
    }
    const dir = join(storyDir, kind);
    return readEntries(dir).some(entry => {
        // Only backgrounds/_reference is authoring-only; character targets are
        // always runtime art (see release-plan.ts), so scope the skip to it.
        if (
            kind === 'backgrounds' &&
            (entry.name === REFERENCE || entry.name === `${REFERENCE}.dvc`)
        ) {
            return false;
        }
        const path = join(dir, entry.name);
        if (entry.isFile()) {
            return isPointer(entry.name) || ART_FILE.test(entry.name);
        }
        return entry.isDirectory() && containsArt(path);
    });
}

/**
 * Stories whose art is Git-visible either hydrated or as a DVC pointer:
 * `backgrounds.dvc`/`characters.dvc`, or split pointers under `backgrounds/`.
 * Reference-only art and empty scratch directories are not published art.
 */
export function discoverStoriesWithVisualArt(mediaDir: string): string[] {
    return readdirSync(mediaDir, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .map(entry => entry.name)
        .filter(story => {
            const storyDir = join(mediaDir, story);
            return (
                hasKind(storyDir, 'backgrounds') ||
                hasKind(storyDir, 'characters')
            );
        })
        .sort();
}
