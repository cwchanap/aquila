import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { discoverStoriesWithVisualArt } from './visual-art-discovery';

const dirs: string[] = [];
const tempMedia = () => {
    const dir = mkdtempSync(join(tmpdir(), 'visual-art-'));
    dirs.push(dir);
    return dir;
};
const touch = (root: string, path: string) => {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, 'x');
};

afterEach(() => {
    for (const dir of dirs.splice(0))
        rmSync(dir, { recursive: true, force: true });
});

describe('discoverStoriesWithVisualArt', () => {
    it('finds the same stories hydrated or as Git-visible pointers only', () => {
        const hydrated = tempMedia();
        touch(hydrated, 'train_adventure/backgrounds/_root/s0.png');
        touch(hydrated, 'train_adventure/backgrounds/branch_1a/s0.png');
        touch(hydrated, 'train_adventure/backgrounds/branch_1b/s0.png');
        touch(hydrated, 'train_adventure/backgrounds/_reference/ref.png');
        touch(hydrated, 'train_adventure/characters/li_jie/base.png');
        touch(hydrated, 'day_4012/backgrounds/_root/s0.png');
        touch(hydrated, 'day_4012/characters/xu_nian/base.png');
        touch(hydrated, 'new_story/characters/mio/base.png');
        touch(hydrated, 'the_seventh_mirror/backgrounds/chapter_1/s0.png');

        const pointers = tempMedia();
        touch(pointers, 'train_adventure/backgrounds/_root.dvc');
        touch(pointers, 'train_adventure/backgrounds/branch_1a.dvc');
        touch(pointers, 'train_adventure/backgrounds/branch_1b.dvc');
        touch(pointers, 'train_adventure/backgrounds/_reference.dvc');
        touch(pointers, 'train_adventure/characters.dvc');
        touch(pointers, 'day_4012/backgrounds.dvc');
        touch(pointers, 'day_4012/characters.dvc');
        touch(pointers, 'new_story/characters.dvc');
        touch(pointers, 'the_seventh_mirror/backgrounds.dvc');

        expect(discoverStoriesWithVisualArt(pointers)).toEqual(
            discoverStoriesWithVisualArt(hydrated)
        );
        expect(discoverStoriesWithVisualArt(pointers)).toEqual([
            'day_4012',
            'new_story',
            'the_seventh_mirror',
            'train_adventure',
        ]);
    });

    it('recognizes a newly added story from its pointer alone', () => {
        const media = tempMedia();
        touch(media, 'fresh_story/backgrounds.dvc');

        expect(discoverStoriesWithVisualArt(media)).toEqual(['fresh_story']);
    });

    it('never treats reference-only art as published art', () => {
        const media = tempMedia();
        touch(media, 'refs_only/backgrounds/_reference/ref.png');
        touch(media, 'refs_only/backgrounds/_reference.dvc');
        touch(media, 'pointers_only/backgrounds/_reference.dvc');

        expect(discoverStoriesWithVisualArt(media)).toEqual([]);
    });

    it('treats character _reference art as published art, hydrated or pointer', () => {
        const hydrated = tempMedia();
        touch(hydrated, 'char_ref/characters/_reference/base.png');
        touch(hydrated, 'nested_ref/backgrounds/branch/_reference/ref.png');

        const pointers = tempMedia();
        touch(pointers, 'char_ref/characters/_reference.dvc');
        touch(pointers, 'nested_ref/backgrounds/branch/_reference.dvc');

        expect(discoverStoriesWithVisualArt(hydrated)).toEqual([
            'char_ref',
            'nested_ref',
        ]);
        expect(discoverStoriesWithVisualArt(pointers)).toEqual(
            discoverStoriesWithVisualArt(hydrated)
        );
    });

    it('ignores empty scratch directories', () => {
        const media = tempMedia();
        mkdirSync(join(media, 'scratch_story/backgrounds'), {
            recursive: true,
        });
        writeFileSync(join(media, 'scratch_story/backgrounds/.gitignore'), '/');

        expect(discoverStoriesWithVisualArt(media)).toEqual([]);
    });
});
