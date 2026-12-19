import { spawnSync } from 'node:child_process';
import {
    existsSync,
    mkdirSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const distViteDirectory = join(webRoot, 'dist/client/.vite');
const vercelViteDirectory = join(webRoot, '.vercel/output/static/.vite');

const storyDirectories = {
    train_adventure: 'trainAdventure',
    dont_save_me_before_midnight: 'dontSaveMeBeforeMidnight',
    the_seventh_mirror: 'theSeventhMirror',
    elevator_game: 'elevatorGame',
    demon_lord_is_hiring: 'demonLordIsHiring',
    three_am_laundromat: 'threeAmLaundromat',
    day_4012: 'day4012',
    one_pot_before_dawn: 'onePotBeforeDawn',
} as const;

type ManifestEntry = {
    file: string;
    isEntry?: boolean;
    isDynamicEntry?: boolean;
    dynamicImports?: string[];
};

function writeMetadataFixtures(): void {
    const storyKeys = Object.values(storyDirectories).map(
        directory => `packages/stories/src/stories/${directory}/index.ts`
    );
    const manifest: Record<string, ManifestEntry> = {
        'src/pages/[locale]/reader.astro': {
            file: 'assets/reader.js',
            isEntry: true,
            dynamicImports: storyKeys,
        },
        'src/components/NotesPage.svelte': {
            file: 'assets/notes-page.js',
            isEntry: true,
        },
        'src/components/MyProgress.svelte': {
            file: 'assets/my-progress.js',
            isEntry: true,
        },
        'src/components/EndingGallery.svelte': {
            file: 'assets/ending-gallery.js',
            isEntry: true,
        },
    };
    for (const [index, key] of storyKeys.entries()) {
        manifest[key] = {
            file: `assets/story-${index}.js`,
            isDynamicEntry: true,
        };
    }

    mkdirSync(distViteDirectory, { recursive: true });
    writeFileSync(
        join(distViteDirectory, 'manifest.json'),
        `${JSON.stringify(manifest, null, 2)}\n`,
        'utf8'
    );
    writeFileSync(
        join(distViteDirectory, 'story-chunk-modules.json'),
        `${JSON.stringify(
            {
                schemaVersion: 1,
                chunks: Object.fromEntries(
                    Object.values(manifest).map(entry => [entry.file, []])
                ),
            },
            null,
            2
        )}\n`,
        'utf8'
    );

    mkdirSync(vercelViteDirectory, { recursive: true });
    writeFileSync(join(vercelViteDirectory, 'sentinel.json'), '{}\n', 'utf8');
}

function moveAside(path: string): string | undefined {
    if (!existsSync(path)) {
        return undefined;
    }
    const backup = `${path}.test-backup-${process.pid}-${Math.random()
        .toString(36)
        .slice(2)}`;
    renameSync(path, backup);
    return backup;
}

function restore(path: string, backup: string | undefined): void {
    rmSync(path, { recursive: true, force: true });
    if (backup) {
        renameSync(backup, path);
    }
}

function runScript(scriptName: string): void {
    const result = spawnSync('bun', [join(webRoot, 'scripts', scriptName)], {
        cwd: webRoot,
        encoding: 'utf8',
    });
    if (result.error) {
        throw result.error;
    }
    if (result.status !== 0) {
        throw new Error(
            `${scriptName} exited ${String(result.status)}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`
        );
    }
}

function withMetadataFixtures(run: () => void): void {
    const distBackup = moveAside(distViteDirectory);
    const vercelBackup = moveAside(vercelViteDirectory);
    try {
        writeMetadataFixtures();
        run();
    } finally {
        restore(distViteDirectory, distBackup);
        restore(vercelViteDirectory, vercelBackup);
    }
}

describe('assert-story-chunks metadata handling', () => {
    it('is read-only and can be rerun against the same build metadata', () => {
        withMetadataFixtures(() => {
            runScript('assert-story-chunks.ts');

            expect(existsSync(distViteDirectory)).toBe(true);
            expect(existsSync(vercelViteDirectory)).toBe(true);
            runScript('assert-story-chunks.ts');
        });
    });

    it('prunes only the deployment metadata after the assertion', () => {
        withMetadataFixtures(() => {
            runScript('assert-story-chunks.ts');
            runScript('prune-vercel-vite-metadata.ts');

            expect(existsSync(distViteDirectory)).toBe(true);
            expect(existsSync(vercelViteDirectory)).toBe(false);
            runScript('assert-story-chunks.ts');
        });
    });
});
