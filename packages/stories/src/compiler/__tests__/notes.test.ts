import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileStory } from '../compile';
import type { StoryCompilerConfig } from '../config';
import type { StoryIR } from '../ir';
import type { StoryNotes } from '../../notes-types';

const charactersMd = [
    '## 1. 旁白（Narrator）',
    '',
    '- **ID**: `narrator`',
    '',
    '- **Aliases**: Narrator',
    '',
    '## 2. 李杰（Li Jie）',
    '',
    '- **ID**: `li_jie`',
    '',
    '- **Aliases**: Li Jie',
    '',
    '## 3. 文靜少女（Quiet Girl）',
    '',
    '- **ID**: `emi`',
    '',
    '- **Aliases**: 短髮少女, Quiet Girl, Short-haired girl',
    '',
    '## 4. 凌墨（Ling Mo）',
    '',
    '- **ID**: `ling_mo`',
    '',
    '- **Aliases**: Ling Mo',
    '',
    '## 5. 佐藤拓海（Sato Takumi）',
    '',
    '- **ID**: `sato_takumi`',
    '',
    '- **Aliases**: Sato Takumi',
    '',
    '## 6. 未知（Unknown）',
    '',
    '- **ID**: `unknown`',
    '',
    '- **Aliases**: ??',
].join('\n');

const defaultAct1 = [
    '# 第一幕',
    '',
    '**李杰**：我是李杰。',
    '',
    '**李杰**：再說一次。',
    '',
    '**短髮少女**：她說話了。',
].join('\n');

const defaultAct2 = ['# 第二幕', '', '**旁白**：結束。'].join('\n');

const config: StoryCompilerConfig = {
    storyId: 'fixture_story',
    defaultSpeakerId: 'narrator',
};

interface FixtureOptions {
    act1?: string;
    act2?: string;
    notesZh?: string;
    notesEn?: string;
    notesJa?: string;
    enAct1?: string;
    branches?: { a: string; b: string };
    charactersMd?: string;
}

const tempDirs: string[] = [];

function makeFixture(opts: FixtureOptions = {}): string {
    const rawDir = mkdtempSync(join(tmpdir(), 'notes-'));
    tempDirs.push(rawDir);
    mkdirSync(join(rawDir, 'docs'), { recursive: true });
    writeFileSync(
        join(rawDir, 'docs', 'characters.md'),
        opts.charactersMd ?? charactersMd
    );
    writeFileSync(
        join(rawDir, 'docs', 'audio-plan.json'),
        JSON.stringify({ schemaVersion: 1, assets: [] })
    );
    writeFileSync(join(rawDir, 'act1.md'), opts.act1 ?? defaultAct1);
    writeFileSync(join(rawDir, 'act2.md'), opts.act2 ?? defaultAct2);
    if (opts.branches) {
        mkdirSync(join(rawDir, 'branch_1a'), { recursive: true });
        mkdirSync(join(rawDir, 'branch_1b'), { recursive: true });
        writeFileSync(join(rawDir, 'branch_1a', 'act3.md'), opts.branches.a);
        writeFileSync(join(rawDir, 'branch_1b', 'act3.md'), opts.branches.b);
    }
    if (opts.notesZh !== undefined) {
        mkdirSync(join(rawDir, 'notes'), { recursive: true });
        writeFileSync(join(rawDir, 'notes', 'zh.md'), opts.notesZh);
    }
    if (opts.notesEn !== undefined) {
        mkdirSync(join(rawDir, 'notes'), { recursive: true });
        writeFileSync(join(rawDir, 'notes', 'en.md'), opts.notesEn);
    }
    if (opts.notesJa !== undefined) {
        mkdirSync(join(rawDir, 'notes'), { recursive: true });
        writeFileSync(join(rawDir, 'notes', 'ja.md'), opts.notesJa);
    }
    if (opts.enAct1 !== undefined) {
        mkdirSync(join(rawDir, 'en'), { recursive: true });
        writeFileSync(join(rawDir, 'en', 'act1.md'), opts.enAct1);
    }
    return rawDir;
}

function compile(
    rawDir: string,
    opts: { writeOutputs?: boolean; outName?: string } = {}
): StoryIR {
    return compileStory({
        rawDir,
        name: 'fixtureStory',
        outDir: join(rawDir, opts.outName ?? 'out'),
        choicesPath: join(rawDir, `${opts.outName ?? 'out'}-choices.zh.ts`),
        config,
        writeOutputs: opts.writeOutputs,
    });
}

function notesOf(story: StoryIR): StoryNotes {
    if (!story.notes) throw new Error('expected compiled notes');
    return story.notes;
}

function eventsFor(
    notes: StoryNotes,
    characterId: string,
    kind?: StoryNotes['events'][number]['kind']
) {
    return notes.events.filter(
        e =>
            e.characterId === characterId &&
            (kind === undefined || e.kind === kind)
    );
}

beforeAll(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterAll(() => {
    for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

describe('compileStory notes', () => {
    it('takes canonical zh names and localized facts from characters.md and mirrors', () => {
        const rawDir = makeFixture({
            act1: [
                '```unlock',
                'li_jie.age',
                '```',
                '',
                '**李杰**：我是李杰。',
            ].join('\n'),
            notesZh: ['## li_jie', '', '- age: 十七歲'].join('\n'),
            notesEn: [
                '## li_jie',
                '',
                'name: Li Jie',
                '',
                '- age: seventeen',
            ].join('\n'),
        });
        const notes = notesOf(compile(rawDir));

        expect(notes.storyId).toBe('fixture_story');
        expect(notes.characters).toEqual([
            {
                id: 'li_jie',
                hidden: false,
                name: { zh: '李杰', en: 'Li Jie', ja: '李杰' },
                facts: [
                    {
                        id: 'age',
                        text: { zh: '十七歲', en: 'seventeen', ja: '十七歲' },
                    },
                ],
            },
        ]);
    });

    it('emits one speech meet per character and scene with mirrored labels', () => {
        const rawDir = makeFixture({
            notesZh: ['## li_jie', '', '- age: 十七歲'].join('\n'),
            act1: [
                '```unlock',
                'li_jie.age',
                '```',
                '',
                '**李杰**：我是李杰。',
                '',
                '**李杰**：再說一次。',
                '',
                '**短髮少女**：她說話了。',
            ].join('\n'),
            act2: ['# 第二幕', '', '**李杰**：另一幕。'].join('\n'),
            enAct1: [
                '# Act One',
                '',
                '**Li Jie**: I am Li Jie.',
                '',
                '**Li Jie**: Again.',
                '',
                '**Short-haired girl**: She spoke.',
            ].join('\n'),
        });
        const notes = notesOf(compile(rawDir, { writeOutputs: false }));
        const speech = eventsFor(notes, 'li_jie', 'speech');

        expect(speech).toHaveLength(2);
        expect(speech[0]).toMatchObject({
            sceneId: 'act1',
            entryIndex: 0,
            labels: { zh: '李杰', en: 'Li Jie', ja: '李杰' },
        });
        expect(speech[1]).toMatchObject({
            sceneId: 'act2',
            entryIndex: 0,
            labels: { zh: '李杰', en: '李杰', ja: '李杰' },
        });
        expect(eventsFor(notes, 'narrator')).toEqual([]);
        expect(eventsFor(notes, 'emi')).toEqual([]);
    });

    it('emits a name event for a canonical or name-aliased zh speaker header, once per scene', () => {
        const rawDir = makeFixture({
            notesZh: ['## li_jie', '', '## emi'].join('\n'),
        });
        const notes = notesOf(compile(rawDir, { writeOutputs: false }));

        expect(eventsFor(notes, 'li_jie', 'name')).toEqual([
            {
                sceneId: 'act1',
                entryIndex: 0,
                characterId: 'li_jie',
                kind: 'name',
            },
        ]);
        expect(eventsFor(notes, 'emi', 'name')).toEqual([]);
        expect(eventsFor(notes, 'emi', 'speech')).toHaveLength(1);

        const aliasedDir = makeFixture({
            act1: [
                '# 第一幕',
                '',
                '**短髮少女**：她說話了。',
                '',
                '**李杰**：我是李杰。',
            ].join('\n'),
            notesZh: [
                '## li_jie',
                '',
                '## emi',
                '',
                'name-aliases: 短髮少女',
            ].join('\n'),
        });
        const aliasedNotes = notesOf(
            compile(aliasedDir, { writeOutputs: false })
        );
        expect(eventsFor(aliasedNotes, 'emi', 'name')).toEqual([
            {
                sceneId: 'act1',
                entryIndex: 0,
                characterId: 'emi',
                kind: 'name',
            },
        ]);
    });

    it('emits a name event for a name-alias registered with a suffix', () => {
        const rawDir = makeFixture({
            charactersMd: [
                '## 1. 旁白（Narrator）',
                '',
                '- **ID**: `narrator`',
                '',
                '## 2. 文靜少女（Quiet Girl）',
                '',
                '- **ID**: `emi`',
                '',
                '- **Aliases**: 短髮少女的聲音',
            ].join('\n'),
            act1: ['# 第一幕', '', '**短髮少女的聲音**：她說話了。'].join('\n'),
            notesZh: ['## emi', '', 'name-aliases: 短髮少女的聲音'].join('\n'),
        });
        const notes = notesOf(compile(rawDir, { writeOutputs: false }));

        expect(eventsFor(notes, 'emi', 'name')).toEqual([
            {
                sceneId: 'act1',
                entryIndex: 0,
                characterId: 'emi',
                kind: 'name',
            },
        ]);
    });

    it('emits explicit met, name and fact markers with met-only known-as labels', () => {
        const rawDir = makeFixture({
            act2: [
                '# 第二幕',
                '',
                '```unlock',
                'ling_mo.met',
                '```',
                '',
                '**旁白**：他出現。',
                '',
                '```unlock',
                'ling_mo.name',
                '```',
                '',
                '**旁白**：名字。',
                '',
                '```unlock',
                'ling_mo.age',
                '```',
                '',
                '**旁白**：更年長。',
            ].join('\n'),
            notesZh: [
                '## ling_mo',
                '',
                'hidden: true',
                '',
                'known-as: 神秘黑衣男',
                '',
                '- age: 不詳',
            ].join('\n'),
            notesEn: [
                '## ling_mo',
                '',
                'known-as: Mysterious Man in Black',
            ].join('\n'),
        });
        const story = compile(rawDir, { writeOutputs: false });
        const notes = notesOf(story);

        expect(notes.characters).toEqual([
            {
                id: 'ling_mo',
                hidden: true,
                name: { zh: '凌墨', en: '凌墨', ja: '凌墨' },
                knownAs: {
                    zh: '神秘黑衣男',
                    en: 'Mysterious Man in Black',
                    ja: '神秘黑衣男',
                },
                facts: [
                    {
                        id: 'age',
                        text: { zh: '不詳', en: '不詳', ja: '不詳' },
                    },
                ],
            },
        ]);
        expect(eventsFor(notes, 'ling_mo', 'met')).toEqual([
            {
                sceneId: 'act2',
                entryIndex: 0,
                characterId: 'ling_mo',
                kind: 'met',
            },
        ]);
        expect(eventsFor(notes, 'ling_mo', 'name')).toHaveLength(1);
        expect(eventsFor(notes, 'ling_mo', 'fact')).toEqual([
            {
                sceneId: 'act2',
                entryIndex: 2,
                characterId: 'ling_mo',
                kind: 'fact',
                factId: 'age',
            },
        ]);
    });

    it('does not strip a punctuation-only speaker label to an empty known-as', () => {
        const rawDir = makeFixture({
            act1: ['# 第一幕', '', '**??**：聲音。'].join('\n'),
            act2: ['# 第二幕', '', '**旁白**：結束。'].join('\n'),
            notesZh: ['## unknown'].join('\n'),
        });
        const notes = notesOf(compile(rawDir, { writeOutputs: false }));

        expect(eventsFor(notes, 'unknown', 'speech')).toEqual([
            {
                sceneId: 'act1',
                entryIndex: 0,
                characterId: 'unknown',
                kind: 'speech',
                labels: { zh: '??', en: '??', ja: '??' },
            },
        ]);
    });

    it('allows a repeated fact unlock on alternative branches', () => {
        const rawDir = makeFixture({
            notesZh: ['## li_jie', '', '- age: 十七歲'].join('\n'),
            branches: {
                a: [
                    '# A',
                    '',
                    '```unlock',
                    'li_jie.age',
                    '```',
                    '',
                    '**旁白**：A。',
                ].join('\n'),
                b: [
                    '# B',
                    '',
                    '```unlock',
                    'li_jie.age',
                    '```',
                    '',
                    '**旁白**：B。',
                ].join('\n'),
            },
        });
        const notes = notesOf(compile(rawDir, { writeOutputs: false }));
        const facts = eventsFor(notes, 'li_jie', 'fact');

        expect(facts).toHaveLength(2);
        expect(facts.map(e => e.sceneId).sort()).toEqual([
            'b1a_act3',
            'b1b_act3',
        ]);
    });

    it('does not require every canonical name to be revealable', () => {
        const rawDir = makeFixture({
            act1: [
                '# 第一幕',
                '',
                '**短髮少女**：她說話了。',
                '',
                '**旁白**：結束。',
            ].join('\n'),
            act2: ['# 第二幕', '', '**旁白**：真的結束。'].join('\n'),
            notesZh: ['## emi'].join('\n'),
        });
        const notes = notesOf(compile(rawDir, { writeOutputs: false }));

        expect(eventsFor(notes, 'emi', 'name')).toEqual([]);
        expect(eventsFor(notes, 'emi', 'speech')).toHaveLength(1);
    });

    it('rejects a narrator notes section', () => {
        const zhNarrator = makeFixture({
            notesZh: [
                '## narrator',
                '',
                '- voice: 低沉',
                '',
                '## li_jie',
                '',
                '- age: 十七歲',
            ].join('\n'),
            act1: [
                '```unlock',
                'li_jie.age',
                '```',
                '',
                '**李杰**：我是李杰。',
            ].join('\n'),
        });
        expect(() => compile(zhNarrator, { writeOutputs: false })).toThrow(
            /notes\/zh\.md:1: "narrator" cannot have a notes section/
        );

        const enNarrator = makeFixture({
            notesZh: ['## li_jie'].join('\n'),
            notesEn: ['## narrator'].join('\n'),
        });
        expect(() => compile(enNarrator, { writeOutputs: false })).toThrow(
            /notes\/en\.md:1: "narrator" cannot have a notes section/
        );
    });

    describe('validation', () => {
        it('rejects a name-alias that does not resolve to the character', () => {
            const rawDir = makeFixture({
                notesZh: ['## li_jie', '', 'name-aliases: 短髮少女'].join('\n'),
            });
            expect(() => compile(rawDir, { writeOutputs: false })).toThrow(
                /name-alias "短髮少女" does not resolve to character "li_jie"/
            );
        });
        it('rejects a character that can never be met on any route', () => {
            const rawDir = makeFixture({
                notesZh: [
                    '## li_jie',
                    '',
                    '- age: 十七歲',
                    '',
                    '## sato_takumi',
                ].join('\n'),
                act1: [
                    '```unlock',
                    'li_jie.age',
                    '```',
                    '',
                    '**李杰**：我是李杰。',
                ].join('\n'),
            });

            expect(() => compile(rawDir, { writeOutputs: false })).toThrow(
                /character "sato_takumi" can never be met by any speech, \.met, \.name or fact marker/
            );
        });

        it('rejects a fact that is never unlocked', () => {
            const rawDir = makeFixture({
                notesZh: ['## li_jie', '', '- secret: 班長'].join('\n'),
            });

            expect(() => compile(rawDir, { writeOutputs: false })).toThrow(
                /fact "secret" is never unlocked by an unlock fence/
            );
        });

        it('rejects unknown note characters and invalid unlock targets', () => {
            const unknownNoteChar = makeFixture({
                notesZh: ['## nobody', '', '- age: 1'].join('\n'),
            });
            expect(() =>
                compile(unknownNoteChar, { writeOutputs: false })
            ).toThrow(/unknown character "nobody"/);

            const unknownTarget = makeFixture({
                notesZh: ['## li_jie', '', '- age: 1'].join('\n'),
                act1: [
                    '```unlock',
                    'nobody.age',
                    '```',
                    '',
                    '**李杰**：我是李杰。',
                ].join('\n'),
            });
            expect(() =>
                compile(unknownTarget, { writeOutputs: false })
            ).toThrow(/unknown character "nobody"/);

            const charWithoutNotes = makeFixture({
                notesZh: ['## li_jie', '', '- age: 1'].join('\n'),
                act1: [
                    '```unlock',
                    'sato_takumi.age',
                    '```',
                    '',
                    '**李杰**：我是李杰。',
                ].join('\n'),
            });
            expect(() =>
                compile(charWithoutNotes, { writeOutputs: false })
            ).toThrow(/no notes section/);

            const unknownFact = makeFixture({
                notesZh: ['## li_jie', '', '- age: 1'].join('\n'),
                act1: [
                    '```unlock',
                    'li_jie.secret',
                    '```',
                    '',
                    '**李杰**：我是李杰。',
                ].join('\n'),
            });
            expect(() => compile(unknownFact, { writeOutputs: false })).toThrow(
                /fact "secret" which is not defined/
            );
        });

        it('requires an explicit .met marker before authoring known-as', () => {
            const rawDir = makeFixture({
                notesZh: [
                    '## emi',
                    '',
                    'known-as: 文靜少女',
                    '',
                    '- height: 很高',
                ].join('\n'),
                act1: [
                    '# 第一幕',
                    '',
                    '**短髮少女**：她說話了。',
                    '',
                    '```unlock',
                    'emi.height',
                    '```',
                    '',
                    '**旁白**：更高。',
                ].join('\n'),
            });

            expect(() => compile(rawDir, { writeOutputs: false })).toThrow(
                /known-as requires at least one explicit \.met marker/
            );
        });

        it('rejects orphan mirror characters and facts', () => {
            const orphanCharacter = makeFixture({
                notesZh: ['## li_jie', '', '- age: 1'].join('\n'),
                notesEn: ['## emi', '', '- height: 2'].join('\n'),
            });
            expect(() =>
                compile(orphanCharacter, { writeOutputs: false })
            ).toThrow(/notes\/en\.md:1: orphan character "emi"/);

            const orphanFact = makeFixture({
                notesZh: ['## li_jie', '', '- age: 1'].join('\n'),
                notesEn: ['## li_jie', '', '- secret: 2'].join('\n'),
            });
            expect(() => compile(orphanFact, { writeOutputs: false })).toThrow(
                /notes\/en\.md:3: orphan fact "secret" for character "li_jie"/
            );
        });

        it('rejects a mirror known-as label the zh source did not declare', () => {
            const rawDir = makeFixture({
                notesZh: ['## ling_mo', '', '- age: 不詳'].join('\n'),
                notesEn: ['## ling_mo', '', 'known-as: Man in Black'].join(
                    '\n'
                ),
                act2: [
                    '```unlock',
                    'ling_mo.met',
                    '```',
                    '',
                    '**旁白**：他出現。',
                    '',
                    '```unlock',
                    'ling_mo.age',
                    '```',
                    '',
                    '**旁白**：更年長。',
                ].join('\n'),
            });

            expect(() => compile(rawDir, { writeOutputs: false })).toThrow(
                /notes\/en\.md:3: known-as can only be declared in zh\.md/
            );
        });

        it('rejects an unlock fence folded into dialogue instead of publishing the marker', () => {
            const rawDir = makeFixture({
                notesZh: ['## li_jie', '', '- age: 十七歲'].join('\n'),
                act1: [
                    '**李杰**：前一句',
                    '```unlock',
                    'li_jie.age',
                    '```',
                ].join('\n'),
            });

            expect(() => compile(rawDir, { writeOutputs: false })).toThrow(
                /act1\.md:2: malformed unlock block; expected .*blank-line-separated/
            );
        });

        it('rejects an unlock fence folded into a title', () => {
            const rawDir = makeFixture({
                notesZh: ['## li_jie', '', '- age: 十七歲'].join('\n'),
                act1: [
                    '# 第一幕',
                    '```unlock',
                    'li_jie.age',
                    '```',
                    '',
                    '**李杰**：我是李杰。',
                ].join('\n'),
            });

            expect(() => compile(rawDir, { writeOutputs: false })).toThrow(
                /act1\.md:2: malformed unlock block; expected .*blank-line-separated/
            );
        });

        it('rejects an unrecognized adjacent target before it can bypass target validation', () => {
            const rawDir = makeFixture({
                notesZh: ['## li_jie'].join('\n'),
                act1: [
                    '**李杰**：前一句',
                    '```unlock',
                    'nobody.met',
                    '```',
                ].join('\n'),
            });

            expect(() => compile(rawDir, { writeOutputs: false })).toThrow(
                /act1\.md:2: malformed unlock block; expected .*blank-line-separated/
            );
        });

        it('rejects unlock fences when the story has no notes source', () => {
            const rawDir = makeFixture({
                act1: [
                    '```unlock',
                    'li_jie.age',
                    '```',
                    '',
                    '**李杰**：我是李杰。',
                ].join('\n'),
            });

            expect(() => compile(rawDir, { writeOutputs: false })).toThrow(
                /act1\.md:1: unlock marker "li_jie\.age" at entry 1 but the story has no notes\/zh\.md/
            );

            const mysteryRawDir = makeFixture({
                act1: [
                    '```unlock',
                    'mystery.tunnel.open',
                    '```',
                    '',
                    '**李杰**：我是李杰。',
                ].join('\n'),
            });

            expect(() =>
                compile(mysteryRawDir, { writeOutputs: false })
            ).toThrow(
                /act1\.md:1: unlock marker "mystery\.tunnel\.open" at entry 1 but the story has no notes\/zh\.md/
            );
        });

        it('rejects mirror notes without a zh source', () => {
            const rawDir = makeFixture({
                notesEn: ['## li_jie', '', '- age: 1'].join('\n'),
            });

            expect(() => compile(rawDir, { writeOutputs: false })).toThrow(
                /notes\/en\.md exists without notes\/zh\.md/
            );
        });

        it('rejects a zh mystery missing its icon, title or question', () => {
            const noIcon = makeFixture({
                notesZh: [
                    '## mystery:a',
                    '',
                    'title: T',
                    '',
                    'question: Q',
                ].join('\n'),
                act1: [
                    '```unlock',
                    'mystery.a.open',
                    '```',
                    '',
                    '**旁白**：a.',
                ].join('\n'),
            });
            expect(() => compile(noIcon, { writeOutputs: false })).toThrow(
                /notes\/zh\.md:1: mystery "a" needs an "icon:" line/
            );

            const noTitle = makeFixture({
                notesZh: [
                    '## mystery:a',
                    '',
                    'icon: moon',
                    '',
                    'question: Q',
                ].join('\n'),
                act1: [
                    '```unlock',
                    'mystery.a.open',
                    '```',
                    '',
                    '**旁白**：a.',
                ].join('\n'),
            });
            expect(() => compile(noTitle, { writeOutputs: false })).toThrow(
                /notes\/zh\.md:1: mystery "a" needs a "title:" line/
            );

            const noQuestion = makeFixture({
                notesZh: [
                    '## mystery:a',
                    '',
                    'icon: moon',
                    '',
                    'title: T',
                ].join('\n'),
                act1: [
                    '```unlock',
                    'mystery.a.open',
                    '```',
                    '',
                    '**旁白**：a.',
                ].join('\n'),
            });
            expect(() => compile(noQuestion, { writeOutputs: false })).toThrow(
                /notes\/zh\.md:1: mystery "a" needs a "question:" line/
            );
        });

        it('rejects unknown mystery markers and undefined clue or answer targets', () => {
            const zhNotes = [
                '## mystery:a',
                '',
                'icon: moon',
                '',
                'title: T',
                '',
                'question: Q',
                '',
                '- c: C.',
            ].join('\n');
            const scene = (body: string) =>
                ['```unlock', body, '```', '', '**旁白**：a.'].join('\n');

            const unknownMystery = makeFixture({
                notesZh: zhNotes,
                act1: scene('mystery.nope.open'),
            });
            expect(() =>
                compile(unknownMystery, { writeOutputs: false })
            ).toThrow(
                /act1\.md:1: unlock target "mystery\.nope\.open" at entry 1 references unknown mystery "nope"/
            );

            const unknownClue = makeFixture({
                notesZh: zhNotes,
                act1: scene('mystery.a.nope'),
            });
            expect(() => compile(unknownClue, { writeOutputs: false })).toThrow(
                /act1\.md:1: unlock target "mystery\.a\.nope" at entry 1 references clue "nope" which is not defined for mystery "a"/
            );

            const noAnswer = makeFixture({
                notesZh: zhNotes,
                act1: scene('mystery.a.answer'),
            });
            expect(() => compile(noAnswer, { writeOutputs: false })).toThrow(
                /act1\.md:1: unlock target "mystery\.a\.answer" at entry 1 references an answer which is not defined for mystery "a"/
            );
        });

        it('rejects mysteries, clues and answers with no marker on any route', () => {
            const orphanMystery = makeFixture({
                notesZh: [
                    '## mystery:a',
                    '',
                    'icon: moon',
                    '',
                    'title: T',
                    '',
                    'question: Q',
                ].join('\n'),
                act1: ['**旁白**：a.'].join('\n'),
            });
            expect(() =>
                compile(orphanMystery, { writeOutputs: false })
            ).toThrow(/mystery "a" is never opened by any mystery marker/);

            const orphanClue = makeFixture({
                notesZh: [
                    '## mystery:a',
                    '',
                    'icon: moon',
                    '',
                    'title: T',
                    '',
                    'question: Q',
                    '',
                    '- c: C.',
                ].join('\n'),
                act1: [
                    '```unlock',
                    'mystery.a.open',
                    '```',
                    '',
                    '**旁白**：a.',
                ].join('\n'),
            });
            expect(() => compile(orphanClue, { writeOutputs: false })).toThrow(
                /notes\/zh\.md:9: clue "c" is never unlocked by a mystery marker for mystery "a"/
            );

            const orphanAnswer = makeFixture({
                notesZh: [
                    '## mystery:a',
                    '',
                    'icon: moon',
                    '',
                    'title: T',
                    '',
                    'question: Q',
                    '',
                    'answer: A.',
                ].join('\n'),
                act1: [
                    '```unlock',
                    'mystery.a.open',
                    '```',
                    '',
                    '**旁白**：a.',
                ].join('\n'),
            });
            expect(() =>
                compile(orphanAnswer, { writeOutputs: false })
            ).toThrow(
                /answer of mystery "a" is never unlocked by a mystery\.a\.answer marker/
            );
        });

        it('rejects orphan mirror mysteries, clue overrides and undeclared mirror answers', () => {
            const zhNotes = [
                '## mystery:a',
                '',
                'icon: moon',
                '',
                'title: T',
                '',
                'question: Q',
                '',
                '- c: C.',
            ].join('\n');

            const orphanMystery = makeFixture({
                notesZh: zhNotes,
                notesEn: ['## mystery:b', '', 'title: B'].join('\n'),
                act1: [
                    '```unlock',
                    'mystery.a.c',
                    '```',
                    '',
                    '**旁白**：a.',
                ].join('\n'),
            });
            expect(() =>
                compile(orphanMystery, { writeOutputs: false })
            ).toThrow(/notes\/en\.md:1: orphan mystery "b"/);

            const orphanClue = makeFixture({
                notesZh: zhNotes,
                notesEn: ['## mystery:a', '', '- nope: N.'].join('\n'),
                act1: [
                    '```unlock',
                    'mystery.a.c',
                    '```',
                    '',
                    '**旁白**：a.',
                ].join('\n'),
            });
            expect(() => compile(orphanClue, { writeOutputs: false })).toThrow(
                /notes\/en\.md:3: orphan clue "nope" for mystery "a"/
            );

            const mirrorAnswer = makeFixture({
                notesZh: zhNotes,
                notesEn: ['## mystery:a', '', 'answer: A.'].join('\n'),
                act1: [
                    '```unlock',
                    'mystery.a.c',
                    '```',
                    '',
                    '**旁白**：a.',
                ].join('\n'),
            });
            expect(() =>
                compile(mirrorAnswer, { writeOutputs: false })
            ).toThrow(/notes\/en\.md:3: answer can only be declared in zh\.md/);
        });

        it('compiles mysteries and mystery events alongside character notes', () => {
            const rawDir = makeFixture({
                notesZh: [
                    '## li_jie',
                    '',
                    '- age: 十七歲',
                    '',
                    '## mystery:long_tunnel',
                    '',
                    'icon: hourglass',
                    '',
                    'title: 無盡隧道',
                    '',
                    'question: 為甚麼這段隧道沒有盡頭？',
                    '',
                    '- elapsed_time: 列車已在通常只需五分鐘的隧道內行駛了二十分鐘。',
                    '',
                    '- no_signal: 乘客的手機都無法傳送訊息。',
                ].join('\n'),
                notesEn: [
                    '## li_jie',
                    '',
                    'name: Li Jie',
                    '',
                    '- age: seventeen',
                    '',
                    '## mystery:long_tunnel',
                    '',
                    'title: The Endless Tunnel',
                    '',
                    'question: Why does this tunnel never end?',
                    '',
                    '- elapsed_time: Twenty minutes inside a tunnel that normally takes five.',
                ].join('\n'),
                notesJa: [
                    '## li_jie',
                    '',
                    'name: リー・ジエ',
                    '',
                    '## mystery:long_tunnel',
                    '',
                    'title: 終わらないトンネル',
                ].join('\n'),
                act1: [
                    '```unlock',
                    'li_jie.age',
                    '```',
                    '',
                    '**李杰**：我是李杰。',
                    '',
                    '```unlock',
                    'mystery.long_tunnel.elapsed_time',
                    '```',
                    '',
                    '**旁白**：一分鐘。',
                    '',
                    '```unlock',
                    'mystery.long_tunnel.no_signal',
                    '```',
                    '',
                    '**旁白**：兩分鐘。',
                ].join('\n'),
            });
            const notes = notesOf(compile(rawDir, { writeOutputs: false }));

            expect(notes.mysteries).toEqual([
                {
                    id: 'long_tunnel',
                    icon: 'hourglass',
                    title: {
                        zh: '無盡隧道',
                        en: 'The Endless Tunnel',
                        ja: '終わらないトンネル',
                    },
                    question: {
                        zh: '為甚麼這段隧道沒有盡頭？',
                        en: 'Why does this tunnel never end?',
                        ja: '為甚麼這段隧道沒有盡頭？',
                    },
                    clues: [
                        {
                            id: 'elapsed_time',
                            text: {
                                zh: '列車已在通常只需五分鐘的隧道內行駛了二十分鐘。',
                                en: 'Twenty minutes inside a tunnel that normally takes five.',
                                ja: '列車已在通常只需五分鐘的隧道內行駛了二十分鐘。',
                            },
                        },
                        {
                            id: 'no_signal',
                            text: {
                                zh: '乘客的手機都無法傳送訊息。',
                                en: '乘客的手機都無法傳送訊息。',
                                ja: '乘客的手機都無法傳送訊息。',
                            },
                        },
                    ],
                },
            ]);
            expect(notes.mysteryEvents).toEqual([
                {
                    sceneId: 'act1',
                    entryIndex: 1,
                    mysteryId: 'long_tunnel',
                    kind: 'clue',
                    clueId: 'elapsed_time',
                },
                {
                    sceneId: 'act1',
                    entryIndex: 2,
                    mysteryId: 'long_tunnel',
                    kind: 'clue',
                    clueId: 'no_signal',
                },
            ]);
            expect(notes.events.every(e => 'characterId' in e)).toBe(true);
            expect(notes.mysteryEvents.every(e => !('characterId' in e))).toBe(
                true
            );
        });

        it('falls back to zh per field when notes/en.md and notes/ja.md do not exist', () => {
            const rawDir = makeFixture({
                notesZh: [
                    '## mystery:long_tunnel',
                    '',
                    'icon: hourglass',
                    '',
                    'title: 無盡隧道',
                    '',
                    'question: 為甚麼這段隧道沒有盡頭？',
                    '',
                    '- elapsed_time: 列車已在隧道內行駛了二十分鐘。',
                ].join('\n'),
                act1: [
                    '```unlock',
                    'mystery.long_tunnel.elapsed_time',
                    '```',
                    '',
                    '**旁白**：一分鐘。',
                ].join('\n'),
            });
            const notes = notesOf(compile(rawDir, { writeOutputs: false }));

            // Every locale field equals the zh authored text: the compiler,
            // not the selector, fills the missing translations.
            expect(notes.mysteries).toEqual([
                {
                    id: 'long_tunnel',
                    icon: 'hourglass',
                    title: { zh: '無盡隧道', en: '無盡隧道', ja: '無盡隧道' },
                    question: {
                        zh: '為甚麼這段隧道沒有盡頭？',
                        en: '為甚麼這段隧道沒有盡頭？',
                        ja: '為甚麼這段隧道沒有盡頭？',
                    },
                    clues: [
                        {
                            id: 'elapsed_time',
                            text: {
                                zh: '列車已在隧道內行駛了二十分鐘。',
                                en: '列車已在隧道內行駛了二十分鐘。',
                                ja: '列車已在隧道內行駛了二十分鐘。',
                            },
                        },
                    ],
                },
            ]);
        });

        it('falls back per field, not per section, when en overrides only the title', () => {
            const rawDir = makeFixture({
                notesZh: [
                    '## mystery:long_tunnel',
                    '',
                    'icon: hourglass',
                    '',
                    'title: 無盡隧道',
                    '',
                    'question: 為甚麼這段隧道沒有盡頭？',
                    '',
                    '- elapsed_time: 列車已在隧道內行駛了二十分鐘。',
                ].join('\n'),
                notesEn: [
                    '## mystery:long_tunnel',
                    '',
                    'title: The Endless Tunnel',
                ].join('\n'),
                act1: [
                    '```unlock',
                    'mystery.long_tunnel.elapsed_time',
                    '```',
                    '',
                    '**旁白**：一分鐘。',
                ].join('\n'),
            });
            const notes = notesOf(compile(rawDir, { writeOutputs: false }));

            // The authored override wins for title only; question and clue
            // text still fall back to zh field by field (no notes/ja.md).
            expect(notes.mysteries[0].title).toEqual({
                zh: '無盡隧道',
                en: 'The Endless Tunnel',
                ja: '無盡隧道',
            });
            expect(notes.mysteries[0].question).toEqual({
                zh: '為甚麼這段隧道沒有盡頭？',
                en: '為甚麼這段隧道沒有盡頭？',
                ja: '為甚麼這段隧道沒有盡頭？',
            });
            expect(notes.mysteries[0].clues[0].text).toEqual({
                zh: '列車已在隧道內行駛了二十分鐘。',
                en: '列車已在隧道內行駛了二十分鐘。',
                ja: '列車已在隧道內行駛了二十分鐘。',
            });
        });

        it('compiles an authored answer and emits an answer event (solved-state fixture)', () => {
            const rawDir = makeFixture({
                notesZh: [
                    '## mystery:riddle',
                    '',
                    'icon: eclipse',
                    '',
                    'title: 謎題',
                    '',
                    'question: 謎底是什麼？',
                    '',
                    'answer: 原來如此。',
                    '',
                    '- hint: 第一條線索。',
                ].join('\n'),
                act1: [
                    '```unlock',
                    'mystery.riddle.hint',
                    '```',
                    '',
                    '**旁白**：第一句。',
                    '',
                    '```unlock',
                    'mystery.riddle.answer',
                    '```',
                    '',
                    '**旁白**：第二句。',
                ].join('\n'),
            });
            const notes = notesOf(compile(rawDir, { writeOutputs: false }));

            expect(notes.mysteries[0].answer).toEqual({
                zh: '原來如此。',
                en: '原來如此。',
                ja: '原來如此。',
            });
            expect(notes.mysteryEvents).toEqual([
                {
                    sceneId: 'act1',
                    entryIndex: 0,
                    mysteryId: 'riddle',
                    kind: 'clue',
                    clueId: 'hint',
                },
                {
                    sceneId: 'act1',
                    entryIndex: 1,
                    mysteryId: 'riddle',
                    kind: 'answer',
                },
            ]);
        });

        it('compiles an answer-only mystery and emits the answer event + localized answer (writes outputs)', () => {
            const rawDir = makeFixture({
                notesZh: [
                    '## mystery:riddle',
                    '',
                    'icon: eclipse',
                    '',
                    'title: 謎題',
                    '',
                    'question: 謎底是什麼？',
                    '',
                    'answer: 原來如此。',
                ].join('\n'),
                notesEn: [
                    '## mystery:riddle',
                    '',
                    'answer: So that is it.',
                ].join('\n'),
                notesJa: [
                    '## mystery:riddle',
                    '',
                    'answer: そういうことか。',
                ].join('\n'),
                act1: [
                    '```unlock',
                    'mystery.riddle.answer',
                    '```',
                    '',
                    '**旁白**：第二句。',
                ].join('\n'),
            });
            const notes = notesOf(compile(rawDir, { writeOutputs: true }));

            // The .answer marker is the story's only unlock event: no open,
            // no clue, and the mystery has no authored clues at all.
            expect(notes.mysteries).toEqual([
                {
                    id: 'riddle',
                    icon: 'eclipse',
                    title: {
                        zh: '謎題',
                        en: '謎題',
                        ja: '謎題',
                    },
                    question: {
                        zh: '謎底是什麼？',
                        en: '謎底是什麼？',
                        ja: '謎底是什麼？',
                    },
                    answer: {
                        zh: '原來如此。',
                        en: 'So that is it.',
                        ja: 'そういうことか。',
                    },
                    clues: [],
                },
            ]);
            expect(notes.mysteryEvents).toEqual([
                {
                    sceneId: 'act1',
                    entryIndex: 0,
                    mysteryId: 'riddle',
                    kind: 'answer',
                },
            ]);

            const emitted = readFileSync(
                join(rawDir, 'out', 'notes.ts'),
                'utf8'
            );
            expect(emitted).toContain('kind: "answer"');
            expect(emitted).toContain(
                'answer: { zh: "原來如此。", en: "So that is it.", ja: "そういうことか。" }'
            );
        });

        it('accepts clue-only and question-only mysteries without an explicit open', () => {
            const clueOnly = makeFixture({
                notesZh: [
                    '## mystery:a',
                    '',
                    'icon: moon',
                    '',
                    'title: T',
                    '',
                    'question: Q',
                    '',
                    '- c: C.',
                ].join('\n'),
                act1: [
                    '```unlock',
                    'mystery.a.c',
                    '```',
                    '',
                    '**旁白**：a.',
                ].join('\n'),
            });
            const clueNotes = notesOf(
                compile(clueOnly, { writeOutputs: false })
            );
            expect(clueNotes.mysteryEvents).toEqual([
                {
                    sceneId: 'act1',
                    entryIndex: 0,
                    mysteryId: 'a',
                    kind: 'clue',
                    clueId: 'c',
                },
            ]);

            const openOnly = makeFixture({
                notesZh: [
                    '## mystery:w',
                    '',
                    'icon: moon-star',
                    '',
                    'title: T',
                    '',
                    'question: Q',
                ].join('\n'),
                act1: [
                    '```unlock',
                    'mystery.w.open',
                    '```',
                    '',
                    '**旁白**：a.',
                ].join('\n'),
            });
            const openNotes = notesOf(
                compile(openOnly, { writeOutputs: false })
            );
            expect(openNotes.mysteries[0].clues).toEqual([]);
            expect(openNotes.mysteryEvents).toEqual([
                {
                    sceneId: 'act1',
                    entryIndex: 0,
                    mysteryId: 'w',
                    kind: 'open',
                },
            ]);
        });

        it('allows repeated mystery markers on alternative branches', () => {
            const rawDir = makeFixture({
                notesZh: [
                    '## mystery:a',
                    '',
                    'icon: moon',
                    '',
                    'title: T',
                    '',
                    'question: Q',
                    '',
                    '- c: C.',
                ].join('\n'),
                branches: {
                    a: [
                        '```unlock',
                        'mystery.a.c',
                        '```',
                        '',
                        '**旁白**：A.',
                    ].join('\n'),
                    b: [
                        '```unlock',
                        'mystery.a.c',
                        '```',
                        '',
                        '**旁白**：B.',
                    ].join('\n'),
                },
            });
            const notes = notesOf(compile(rawDir, { writeOutputs: false }));
            const clues = notes.mysteryEvents.filter(
                e => e.kind === 'clue' && e.clueId === 'c'
            );

            expect(clues).toHaveLength(2);
            expect(clues.map(e => e.sceneId).sort()).toEqual([
                'b1a_act3',
                'b1b_act3',
            ]);
        });
    });

    describe('emitted output', () => {
        it('keeps a fence out of dialogue and leaves generated dialogue, mirrors and flow unchanged', () => {
            const enAct1 = [
                '# Act One',
                '',
                '**Li Jie**: I am Li Jie.',
                '',
                '**Li Jie**: Again.',
                '',
                '**Short-haired girl**: She spoke.',
            ].join('\n');
            const plain = makeFixture({
                notesZh: ['## li_jie'].join('\n'),
                enAct1,
            });
            const fenced = makeFixture({
                notesZh: ['## li_jie'].join('\n'),
                enAct1,
                act1: [
                    '```unlock',
                    'li_jie.met',
                    '```',
                    '',
                    '**李杰**：我是李杰。',
                    '',
                    '**李杰**：再說一次。',
                    '',
                    '**短髮少女**：她說話了。',
                ].join('\n'),
            });

            const plainStory = compile(plain, {
                writeOutputs: true,
                outName: 'out-plain',
            });
            const fencedStory = compile(fenced, {
                writeOutputs: true,
                outName: 'out-fenced',
            });

            expect(fencedStory.scenes[0].entries[0].dialogue).toBe(
                '我是李杰。'
            );
            expect(fencedStory.scenes[0].entries).toHaveLength(3);
            expect(fencedStory.mirrors?.en?.[0].entries).toHaveLength(3);

            for (const file of [
                join('scenes', 'act1.ts'),
                join('scenes', 'act2.ts'),
                'dialogue.zh.ts',
                'dialogue.en.ts',
                'flow.ts',
                'characters.ts',
            ]) {
                expect(
                    readFileSync(join(fenced, 'out-fenced', file), 'utf8')
                ).toBe(readFileSync(join(plain, 'out-plain', file), 'utf8'));
            }
            expect(plainStory.scenes[0].entries).toHaveLength(3);
        });

        it('emits compact notes without source paths', () => {
            const rawDir = makeFixture({
                notesZh: ['## li_jie', '', '- age: 十七歲'].join('\n'),
                act1: [
                    '```unlock',
                    'li_jie.age',
                    '```',
                    '',
                    '**李杰**：我是李杰。',
                    '',
                    '**李杰**：再說一次。',
                    '',
                    '**短髮少女**：她說話了。',
                ].join('\n'),
                act2: ['# 第二幕', '', '**李杰**：另一幕。'].join('\n'),
            });
            compile(rawDir, { writeOutputs: true });
            const emitted = readFileSync(
                join(rawDir, 'out', 'notes.ts'),
                'utf8'
            );

            expect(emitted).toContain('export const fixtureStoryNotes');
            expect(emitted).toContain('import type { StoryNotes }');
            expect(emitted).toContain('kind: "speech"');
            expect(emitted).toContain('sceneId: "act1"');
            expect((emitted.match(/kind: "speech"/g) ?? []).length).toBe(2);
            expect(emitted).not.toContain('sourcePath');
            expect(emitted).not.toContain('act1.md');
        });

        it('emits compact mystery notes without source paths', () => {
            const rawDir = makeFixture({
                notesZh: [
                    '## mystery:a',
                    '',
                    'icon: moon',
                    '',
                    'title: T',
                    '',
                    'question: Q',
                    '',
                    '- c: C.',
                ].join('\n'),
                act1: [
                    '```unlock',
                    'mystery.a.c',
                    '```',
                    '',
                    '**旁白**：a.',
                ].join('\n'),
            });
            compile(rawDir, { writeOutputs: true });
            const emitted = readFileSync(
                join(rawDir, 'out', 'notes.ts'),
                'utf8'
            );

            expect(emitted).toContain('mysteries: [');
            expect(emitted).toContain('mysteryEvents: [');
            expect(emitted).toContain('icon: "moon"');
            expect(emitted).toContain('mysteryId: "a"');
            expect(emitted).toContain('clueId: "c"');
            expect(emitted).not.toContain('sourcePath');
            expect(emitted).not.toContain('act1.md');
        });

        it('emits an empty notes payload when the story has no notes source', () => {
            const rawDir = makeFixture();
            const story = compile(rawDir, { writeOutputs: true });

            expect(story.notes).toBeUndefined();
            const emitted = readFileSync(
                join(rawDir, 'out', 'notes.ts'),
                'utf8'
            );
            expect(emitted).toContain('export const fixtureStoryNotes');
            expect(emitted).toContain('characters: []');
            expect(emitted).toContain('events: []');
        });
    });
});

describe('compiled endings', () => {
    const endingZh = (id: string, title: string, summary?: string) =>
        [
            `## ending:${id}`,
            '',
            `title: ${title}`,
            ...(summary !== undefined ? ['', `summary: ${summary}`] : []),
        ].join('\n');

    it('returns an empty ending list for a story without notes files', () => {
        const story = compile(makeFixture(), { writeOutputs: false });
        expect(story.endings).toEqual([]);
    });

    it('keeps notes absent for an ending-only zh notes file while compiling endings', () => {
        const rawDir = makeFixture({
            notesZh: endingZh('act2', '終焉'),
        });
        const story = compile(rawDir, { writeOutputs: false });

        expect(story.notes).toBeUndefined();
        expect(story.endings).toEqual([
            {
                id: 'act2',
                title: { zh: '終焉', en: '終焉', ja: '終焉' },
            },
        ]);
    });

    it('falls back per field and keeps the zh section order', () => {
        const rawDir = makeFixture({
            branches: {
                a: ['# A', '', '**旁白**：A。'].join('\n'),
                b: ['# B', '', '**旁白**：B。'].join('\n'),
            },
            notesZh: [
                endingZh('b1b_act3', '第二', '摘要二'),
                '',
                endingZh('b1a_act3', '第一', '摘要一'),
            ].join('\n'),
            notesEn: [
                endingZh('b1a_act3', 'First'),
                '',
                endingZh('b1b_act3', 'Second', 'Summary two'),
            ].join('\n'),
            notesJa: endingZh('b1a_act3', '最初', '要約一'),
        });
        const story = compile(rawDir, { writeOutputs: false });

        expect(story.endings).toEqual([
            {
                id: 'b1b_act3',
                title: { zh: '第二', en: 'Second', ja: '第二' },
                summary: { zh: '摘要二', en: 'Summary two', ja: '摘要二' },
            },
            {
                id: 'b1a_act3',
                title: { zh: '第一', en: 'First', ja: '最初' },
                summary: { zh: '摘要一', en: '摘要一', ja: '要約一' },
            },
        ]);
        expect(story.notes).toBeUndefined();
    });

    it('rejects a non-terminal ending scene id', () => {
        const rawDir = makeFixture({
            notesZh: endingZh('act1', '不是結局'),
        });
        expect(() => compile(rawDir, { writeOutputs: false })).toThrow(
            /notes\/zh\.md:1: ending "act1" is not a terminal scene/
        );
    });

    it('rejects an unknown ending scene id', () => {
        const rawDir = makeFixture({
            notesZh: endingZh('nope', '未知'),
        });
        expect(() => compile(rawDir, { writeOutputs: false })).toThrow(
            /notes\/zh\.md:1: ending "nope" is not a terminal scene/
        );
    });

    it('requires a zh title for every ending', () => {
        const rawDir = makeFixture({
            notesZh: ['## ending:act2', '', 'summary: 一句。'].join('\n'),
        });
        expect(() => compile(rawDir, { writeOutputs: false })).toThrow(
            /notes\/zh\.md:1: ending "act2" needs a "title:" line/
        );
    });

    it('rejects orphan mirror ending sections', () => {
        const enDir = makeFixture({
            notesZh: endingZh('act2', '終焉'),
            notesEn: endingZh('other', 'Other'),
        });
        expect(() => compile(enDir, { writeOutputs: false })).toThrow(
            /notes\/en\.md:1: orphan ending "other"; add it to notes\/zh\.md first/
        );

        const jaDir = makeFixture({
            notesZh: endingZh('act2', '終焉'),
            notesJa: endingZh('other', '別'),
        });
        expect(() => compile(jaDir, { writeOutputs: false })).toThrow(
            /notes\/ja\.md:1: orphan ending "other"; add it to notes\/zh\.md first/
        );
    });

    it('rejects a mirror-only ending summary', () => {
        const enDir = makeFixture({
            notesZh: endingZh('act2', '終焉'),
            notesEn: ['## ending:act2', '', 'summary: A summary.'].join('\n'),
        });
        expect(() => compile(enDir, { writeOutputs: false })).toThrow(
            /notes\/en\.md:3: summary can only be declared in zh\.md/
        );

        const jaDir = makeFixture({
            notesZh: endingZh('act2', '終焉'),
            notesJa: ['## ending:act2', '', 'summary: 要約。'].join('\n'),
        });
        expect(() => compile(jaDir, { writeOutputs: false })).toThrow(
            /notes\/ja\.md:3: summary can only be declared in zh\.md/
        );
    });

    it('still rejects orphan mirror characters on an ending-only story', () => {
        const rawDir = makeFixture({
            notesZh: endingZh('act2', '終焉'),
            notesEn: '## emi',
        });
        expect(() => compile(rawDir, { writeOutputs: false })).toThrow(
            /notes\/en\.md:1: orphan character "emi"/
        );
    });

    it('still rejects orphan mirror mysteries on an ending-only story', () => {
        const rawDir = makeFixture({
            notesZh: endingZh('act2', '終焉'),
            notesEn: '## mystery:b',
        });
        expect(() => compile(rawDir, { writeOutputs: false })).toThrow(
            /notes\/en\.md:1: orphan mystery "b"/
        );
    });

    it('still rejects unlock markers on an ending-only story', () => {
        const rawDir = makeFixture({
            notesZh: endingZh('act2', '終焉'),
            act1: [
                '```unlock',
                'li_jie.age',
                '```',
                '',
                '**李杰**：我是李杰。',
            ].join('\n'),
        });
        expect(() => compile(rawDir, { writeOutputs: false })).toThrow(
            /act1\.md:1: unlock target "li_jie\.age" at entry 1 references character "li_jie" with no notes section/
        );
    });
});
