import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
    assertHydratedDirectory,
    assertHydratedTargets,
    listPointerNames,
} from '../hydration';

const dirs: string[] = [];
const tempDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'hydration-'));
    dirs.push(dir);
    return dir;
};

afterEach(() => {
    for (const dir of dirs.splice(0))
        rmSync(dir, { recursive: true, force: true });
});

describe('assertHydratedDirectory', () => {
    it('leaves an untracked directory alone, missing or not', () => {
        const root = tempDir();
        expect(() =>
            assertHydratedDirectory(join(root, 'not_tracked'))
        ).not.toThrow();
        mkdirSync(join(root, 'not_tracked'));
        expect(() =>
            assertHydratedDirectory(join(root, 'not_tracked'))
        ).not.toThrow();
    });

    it('accepts a pointer whose directory is hydrated', () => {
        const root = tempDir();
        mkdirSync(join(root, 'voice'));
        writeFileSync(join(root, 'voice.dvc'), 'outs:\n');

        expect(() =>
            assertHydratedDirectory(join(root, 'voice'))
        ).not.toThrow();
    });

    it('fails with a targeted pull command when the directory is missing', () => {
        const root = tempDir();
        writeFileSync(join(root, 'voice.dvc'), 'outs:\n');

        expect(() => assertHydratedDirectory(join(root, 'voice'))).toThrow(
            `dvc pull ${join(root, 'voice')}.dvc`
        );
    });

    it('fails when a directory target is replaced by a file', () => {
        const root = tempDir();
        writeFileSync(
            join(root, 'covers.dvc'),
            'outs:\n- md5: 0123456789abcdef0123456789abcdef.dir\n  path: covers\n'
        );
        writeFileSync(join(root, 'covers'), 'not a directory');

        expect(() => assertHydratedDirectory(join(root, 'covers'))).toThrow(
            'is not hydrated'
        );
    });

    it('accepts a hydrated single-file target and fails a missing one', () => {
        const root = tempDir();
        writeFileSync(
            join(root, 'door.mp3.dvc'),
            'outs:\n- md5: 0123456789abcdef0123456789abcdef\n  path: door.mp3\n'
        );

        expect(() => assertHydratedDirectory(join(root, 'door.mp3'))).toThrow(
            `dvc pull ${join(root, 'door.mp3')}.dvc`
        );
        writeFileSync(join(root, 'door.mp3'), 'sound');
        expect(() =>
            assertHydratedDirectory(join(root, 'door.mp3'))
        ).not.toThrow();
    });

    it('does not mistake a directory named like a pointer for one', () => {
        const root = tempDir();
        mkdirSync(join(root, 'voice.dvc'));

        expect(() =>
            assertHydratedDirectory(join(root, 'voice'))
        ).not.toThrow();
    });
});

describe('assertHydratedTargets', () => {
    it('guards whole and split targets, accepting hydrated children', () => {
        const root = tempDir();
        mkdirSync(join(root, 'backgrounds', '_root'), { recursive: true });
        writeFileSync(join(root, 'backgrounds.dvc'), 'outs:\n');
        writeFileSync(join(root, 'backgrounds', '_root.dvc'), 'outs:\n');

        expect(() =>
            assertHydratedTargets(join(root, 'backgrounds'))
        ).not.toThrow();
    });

    it('skips excluded split targets such as authoring references', () => {
        const root = tempDir();
        mkdirSync(join(root, 'backgrounds', '_root'), { recursive: true });
        writeFileSync(join(root, 'backgrounds', '_root.dvc'), 'outs:\n');
        writeFileSync(join(root, 'backgrounds', '_reference.dvc'), 'outs:\n');

        expect(() =>
            assertHydratedTargets(join(root, 'backgrounds'), {
                exclude: ['_reference'],
            })
        ).not.toThrow();
        expect(() => assertHydratedTargets(join(root, 'backgrounds'))).toThrow(
            'dvc pull'
        );
    });

    it('skips nested split targets under an excluded reference root', () => {
        const root = tempDir();
        mkdirSync(join(root, 'backgrounds', '_reference', 'outfits'), {
            recursive: true,
        });
        writeFileSync(
            join(root, 'backgrounds', '_reference', 'outfits', 'mio.dvc'),
            'outs:\n- md5: 0123456789abcdef0123456789abcdef.dir\n  path: mio\n'
        );

        expect(() =>
            assertHydratedTargets(join(root, 'backgrounds'), {
                exclude: ['_reference'],
            })
        ).not.toThrow();
        expect(() => assertHydratedTargets(join(root, 'backgrounds'))).toThrow(
            `dvc pull ${join(root, 'backgrounds', '_reference', 'outfits', 'mio')}.dvc`
        );
    });

    it('fails when a split target was never pulled', () => {
        const root = tempDir();
        mkdirSync(join(root, 'backgrounds'));
        writeFileSync(join(root, 'backgrounds', '_root.dvc'), 'outs:\n');
        writeFileSync(join(root, 'backgrounds', 'branch_1a.dvc'), 'outs:\n');
        mkdirSync(join(root, 'backgrounds', 'branch_1a'));

        expect(() => assertHydratedTargets(join(root, 'backgrounds'))).toThrow(
            `dvc pull ${join(root, 'backgrounds', '_root')}.dvc`
        );
    });

    it('guards a nested split target', () => {
        const root = tempDir();
        mkdirSync(join(root, 'backgrounds', 'branch_1b'), {
            recursive: true,
        });
        writeFileSync(
            join(root, 'backgrounds', 'branch_1b', 'branch_2a.dvc'),
            'outs:\n- md5: 0123456789abcdef0123456789abcdef.dir\n  path: branch_2a\n'
        );

        expect(() => assertHydratedTargets(join(root, 'backgrounds'))).toThrow(
            `dvc pull ${join(root, 'backgrounds', 'branch_1b', 'branch_2a')}.dvc`
        );
        mkdirSync(join(root, 'backgrounds', 'branch_1b', 'branch_2a'));
        expect(() =>
            assertHydratedTargets(join(root, 'backgrounds'))
        ).not.toThrow();
    });

    it('guards a single-file split target', () => {
        const root = tempDir();
        mkdirSync(join(root, 'sfx'));
        writeFileSync(
            join(root, 'sfx', 'door.mp3.dvc'),
            'outs:\n- md5: 0123456789abcdef0123456789abcdef\n  path: door.mp3\n'
        );

        expect(() => assertHydratedTargets(join(root, 'sfx'))).toThrow(
            `dvc pull ${join(root, 'sfx', 'door.mp3')}.dvc`
        );
        writeFileSync(join(root, 'sfx', 'door.mp3'), 'sound');
        expect(() => assertHydratedTargets(join(root, 'sfx'))).not.toThrow();
    });
});

describe('listPointerNames', () => {
    it('lists only sibling .dvc pointers, sorted, for a missing root too', () => {
        const root = tempDir();
        writeFileSync(join(root, 'train_adventure.dvc'), 'outs:\n');
        writeFileSync(join(root, 'day_4012.dvc'), 'outs:\n');
        mkdirSync(join(root, 'not_a_pointer'));

        expect(listPointerNames(root)).toEqual(['day_4012', 'train_adventure']);
        expect(listPointerNames(join(root, 'missing'))).toEqual([]);
    });
});
