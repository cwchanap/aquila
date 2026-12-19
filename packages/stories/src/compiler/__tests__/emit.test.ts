import { describe, it, expect, afterAll } from 'vitest';
import {
    mkdtempSync,
    mkdirSync,
    rmSync,
    readFileSync,
    existsSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emitStory } from '../emit';
import type { ParsedCharacterDirectory } from '../parse-characters';
import type { StoryIR } from '../ir';

const mockCharDir: ParsedCharacterDirectory = {
    characters: [
        { id: 'narrator', name: '旁白', aliases: [], portraits: {} },
        {
            id: 'li_jie',
            name: '李杰',
            aliases: [],
            portraits: {},
        },
    ],
    getById: (id: string) => mockCharDir.characters.find(c => c.id === id),
    getIdByName: (name: string) =>
        mockCharDir.characters.find(c => c.name === name)?.id,
};

const dir = mkdtempSync(join(tmpdir(), 'emit-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const story: StoryIR = {
    storyId: 'demo_story',
    name: 'demoStory',
    start: 'act1',
    scenes: [
        {
            id: 'act1',
            title: '第一幕',
            entries: [
                {
                    characterId: 'narrator',
                    displayName: '旁白',
                    dialogue: "It's night.",
                },
                {
                    characterId: 'li_jie',
                    displayName: '李杰（內心）',
                    dialogue: '(內心)hm.',
                },
            ],
            next: 'choice:choice_act1',
            sourcePath: 'act1.md',
        },
        {
            id: 'b1a_act2',
            entries: [
                {
                    characterId: 'narrator',
                    displayName: '旁白',
                    dialogue: 'a',
                },
            ],
            next: null,
            sourcePath: 'branch_1a/act2.md',
        },
        {
            id: 'b1b_act2',
            entries: [
                {
                    characterId: 'narrator',
                    displayName: '旁白',
                    dialogue: 'b',
                },
            ],
            next: null,
            sourcePath: 'branch_1b/act2.md',
        },
    ],
    choices: [
        {
            choiceId: 'choice_act1',
            fromSceneId: 'act1',
            options: [
                { optionId: 'b1a', nextScene: 'b1a_act2' },
                { optionId: 'b1b', nextScene: 'b1b_act2' },
            ],
        },
    ],
};

describe('emitStory', () => {
    it('writes scene files, dialogue index, flow, and choice stub', () => {
        emitStory(story, dir, mockCharDir);
        expect(existsSync(join(dir, 'scenes', 'act1.ts'))).toBe(true);
        expect(existsSync(join(dir, 'dialogue.zh.ts'))).toBe(true);
        expect(existsSync(join(dir, 'flow.ts'))).toBe(true);
        expect(existsSync(join(dir, 'choices.todo.zh.ts'))).toBe(true);
        expect(existsSync(join(dir, 'presentation.ts'))).toBe(false);

        const scene = readFileSync(join(dir, 'scenes', 'act1.ts'), 'utf8');
        expect(scene).toContain('../characters');
        expect(scene).toContain('CharacterId.Narrator');
        // string is JSON-escaped, so apostrophes survive safely
        expect(scene).toContain(JSON.stringify("It's night."));
        // as-written display label is emitted as the `character` field
        expect(scene).toContain(`character: ${JSON.stringify('李杰（內心）')}`);

        const flow = readFileSync(join(dir, 'flow.ts'), 'utf8');
        expect(flow).toContain('start: "act1"');
        expect(flow).toContain('id: "choice:choice_act1"');
        expect(flow).toContain('choiceId: "choice_act1"');
        expect(flow).toContain('export const demoStoryFlow');

        const idx = readFileSync(join(dir, 'dialogue.zh.ts'), 'utf8');
        expect(idx).toContain('export const demoStoryZhDialogue');
        expect(idx).toContain('"b1b_act2": s_b1b_act2');
    });

    it('emits terminal scene ids and the ending list into stats.ts', () => {
        const isolated = mkdtempSync(join(tmpdir(), 'emit-stats-'));
        try {
            const storyWithStats: StoryIR = {
                ...story,
                stats: {
                    scenes: 3,
                    chapters: 0,
                    terminalSceneIds: ['b1a_act2', 'b1b_act2'],
                    minPathChars: 1,
                    maxPathChars: 2,
                },
                endings: [
                    {
                        id: 'b1a_act2',
                        title: { zh: '甲', en: 'Alpha', ja: '甲' },
                    },
                    {
                        id: 'b1b_act2',
                        title: { zh: '乙', en: '乙', ja: '乙' },
                        summary: { zh: '摘要', en: 'Summary', ja: '要約' },
                    },
                ],
            };
            emitStory(storyWithStats, isolated, mockCharDir);
            const stats = readFileSync(join(isolated, 'stats.ts'), 'utf8');

            expect(stats).toContain('export const demoStoryStats: StoryStats');
            expect(stats).toContain(
                'terminalSceneIds: ["b1a_act2", "b1b_act2"]'
            );
            expect(stats).not.toContain('endingSceneIds');
            expect(stats).toContain(
                'export const demoStoryEndings: readonly StoryEnding[] = ['
            );
            expect(stats).toContain('id: "b1a_act2"');
            expect(stats).toContain(
                'title: { zh: "甲", en: "Alpha", ja: "甲" }'
            );
            expect(stats).toContain(
                'summary: { zh: "摘要", en: "Summary", ja: "要約" }'
            );
        } finally {
            rmSync(isolated, { recursive: true, force: true });
        }
    });

    it('emits an empty ending list when the story has none', () => {
        const isolated = mkdtempSync(join(tmpdir(), 'emit-no-endings-'));
        try {
            emitStory(
                {
                    ...story,
                    stats: {
                        scenes: 3,
                        chapters: 0,
                        terminalSceneIds: ['b1a_act2', 'b1b_act2'],
                        minPathChars: 1,
                        maxPathChars: 2,
                    },
                },
                isolated,
                mockCharDir
            );
            const stats = readFileSync(join(isolated, 'stats.ts'), 'utf8');
            expect(stats).toContain(
                'export const demoStoryEndings: readonly StoryEnding[] = [];'
            );
        } finally {
            rmSync(isolated, { recursive: true, force: true });
        }
    });

    it('emits background and portrait keys in scene files', () => {
        const storyWithAssets: StoryIR = {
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
                            background: '_root/act1_s0',
                        },
                        {
                            characterId: 'li_jie',
                            displayName: '李杰',
                            dialogue: 'hi',
                            background: '_root/act1_s0',
                            portrait: 'li_jie/angry',
                        },
                    ],
                    next: null,
                    sourcePath: 'act1.md',
                },
            ],
            choices: [],
        };
        emitStory(storyWithAssets, dir, mockCharDir);
        const scene = readFileSync(join(dir, 'scenes', 'act1.ts'), 'utf8');
        expect(scene).toContain('background: Background.Root_Act1_S0');
        expect(scene).toContain('portrait: Portrait.LiJie_Angry');

        const portraits = readFileSync(join(dir, 'portraits.ts'), 'utf8');
        expect(portraits).toContain('export enum Portrait {');
        expect(portraits).toContain('LiJie_Angry = "li_jie/angry"');

        const backgrounds = readFileSync(join(dir, 'backgrounds.ts'), 'utf8');
        expect(backgrounds).toContain('export enum Background {');
        expect(backgrounds).toContain('Root_Act1_S0 = "_root/act1_s0"');
    });

    it('fails on two background ids that derive one enum member', () => {
        const entry = (background: string) => ({
            characterId: 'narrator',
            displayName: '旁白',
            dialogue: 'x',
            background,
        });
        const colliding: StoryIR = {
            storyId: 'demo_story',
            name: 'demoStory',
            start: 'act1',
            scenes: [
                {
                    id: 'act1',
                    entries: [
                        entry('_root/act1_gate'),
                        entry('_root/act1_Gate'),
                        entry('a/b_c'),
                        entry('a_b/c'),
                    ],
                    next: null,
                    sourcePath: 'act1.md',
                },
            ],
            choices: [],
        };
        expect(() => emitStory(colliding, dir, mockCharDir)).toThrow(
            /background ID collision.*"Root_Act1_Gate" <- IDs "_root\/act1_Gate", "_root\/act1_gate"; .*"A_B_C" <- IDs "a\/b_c", "a_b\/c"/
        );
    });

    it('emits sfx only on authored entries', () => {
        const storyWithSfx: StoryIR = {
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
                            dialogue: 'door',
                            sfx: 'door-open',
                        },
                        {
                            characterId: 'narrator',
                            displayName: '旁白',
                            dialogue: 'quiet',
                        },
                    ],
                    next: null,
                    sourcePath: 'act1.md',
                },
            ],
            choices: [],
        };

        emitStory(storyWithSfx, dir, mockCharDir);
        const scene = readFileSync(join(dir, 'scenes', 'act1.ts'), 'utf8');

        expect(scene).toContain('sfx: "door-open"');
        expect(scene.match(/sfx:/g)).toHaveLength(1);
    });

    it('emits authored BGM strings and stops while omitting untouched entries', () => {
        const storyWithBgm: StoryIR = {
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
                            dialogue: 'morning',
                            bgm: 'dawn-apartment',
                        },
                        {
                            characterId: 'narrator',
                            displayName: '旁白',
                            dialogue: 'quiet',
                            bgm: null,
                        },
                        {
                            characterId: 'narrator',
                            displayName: '旁白',
                            dialogue: 'silence',
                        },
                    ],
                    next: null,
                    sourcePath: 'act1.md',
                },
            ],
            choices: [],
        };

        emitStory(storyWithBgm, dir, mockCharDir);
        const scene = readFileSync(join(dir, 'scenes', 'act1.ts'), 'utf8');

        expect(scene).toContain('bgm: "dawn-apartment"');
        expect(scene).toContain('bgm: null');
        expect(scene.match(/bgm:/g)).toHaveLength(2);
    });

    it('emits image-assets.json manifest', () => {
        const storyWithManifest: StoryIR = {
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
                            background: '_root/act1_s0',
                        },
                    ],
                    next: null,
                    sourcePath: 'act1.md',
                },
            ],
            choices: [],
            assetManifest: {
                storyId: 'demo_story',
                backgrounds: [
                    {
                        key: '_root/act1_s0',
                        path: 'demo_story/backgrounds/_root/act1_s0.png',
                        prompt: '月台',
                    },
                ],
                portraits: [
                    {
                        key: 'li_jie/base',
                        path: 'demo_story/characters/li_jie/base.png',
                        prompt: '17yo boy',
                    },
                ],
            },
        };
        emitStory(storyWithManifest, dir, mockCharDir);
        const manifestPath = join(dir, 'image-assets.json');
        expect(existsSync(manifestPath)).toBe(true);
        const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
        expect(manifest.storyId).toBe('demo_story');
        expect(manifest.backgrounds).toHaveLength(1);
        expect(manifest.backgrounds[0].prompt).toBe('月台');
        expect(manifest.portraits).toHaveLength(1);
    });

    it('does not emit background/portrait fields when undefined', () => {
        const storyNoAssets: StoryIR = {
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
        emitStory(storyNoAssets, dir, mockCharDir);
        const scene = readFileSync(join(dir, 'scenes', 'act1.ts'), 'utf8');
        expect(scene).not.toContain('background:');
        expect(scene).not.toContain('portrait:');
    });

    it('generates characters.ts with enum and directory', () => {
        emitStory(story, dir, mockCharDir);
        const charFile = readFileSync(join(dir, 'characters.ts'), 'utf8');
        expect(charFile).toContain('export enum CharacterId {');
        expect(charFile).toContain('Narrator = "narrator"');
        expect(charFile).toContain('LiJie = "li_jie"');
        expect(charFile).toContain('export const characterTable');
        expect(charFile).toContain('export class CharacterDirectory');
    });

    it('does not emit presentation metadata', () => {
        emitStory(story, dir, mockCharDir);
        expect(existsSync(join(dir, 'presentation.ts'))).toBe(false);
    });

    it('rejects reserved Object.prototype names as character IDs at emit time', () => {
        // Character IDs become raw-string keys in the generated
        // `characterTable` (an ordinary object). A lookup for a reserved name
        // (`__proto__`, `constructor`, `toString`, ...) returns the inherited
        // Object.prototype value instead of `undefined` when no own property
        // is emitted, breaking the `T | undefined` contract. Computed keys
        // only fix the explicit-assignment case; absent-key lookups still hit
        // the prototype. The emitter rejects reserved IDs at emit time
        // (defense in depth alongside parse-characters) so no lookup in the
        // characterTable can be poisoned.
        const protoDir: ParsedCharacterDirectory = {
            characters: [
                {
                    id: '__proto__',
                    name: '原型',
                    aliases: [],
                    portraits: {},
                },
            ],
            getById: (id: string) => protoDir.characters.find(c => c.id === id),
            getIdByName: (name: string) =>
                protoDir.characters.find(c => c.name === name)?.id,
        };
        expect(() => emitStory(story, dir, protoDir)).toThrow(
            /reserved.*__proto__/s
        );

        const constructorDir: ParsedCharacterDirectory = {
            characters: [
                {
                    id: 'constructor',
                    name: '构造',
                    aliases: [],
                    portraits: {},
                },
            ],
            getById: (id: string) =>
                constructorDir.characters.find(c => c.id === id),
            getIdByName: (name: string) =>
                constructorDir.characters.find(c => c.name === name)?.id,
        };
        expect(() => emitStory(story, dir, constructorDir)).toThrow(
            /reserved.*constructor/s
        );
    });

    it('removes stale generated files without removing current outputs', () => {
        const isolated = mkdtempSync(join(tmpdir(), 'emit-stale-'));
        try {
            emitStory(story, isolated, mockCharDir);
            const currentScene = join(isolated, 'scenes', 'act1.ts');
            expect(existsSync(currentScene)).toBe(true);
            writeFileSync(join(isolated, 'stale-scene.ts'), 'stale');
            emitStory(story, isolated, mockCharDir);
            expect(existsSync(currentScene)).toBe(true);
            expect(existsSync(join(isolated, 'stale-scene.ts'))).toBe(false);
        } finally {
            rmSync(isolated, { recursive: true, force: true });
        }
    });

    it('throws when two character IDs collapse to the same enum key', () => {
        const collidingDir: ParsedCharacterDirectory = {
            characters: [
                {
                    id: 'foo_bar',
                    name: '甲',
                    aliases: [],
                    portraits: {},
                },
                {
                    id: 'fooBar',
                    name: '乙',
                    aliases: [],
                    portraits: {},
                },
            ],
            getById: (id: string) =>
                collidingDir.characters.find(c => c.id === id),
            getIdByName: (name: string) =>
                collidingDir.characters.find(c => c.name === name)?.id,
        };
        // foo_bar and fooBar both derive to enum key "FooBar"
        expect(() => emitStory(story, dir, collidingDir)).toThrow(
            /collision after enum-key derivation.*FooBar.*foo_bar.*fooBar/s
        );
    });

    it('does not create an empty scenes directory for a sceneless story', () => {
        const isolated = mkdtempSync(join(tmpdir(), 'emit-sceneless-'));
        try {
            emitStory({ ...story, scenes: [] }, isolated, mockCharDir);

            expect(existsSync(join(isolated, 'flow.ts'))).toBe(true);
            expect(existsSync(join(isolated, 'scenes'))).toBe(false);
        } finally {
            rmSync(isolated, { recursive: true, force: true });
        }
    });

    it('leaves existing output untouched when background validation fails', () => {
        const isolated = mkdtempSync(join(tmpdir(), 'emit-atomic-'));
        try {
            emitStory(story, isolated, mockCharDir);
            expect(existsSync(join(isolated, 'portraits.ts'))).toBe(false);
            const sceneBefore = readFileSync(
                join(isolated, 'scenes', 'act1.ts'),
                'utf8'
            );

            const colliding: StoryIR = {
                storyId: 'demo_story',
                name: 'demoStory',
                start: 'act1',
                scenes: [
                    {
                        id: 'act1',
                        entries: [
                            {
                                characterId: 'li_jie',
                                displayName: '李杰',
                                dialogue: 'rewritten',
                                portrait: 'li_jie/angry',
                                background: 'a/b_c',
                            },
                            {
                                characterId: 'narrator',
                                displayName: '旁白',
                                dialogue: 'collision',
                                background: 'a_b/c',
                            },
                        ],
                        next: null,
                        sourcePath: 'act1.md',
                    },
                ],
                choices: [],
            };

            expect(() => emitStory(colliding, isolated, mockCharDir)).toThrow(
                /background ID collision/
            );
            expect(existsSync(join(isolated, 'portraits.ts'))).toBe(false);
            expect(
                readFileSync(join(isolated, 'scenes', 'act1.ts'), 'utf8')
            ).toBe(sceneBefore);
        } finally {
            rmSync(isolated, { recursive: true, force: true });
        }
    });

    it('removes dead-process temp files and empty stale directories', () => {
        const isolated = mkdtempSync(join(tmpdir(), 'emit-clean-'));
        try {
            emitStory(story, isolated, mockCharDir);
            writeFileSync(
                join(isolated, 'characters.ts.99999999.tmp'),
                'crashed write'
            );
            writeFileSync(
                join(isolated, 'flow.ts.99999999.0123456789ab.tmp'),
                'crashed write with nonce'
            );
            const staleLocale = join(isolated, 'scenes', 'ja');
            mkdirSync(staleLocale, { recursive: true });
            writeFileSync(join(staleLocale, 'dropped.ts'), 'stale');

            emitStory(story, isolated, mockCharDir);

            expect(
                existsSync(join(isolated, 'characters.ts.99999999.tmp'))
            ).toBe(false);
            expect(
                existsSync(join(isolated, 'flow.ts.99999999.0123456789ab.tmp'))
            ).toBe(false);
            expect(existsSync(staleLocale)).toBe(false);
        } finally {
            rmSync(isolated, { recursive: true, force: true });
        }
    });
});
