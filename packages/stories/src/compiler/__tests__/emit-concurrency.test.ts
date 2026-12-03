import { describe, expect, it, vi } from 'vitest';
import type { Dirent, PathLike } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StoryIR } from '../ir';
import type { ParsedCharacterDirectory } from '../parse-characters';

const fs = await vi.importActual<typeof import('node:fs')>('node:fs');
const writeFileSyncImplementation = (file: string, data: string): void => {
    fs.writeFileSync(file, data);
};
type ReaddirOptions = { withFileTypes: true };
const readdirSyncImplementation = (
    path: PathLike,
    options: ReaddirOptions
): Dirent[] => fs.readdirSync(path, options);
const rmdirSyncImplementation = (path: PathLike): void => {
    fs.rmdirSync(path);
};
const mockWriteFileSync = vi.fn(writeFileSyncImplementation);
const mockReaddirSync = vi.fn(readdirSyncImplementation);
const mockRmdirSync = vi.fn(rmdirSyncImplementation);

vi.mock('node:fs', async importOriginal => {
    const actual = await importOriginal<typeof import('node:fs')>();
    const mocked = {
        ...actual,
        writeFileSync: mockWriteFileSync,
        readdirSync: mockReaddirSync,
        rmdirSync: mockRmdirSync,
    };
    return {
        ...mocked,
        default: mocked,
    };
});

const { emitStory } = await import('../emit');

const characterDirectory: ParsedCharacterDirectory = {
    characters: [{ id: 'narrator', name: '旁白', aliases: [], portraits: {} }],
    getById: (id: string) =>
        characterDirectory.characters.find(character => character.id === id),
    getIdByName: (name: string) =>
        characterDirectory.characters.find(character => character.name === name)
            ?.id,
};

const story: StoryIR = {
    storyId: 'demo_story',
    name: 'demoStory',
    start: 'act1',
    scenes: [
        {
            id: 'act1',
            entries: [
                {
                    characterId: 'narrator',
                    displayName: '旁白',
                    dialogue: 'hello',
                },
            ],
            next: null,
            sourcePath: 'act1.md',
        },
    ],
    choices: [],
};

function tempOutputDirectory(prefix: string): string {
    return fs.mkdtempSync(join(tmpdir(), prefix));
}

describe('emitStory concurrent cleanup and writes', () => {
    it('uses a unique nonce in every temporary output filename', () => {
        const isolated = tempOutputDirectory('emit-temp-names-');
        try {
            const temporaryPaths: string[] = [];
            mockWriteFileSync.mockImplementation((file, data) => {
                temporaryPaths.push(String(file));
                return fs.writeFileSync(file, data);
            });

            emitStory(story, isolated, characterDirectory);

            expect(temporaryPaths.length).toBeGreaterThan(0);
            for (const temporaryPath of temporaryPaths) {
                expect(temporaryPath).toMatch(/\.\d+\.[0-9a-f]{12}\.tmp$/);
            }
            expect(new Set(temporaryPaths).size).toBe(temporaryPaths.length);
        } finally {
            mockWriteFileSync.mockImplementation(writeFileSyncImplementation);
            fs.rmSync(isolated, { recursive: true, force: true });
        }
    });

    it('tolerates a stale directory disappearing during cleanup', () => {
        const isolated = tempOutputDirectory('emit-cleanup-race-');
        try {
            emitStory(story, isolated, characterDirectory);
            const staleDirectory = join(isolated, 'scenes', 'ja');
            fs.mkdirSync(staleDirectory, { recursive: true });

            mockReaddirSync.mockImplementation(
                (path: PathLike, options): Dirent[] => {
                    if (String(path) === staleDirectory) {
                        const error = new Error(
                            'directory vanished'
                        ) as NodeJS.ErrnoException;
                        error.code = 'ENOENT';
                        throw error;
                    }
                    return fs.readdirSync(path, options);
                }
            );

            expect(() =>
                emitStory(story, isolated, characterDirectory)
            ).not.toThrow();
        } finally {
            mockReaddirSync.mockImplementation(readdirSyncImplementation);
            fs.rmSync(isolated, { recursive: true, force: true });
        }
    });

    it('tolerates a stale directory disappearing before removal', () => {
        const isolated = tempOutputDirectory('emit-removal-race-');
        try {
            emitStory(story, isolated, characterDirectory);
            const staleDirectory = join(isolated, 'scenes', 'ja');
            fs.mkdirSync(staleDirectory, { recursive: true });

            mockRmdirSync.mockImplementation((path: PathLike): void => {
                if (String(path) === staleDirectory) {
                    const error = new Error(
                        'directory vanished'
                    ) as NodeJS.ErrnoException;
                    error.code = 'ENOENT';
                    throw error;
                }
                return fs.rmdirSync(path);
            });

            expect(() =>
                emitStory(story, isolated, characterDirectory)
            ).not.toThrow();
        } finally {
            mockRmdirSync.mockImplementation(rmdirSyncImplementation);
            fs.rmSync(isolated, { recursive: true, force: true });
        }
    });

    it('propagates unexpected stale directory removal failures', () => {
        const isolated = tempOutputDirectory('emit-removal-error-');
        try {
            emitStory(story, isolated, characterDirectory);
            const staleDirectory = join(isolated, 'scenes', 'ja');
            fs.mkdirSync(staleDirectory, { recursive: true });

            mockRmdirSync.mockImplementation((path: PathLike): void => {
                if (String(path) === staleDirectory) {
                    const error = new Error(
                        'permission denied'
                    ) as NodeJS.ErrnoException;
                    error.code = 'EPERM';
                    throw error;
                }
                return fs.rmdirSync(path);
            });

            expect(() =>
                emitStory(story, isolated, characterDirectory)
            ).toThrow(/permission denied/);
        } finally {
            mockRmdirSync.mockImplementation(rmdirSyncImplementation);
            fs.rmSync(isolated, { recursive: true, force: true });
        }
    });
});
