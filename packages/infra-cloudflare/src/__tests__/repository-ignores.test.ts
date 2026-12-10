// These rules protect payload paths in a disposable repository: no payload
// extension is stageable, before or after `dvc add`, while pointers and DVC's
// own .gitignore files stay trackable. The cutover also checked the real
// repository with `git add --dry-run .` over representative probe files; this
// suite itself stages only its disposable repository.
import { execFileSync } from 'node:child_process';
import {
    copyFileSync,
    mkdirSync,
    mkdtempSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const repositoryRoot = fileURLToPath(new URL('../../../..', import.meta.url));
const dirs: string[] = [];

afterEach(() => {
    for (const dir of dirs.splice(0))
        rmSync(dir, { recursive: true, force: true });
});

const FIXTURES = [
    'packages/assets/media/the_seventh_mirror/backgrounds/chapter_1/ch1_act2_s0.png',
    'packages/assets/media/the_seventh_mirror/backgrounds/chapter_1/ch1_act2_s1.png',
    'packages/assets/media/the_seventh_mirror/characters/asakura_mio/base.png',
    'packages/assets/media/the_seventh_mirror/characters/asakura_yuma/base.png',
];

const PAYLOADS = [
    'packages/assets/media/new_story/backgrounds/_root/ch1_s0.png',
    'packages/assets/media/new_story/backgrounds/_root/ch1_s0.PNG',
    'packages/assets/media/new_story/backgrounds/branch_1a/ch1_s1.jpg',
    'packages/assets/media/new_story/backgrounds/branch_1a/ch1_s1.Jpg',
    'packages/assets/media/new_story/characters/mio/base.jpeg',
    'packages/assets/media/new_story/characters/mio/base.JPEG',
    'packages/assets/media/new_story/covers/cover.png',
    'packages/assets/media/new_story/covers/cover.PNG',
    'packages/assets/media/new_story/covers/cover.gif',
    'packages/assets/media/new_story/covers/cover.GIF',
    'packages/assets/media/new_story/covers/cover.webp',
    'packages/assets/media/new_story/covers/cover.WebP',
    'packages/assets/media/new_story/sfx/boom.mp3',
    'packages/assets/media/new_story/sfx/boom.MP3',
    'packages/assets/media/new_story/sfx/boom.ogg',
    'packages/assets/media/new_story/sfx/boom.OGG',
    'packages/assets/media/new_story/bgm/loop.wav',
    'packages/assets/media/new_story/bgm/loop.WAV',
    'packages/assets/media/train_adventure/backgrounds/branch_1a/extra.webp',
    'packages/assets/voice/new_story/0123456789abcd.mp3',
    'packages/assets/voice/new_story/0123456789abcd.MP3',
    'packages/assets/voice/new_story/index.json',
    'packages/assets/voice/new_story/index.JSON',
    'packages/assets/media/the_seventh_mirror/covers/cover.png',
];

const TRACKABLE = [
    'packages/assets/media/new_story/backgrounds.dvc',
    'packages/assets/media/new_story/backgrounds/_root.dvc',
    'packages/assets/media/new_story/characters.dvc',
    'packages/assets/media/new_story/covers.dvc',
    'packages/assets/media/new_story/sfx.dvc',
    'packages/assets/media/new_story/bgm.dvc',
    'packages/assets/voice/new_story.dvc',
    'packages/assets/media/new_story/backgrounds/.gitignore',
    ...FIXTURES,
];

function makeRepository(): string {
    const root = mkdtempSync(join(tmpdir(), 'aquila-ignores-'));
    dirs.push(root);
    copyFileSync(join(repositoryRoot, '.gitignore'), join(root, '.gitignore'));
    execFileSync('git', ['init', '-q'], { cwd: root });
    execFileSync('git', ['add', '.gitignore'], { cwd: root });
    execFileSync(
        'git',
        [
            '-c',
            'user.email=test@example.com',
            '-c',
            'user.name=Test',
            'commit',
            '-qm',
            'ignore',
        ],
        { cwd: root }
    );
    for (const path of [...PAYLOADS, ...TRACKABLE]) {
        const target = join(root, path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, 'fixture');
    }
    return root;
}

function isIgnored(root: string, path: string): boolean {
    try {
        execFileSync('git', ['check-ignore', '-q', '--', path], { cwd: root });
        return true;
    } catch {
        return false;
    }
}

function isAllowedTrackedAssetPath(path: string): boolean {
    return (
        path.endsWith('.dvc') ||
        path.endsWith('/.gitignore') ||
        path === 'packages/assets/package.json' ||
        path === 'packages/assets/types.d.ts' ||
        FIXTURES.includes(path)
    );
}

describe('root payload ignores', () => {
    it('tracks only pointers, DVC ignore files and approved fixtures', () => {
        const tracked = execFileSync(
            'git',
            ['ls-files', '-z', '--', 'packages/assets'],
            { cwd: repositoryRoot }
        )
            .toString()
            .split('\0')
            .filter(Boolean);

        expect(
            isAllowedTrackedAssetPath(
                'packages/assets/media/new_story/covers/cover.png'
            )
        ).toBe(false);
        expect(
            tracked.filter(path => !isAllowedTrackedAssetPath(path))
        ).toEqual([]);
    });

    it('ignores every authoring payload except the four Git fixtures', () => {
        const root = makeRepository();

        for (const path of PAYLOADS) {
            expect(isIgnored(root, path), path).toBe(true);
        }
        for (const path of TRACKABLE) {
            expect(isIgnored(root, path), path).toBe(false);
        }
    });

    it('never stages a payload with a plain git add', () => {
        const root = makeRepository();
        execFileSync('git', ['add', '.'], { cwd: root });
        const staged = execFileSync(
            'git',
            ['diff', '--cached', '--name-only', '-z'],
            { cwd: root }
        )
            .toString()
            .split('\0')
            .filter(Boolean)
            .sort();

        expect(staged).toEqual([...TRACKABLE].sort());
    });
});
