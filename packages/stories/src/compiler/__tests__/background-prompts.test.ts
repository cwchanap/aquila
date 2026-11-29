import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
    backgroundManifestOrder,
    loadBackgroundPrompts,
    unusedBackgroundWarnings,
} from '../background-prompts';

const tempDirs: string[] = [];

function makeRaw(files: Record<string, string>): string {
    const rawDir = mkdtempSync(join(tmpdir(), 'bg-prompts-'));
    tempDirs.push(rawDir);
    for (const [rel, content] of Object.entries(files)) {
        const full = join(rawDir, 'docs', 'backgrounds', rel);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, content);
    }
    return rawDir;
}

afterAll(() => {
    for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

describe('loadBackgroundPrompts', () => {
    it('returns an empty map when the story has no docs/backgrounds folder', () => {
        const rawDir = mkdtempSync(join(tmpdir(), 'bg-prompts-'));
        tempDirs.push(rawDir);
        expect(loadBackgroundPrompts(rawDir).size).toBe(0);
    });

    it('merges every yaml file, nested folders included, and records the source file', () => {
        const rawDir = makeRaw({
            'act1.yaml': '_root/act1_gate:\n  prompt: gate at dusk\n',
            'branch_1a/act4.yaml':
                'branch_1a/b1a_act4_hall:\n  prompt: hall\n\nbranch_1a/b1a_act4_stairs:\n  prompt: stairs\n',
            'notes.md': 'ignored, not yaml',
        });
        const prompts = loadBackgroundPrompts(rawDir);
        expect([...prompts.keys()]).toEqual([
            '_root/act1_gate',
            'branch_1a/b1a_act4_hall',
            'branch_1a/b1a_act4_stairs',
        ]);
        expect(prompts.get('_root/act1_gate')).toEqual({
            prompt: 'gate at dusk',
            sourceFile: 'docs/backgrounds/act1.yaml',
        });
        expect(prompts.get('branch_1a/b1a_act4_hall')?.sourceFile).toBe(
            'docs/backgrounds/branch_1a/act4.yaml'
        );
    });

    it('reads a folded block as one line and keeps the words exactly', () => {
        const rawDir = makeRaw({
            'act1.yaml': [
                '_root/act1_gate:',
                '  prompt: >-',
                '    a wide shot of the gate, 銀月湖 at dusk, with',
                '    two  spaces and "quotes": colons # and hashes',
                '',
            ].join('\n'),
        });
        expect(
            loadBackgroundPrompts(rawDir).get('_root/act1_gate')?.prompt
        ).toBe(
            'a wide shot of the gate, 銀月湖 at dusk, with two  spaces and "quotes": colons # and hashes'
        );
    });

    it('trims the prompt, so ">" and ">-" read the same', () => {
        const rawDir = makeRaw({
            'act1.yaml': '_root/act1_gate:\n  prompt: >\n    gate\n',
        });
        expect(
            loadBackgroundPrompts(rawDir).get('_root/act1_gate')?.prompt
        ).toBe('gate');
    });

    it.each([
        ['malformed YAML', 'a: [unclosed\n', /act1\.yaml: invalid YAML/],
        ['an empty file', '', /act1\.yaml: expected a map/],
        ['a list', '- one\n- two\n', /act1\.yaml: expected a map/],
        [
            'an id twice in one file',
            'a/b:\n  prompt: x\na/b:\n  prompt: y\n',
            /act1\.yaml: invalid YAML/,
        ],
        [
            'a bad id',
            'bad id:\n  prompt: x\n',
            /act1\.yaml: invalid background id "bad id"/,
        ],
        [
            'an id that starts with a digit',
            '1/gate:\n  prompt: x\n',
            /invalid background id "1\/gate"/,
        ],
        [
            'an id of only digits',
            '"10":\n  prompt: x\n',
            /invalid background id "10"/,
        ],
        [
            'an id whose first letter follows a digit',
            '_1gate:\n  prompt: x\n',
            /invalid background id "_1gate"/,
        ],
        [
            'true and "true" as one key',
            'true:\n  prompt: x\n"true":\n  prompt: y\n',
            /act1\.yaml: invalid YAML/,
        ],
        [
            'an id with a leading slash',
            '/a:\n  prompt: x\n',
            /invalid background id "\/a"/,
        ],
        [
            'an empty prompt',
            'a/b:\n  prompt: "  "\n',
            /background "a\/b": prompt is empty/,
        ],
        ['a missing prompt', 'a/b: {}\n', /background "a\/b"/],
        ['a bare string entry', 'a/b: some text\n', /background "a\/b"/],
        [
            'an unknown field',
            'a/b:\n  prompt: x\n  refs: [y]\n',
            /background "a\/b".*Unrecognized key/,
        ],
    ])('rejects %s', (_label, yaml, message) => {
        const rawDir = makeRaw({ 'act1.yaml': yaml });
        expect(() => loadBackgroundPrompts(rawDir)).toThrow(message);
    });

    it('rejects an id defined in two files and names the first file', () => {
        const rawDir = makeRaw({
            'act1.yaml': '_root/act1_gate:\n  prompt: x\n',
            'act2.yaml': '_root/act1_gate:\n  prompt: y\n',
        });
        expect(() => loadBackgroundPrompts(rawDir)).toThrow(
            /docs\/backgrounds\/act2\.yaml: background "_root\/act1_gate" is already defined in docs\/backgrounds\/act1\.yaml/
        );
    });
});

describe('unusedBackgroundWarnings', () => {
    it('warns about entries no cue uses and about nothing else', () => {
        const rawDir = makeRaw({
            'act1.yaml':
                '_root/act1_gate:\n  prompt: x\n_root/act1_stale:\n  prompt: y\n',
        });
        const prompts = loadBackgroundPrompts(rawDir);
        expect(
            unusedBackgroundWarnings(prompts, new Set(['_root/act1_gate']))
        ).toEqual([
            '[story-compiler] unused background prompt "_root/act1_stale" (docs/backgrounds/act1.yaml)',
        ]);
        expect(
            unusedBackgroundWarnings(
                prompts,
                new Set(['_root/act1_gate', '_root/act1_stale'])
            )
        ).toEqual([]);
    });
});

describe('backgroundManifestOrder', () => {
    it('orders by act, then by entry order in the act file, not by load order or cues', () => {
        const rawDir = makeRaw({
            // alphabetical file order would put act10 before act2
            'act10.yaml':
                '_root/act10_b:\n  prompt: x\n_root/act10_a:\n  prompt: x\n',
            'act2.yaml': '_root/act2_a:\n  prompt: x\n',
        });
        const order = backgroundManifestOrder(loadBackgroundPrompts(rawDir), [
            'act2.md',
            'act10.md',
        ]);
        const ids = [...order.entries()]
            .sort((a, b) => a[1] - b[1])
            .map(([id]) => id);
        expect(ids).toEqual(['_root/act2_a', '_root/act10_b', '_root/act10_a']);
    });

    it('puts entries from a file that matches no act after the acts, in load order', () => {
        const rawDir = makeRaw({
            'act1.yaml': '_root/act1_a:\n  prompt: x\n',
            'shared.yaml': '_root/shared_b:\n  prompt: x\n',
        });
        const order = backgroundManifestOrder(loadBackgroundPrompts(rawDir), [
            'act1.md',
        ]);
        expect(order.get('_root/act1_a')).toBe(0);
        expect(order.get('_root/shared_b')).toBe(1);
    });
});
