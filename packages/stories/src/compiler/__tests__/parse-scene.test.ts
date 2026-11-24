import { describe, it, expect } from 'vitest';
import { parseScene } from '../parse-scene';

const resolve = (name: string) =>
    name === '旁白'
        ? { id: 'narrator', displayName: '旁白' }
        : name === '李杰'
          ? { id: 'li_jie', displayName: '李杰' }
          : undefined;

describe('parseScene', () => {
    it('extracts title and entries, keeping parentheticals verbatim', () => {
        const md = [
            '# 第一幕：月台',
            '',
            '**旁白**：深夜的月台。',
            '',
            '**李杰**：(內心)又是一個夜晚。',
        ].join('\n');
        const result = parseScene(md, resolve, 'act1.md');
        expect(result.title).toBe('第一幕：月台');
        expect(result.entries).toEqual([
            {
                characterId: 'narrator',
                displayName: '旁白',
                dialogue: '深夜的月台。',
            },
            {
                characterId: 'li_jie',
                displayName: '李杰',
                dialogue: '(內心)又是一個夜晚。',
            },
        ]);
    });

    it('accepts a half-width colon', () => {
        const result = parseScene('**旁白**:hello', resolve, 'x.md');
        expect(result.entries[0]).toEqual({
            characterId: 'narrator',
            displayName: '旁白',
            dialogue: 'hello',
        });
    });

    it('skips --- horizontal-rule separators', () => {
        const md = ['**旁白**：a', '', '---', '', '**李杰**：b'].join('\n');
        const result = parseScene(md, resolve, 'x.md');
        expect(result.entries.map(e => e.dialogue)).toEqual(['a', 'b']);
    });

    it('throws on an unknown character', () => {
        expect(() => parseScene('**陌生人**：hi', resolve, 'x.md')).toThrow(
            /unknown character/
        );
    });

    it('throws on a non-header paragraph', () => {
        expect(() => parseScene('just some prose', resolve, 'x.md')).toThrow(
            /unrecognized paragraph/
        );
    });

    it('renders non-header paragraphs as narration when a defaultSpeaker is given', () => {
        const narrator = { id: 'narrator', displayName: '旁白' };
        const md = [
            '**<完>**',
            '',
            'plain forum prose',
            '',
            '**李杰**：hi',
        ].join('\n');
        const result = parseScene(md, resolve, 'x.md', narrator);
        expect(result.entries).toEqual([
            {
                characterId: 'narrator',
                displayName: '旁白',
                dialogue: '<完>',
            },
            {
                characterId: 'narrator',
                displayName: '旁白',
                dialogue: 'plain forum prose',
            },
            {
                characterId: 'li_jie',
                displayName: '李杰',
                dialogue: 'hi',
            },
        ]);
    });

    it('parses ```bg blocks and sets backgroundId on the next entry', () => {
        const md = [
            '**旁白**：第一段。',
            '',
            '```bg',
            '_root/act1_platform',
            '```',
            '',
            '**李杰**：第二段。',
        ].join('\n');
        const result = parseScene(md, resolve, 'act1.md');
        expect(result.entries[0].backgroundId).toBeUndefined();
        expect(result.entries[1].backgroundId).toBe('_root/act1_platform');
    });

    it('sets backgroundId only on the entry the cue precedes', () => {
        const md = [
            '```bg',
            '_root/act1_platform',
            '```',
            '',
            '**旁白**：第一段。',
            '',
            '**李杰**：第二段。',
            '',
            '**旁白**：第三段。',
        ].join('\n');
        const result = parseScene(md, resolve, 'act1.md');
        expect(result.entries[0].backgroundId).toBe('_root/act1_platform');
        expect(result.entries[1].backgroundId).toBeUndefined();
        expect(result.entries[2].backgroundId).toBeUndefined();
    });

    it('handles multiple bg cues in one scene, on narration and dialogue', () => {
        const md = [
            '```bg',
            'branch_1a/b1a_act4_gate',
            '```',
            '',
            '**旁白**：a',
            '',
            '```bg',
            '_root/act1_s1',
            '```',
            '',
            '**李杰**：b',
        ].join('\n');
        const result = parseScene(md, resolve, 'act4.md');
        expect(result.entries[0].backgroundId).toBe('branch_1a/b1a_act4_gate');
        expect(result.entries[1].backgroundId).toBe('_root/act1_s1');
    });

    it('rejects a bg block that holds a prompt or a reuse line', () => {
        const block = (body: string) =>
            ['```bg', body, '```', '', '**旁白**：a'].join('\n');
        for (const body of [
            '月台夜景，冷色調',
            'a long prompt about a platform at night',
            'reuse _root/act1_s0',
            'line one\nline two',
            '_root/act1 s0',
            '/leading_slash',
            'trailing/',
            'double//slash',
        ]) {
            expect(() => parseScene(block(body), resolve, 'a.md')).toThrow(
                /a bg block holds one background id.*docs\/backgrounds/
            );
        }
        expect(() => parseScene(block(''), resolve, 'a.md')).toThrow(
            /invalid bg block; expected ```bg followed by one background id/
        );
    });

    it('rejects a fence name on a bg block', () => {
        const md = [
            '```bg platform_students',
            '_root/act1_platform_students',
            '```',
            '',
            '**旁白**：a',
        ].join('\n');
        expect(() => parseScene(md, resolve, 'a.md')).toThrow(
            /takes no fence name \("bg platform_students"\).*docs\/backgrounds/
        );
    });

    it('rejects a malformed bg fence instead of emitting it as narration', () => {
        const narrator = { id: 'narrator', displayName: '旁白' };
        const md = [
            '```bg platform students',
            'x',
            '```',
            '',
            '**旁白**：a',
        ].join('\n');
        expect(() => parseScene(md, resolve, 'a.md', narrator)).toThrow(
            /invalid bg block/
        );
        const typo = ['```bgvisual', 'x', '```', '', '**旁白**：a'].join('\n');
        expect(() => parseScene(typo, resolve, 'a.md', narrator)).toThrow(
            /invalid bg block/
        );
    });

    it('rejects a second bg block before the first is consumed', () => {
        const md = [
            '```bg',
            'a',
            '```',
            '',
            '```bg',
            'b',
            '```',
            '',
            '**旁白**：x',
        ].join('\n');
        expect(() => parseScene(md, resolve, 'a.md')).toThrow(
            /pending bg was not consumed/
        );
        const trailing = ['**旁白**：x', '', '```bg', 'a', '```'].join('\n');
        expect(() => parseScene(trailing, resolve, 'a.md')).toThrow(
            /unconsumed bg block at end of scene/
        );
    });

    it('parses [expression] override tag after speaker name', () => {
        const result = parseScene(
            '**李杰** [angry]：妳做什麼！',
            resolve,
            'x.md'
        );
        expect(result.entries[0].expressionKey).toBe('angry');
        expect(result.entries[0].dialogue).toBe('妳做什麼！');
    });

    it('works without expression tag (backward compatible)', () => {
        const result = parseScene('**李杰**：hello', resolve, 'x.md');
        expect(result.entries[0].expressionKey).toBeUndefined();
    });

    it('combines bg block and expression tag', () => {
        const md = [
            '```bg',
            '_root/act1_platform',
            '```',
            '',
            '**李杰** [scared]：这是什麼？',
        ].join('\n');
        const result = parseScene(md, resolve, 'x.md');
        expect(result.entries[0].backgroundId).toBe('_root/act1_platform');
        expect(result.entries[0].expressionKey).toBe('scared');
    });

    it('applies sfx to exactly the next dialogue entry', () => {
        const md = [
            '```sfx',
            'door-open',
            '```',
            '',
            '**旁白**：第一段。',
            '',
            '**旁白**：第二段。',
        ].join('\n');

        const result = parseScene(md, resolve, 'act1.md');

        expect(result.entries[0].sfx).toBe('door-open');
        expect(result.entries[1].sfx).toBeUndefined();
    });

    it('applies pending bg and sfx to the same next entry', () => {
        const md = [
            '```bg',
            '_root/act1_platform_night',
            '```',
            '',
            '```sfx',
            'notification-beep',
            '```',
            '',
            '**李杰**：手機亮了。',
        ].join('\n');

        const result = parseScene(md, resolve, 'act1.md');

        expect(result.entries[0]).toMatchObject({
            backgroundId: '_root/act1_platform_night',
            sfx: 'notification-beep',
        });
    });

    it('consumes sfx on default-speaker narration', () => {
        const narrator = { id: 'narrator', displayName: '旁白' };
        const md = ['```sfx', 'impact', '```', '', '腳落在地板上。'].join('\n');

        const result = parseScene(md, resolve, 'act1.md', narrator);

        expect(result.entries[0]).toMatchObject({
            characterId: 'narrator',
            dialogue: '腳落在地板上。',
            sfx: 'impact',
        });
    });

    it('applies BGM start, change, and stop to the next dialogue entry', () => {
        const narrator = { id: 'narrator', displayName: '旁白' };
        const markdown = `# Scene

\`\`\`bgm
dawn-apartment
\`\`\`

**旁白**：First.

\`\`\`bgm
tension-pulse
\`\`\`

**旁白**：Second.

\`\`\`bgm
stop
\`\`\`

**旁白**：Third.

**旁白**：Fourth.`;

        const result = parseScene(markdown, resolve, 'fixture.md', narrator);

        expect(result.entries).toHaveLength(4);
        expect(result.entries[0]).toEqual({
            characterId: 'narrator',
            displayName: '旁白',
            dialogue: 'First.',
            bgm: 'dawn-apartment',
        });
        expect(result.entries[1]).toEqual({
            characterId: 'narrator',
            displayName: '旁白',
            dialogue: 'Second.',
            bgm: 'tension-pulse',
        });
        expect(result.entries[2]).toEqual({
            characterId: 'narrator',
            displayName: '旁白',
            dialogue: 'Third.',
            bgm: null,
        });
        expect(result.entries[3]).toEqual({
            characterId: 'narrator',
            displayName: '旁白',
            dialogue: 'Fourth.',
        });
        expect(result.entries[3]).not.toHaveProperty('bgm');
    });

    it('applies pending bg, sfx, and BGM to the same next entry', () => {
        const md = [
            '```bg',
            '_root/act1_platform_night',
            '```',
            '',
            '```sfx',
            'notification-beep',
            '```',
            '',
            '```bgm',
            'tension-pulse',
            '```',
            '',
            '**李杰**：手機亮了。',
        ].join('\n');

        const result = parseScene(md, resolve, 'act1.md');

        expect(result.entries[0]).toMatchObject({
            backgroundId: '_root/act1_platform_night',
            sfx: 'notification-beep',
            bgm: 'tension-pulse',
        });
    });

    it('accepts an unknown but syntactically valid SFX key', () => {
        const result = parseScene(
            ['```sfx', 'new-door-cue', '```', '', '**旁白**：Door.'].join('\n'),
            resolve,
            'fixture.md'
        );
        expect(result.entries[0].sfx).toBe('new-door-cue');
    });

    it('accepts an unknown but syntactically valid BGM key', () => {
        const result = parseScene(
            ['```bgm', 'new-music-cue', '```', '', '**旁白**：Music.'].join(
                '\n'
            ),
            resolve,
            'fixture.md'
        );
        expect(result.entries[0].bgm).toBe('new-music-cue');
    });

    it.each([
        ['empty', ['```bgm', '', '```'].join('\n'), /invalid bgm block/],
        [
            'capitalized',
            ['```bgm', 'Dawn-Apartment', '```'].join('\n'),
            /invalid bgm block/,
        ],
        [
            'multi-token',
            ['```bgm', 'dawn apartment', '```'].join('\n'),
            /invalid bgm block/,
        ],
    ])('rejects %s BGM blocks', (_label, block, error) => {
        const md = [block, '', '**旁白**：hello'].join('\n');
        expect(() => parseScene(md, resolve, 'act1.md')).toThrow(error);
    });

    it('rejects a second BGM block while one is pending', () => {
        const md = [
            '```bgm',
            'dawn-apartment',
            '```',
            '',
            '```bgm',
            'tension-pulse',
            '```',
            '',
            '**旁白**：hello',
        ].join('\n');

        expect(() => parseScene(md, resolve, 'act1.md')).toThrow(
            /pending bgm/i
        );
    });

    it('rejects an unconsumed BGM block at EOF', () => {
        const md = [
            '**旁白**：hello',
            '',
            '```bgm',
            'dawn-apartment',
            '```',
        ].join('\n');

        expect(() => parseScene(md, resolve, 'act1.md')).toThrow(
            /unconsumed bgm/i
        );
    });

    it.each([
        ['empty', ['```sfx', '', '```'].join('\n')],
        ['multi-token', ['```sfx', 'door open', '```'].join('\n')],
        ['capitalized', ['```sfx', 'Door-Open', '```'].join('\n')],
    ])('rejects %s sfx blocks', (_label, block) => {
        const md = [block, '', '**旁白**：hello'].join('\n');
        expect(() => parseScene(md, resolve, 'act1.md')).toThrow(/sfx/i);
    });

    it('rejects a second sfx block while one is pending', () => {
        const md = [
            '```sfx',
            'door-open',
            '```',
            '',
            '```sfx',
            'impact',
            '```',
            '',
            '**旁白**：hello',
        ].join('\n');

        expect(() => parseScene(md, resolve, 'act1.md')).toThrow(
            /pending sfx/i
        );
    });

    it('rejects an unconsumed sfx block at EOF', () => {
        const md = ['**旁白**：hello', '', '```sfx', 'door-open', '```'].join(
            '\n'
        );

        expect(() => parseScene(md, resolve, 'act1.md')).toThrow(
            /unconsumed sfx/i
        );
    });
});

describe('parseScene unlock fences', () => {
    it('attaches one pending unlock target to the next entry without adding an entry', () => {
        const md = [
            '**旁白**：a',
            '',
            '```unlock',
            'li_jie.age',
            '```',
            '',
            '**李杰**：b',
            '',
            '**李杰**：c',
        ].join('\n');
        const result = parseScene(md, resolve, 'act1.md');

        expect(result.entries).toEqual([
            { characterId: 'narrator', displayName: '旁白', dialogue: 'a' },
            {
                characterId: 'li_jie',
                displayName: '李杰',
                dialogue: 'b',
                unlocks: [
                    {
                        characterId: 'li_jie',
                        kind: 'fact',
                        factId: 'age',
                        line: 3,
                    },
                ],
            },
            { characterId: 'li_jie', displayName: '李杰', dialogue: 'c' },
        ]);
        expect(result.entries.map(e => e.dialogue)).toEqual(['a', 'b', 'c']);
        expect(
            JSON.stringify(result.entries.map(e => e.dialogue))
        ).not.toContain('unlock');
    });

    it('accepts met and name targets plus several pending blocks before one entry', () => {
        const md = [
            '```unlock',
            'emi.met',
            '```',
            '',
            '```unlock',
            'emi.name',
            '```',
            '',
            '```unlock',
            'emi.age',
            '```',
            '',
            '**旁白**：a',
        ].join('\n');
        const result = parseScene(md, resolve, 'act1.md');

        expect(result.entries).toHaveLength(1);
        expect(result.entries[0].unlocks).toEqual([
            { characterId: 'emi', kind: 'met', line: 1 },
            { characterId: 'emi', kind: 'name', line: 5 },
            { characterId: 'emi', kind: 'fact', factId: 'age', line: 9 },
        ]);
    });

    it('keeps pending unlocks across titles and horizontal rules', () => {
        const md = [
            '```unlock',
            'emi.met',
            '```',
            '',
            '# 第一幕',
            '',
            '---',
            '',
            '**旁白**：a',
        ].join('\n');
        const result = parseScene(md, resolve, 'act1.md');

        expect(result.title).toBe('第一幕');
        expect(result.entries[0].unlocks).toEqual([
            { characterId: 'emi', kind: 'met', line: 1 },
        ]);
    });

    it('attaches pending unlocks to narration entries', () => {
        const narrator = { id: 'narrator', displayName: '旁白' };
        const md = [
            '```unlock',
            'emi.met',
            '```',
            '',
            'plain narration',
            '',
            '**李杰**：b',
        ].join('\n');
        const result = parseScene(md, resolve, 'act1.md', narrator);

        expect(result.entries[0]).toMatchObject({
            characterId: 'narrator',
            dialogue: 'plain narration',
            unlocks: [{ characterId: 'emi', kind: 'met' }],
        });
    });

    it('rejects malformed, empty and multi-target unlock blocks', () => {
        const scene = (body: string) =>
            ['```unlock', body, '```', '', '**旁白**：a'].join('\n');

        expect(() => parseScene(scene('li_jie'), resolve, 'act1.md')).toThrow(
            /malformed unlock target/
        );
        expect(() =>
            parseScene(scene('li_jie.age extra'), resolve, 'act1.md')
        ).toThrow(/malformed unlock target/);
        expect(() => parseScene(scene(''), resolve, 'act1.md')).toThrow(
            /malformed unlock/
        );
        expect(() =>
            parseScene(scene('li_jie.age\nemi.met'), resolve, 'act1.md')
        ).toThrow(/malformed unlock/);
        expect(() =>
            parseScene(
                ['```unlock li_jie.age', '```', '', '**旁白**：a'].join('\n'),
                resolve,
                'act1.md'
            )
        ).toThrow(/malformed unlock/);
    });

    it('rejects an unlock fence sharing a paragraph with preceding dialogue', () => {
        const md = ['**李杰**：前一句', '```unlock', 'li_jie.name', '```'].join(
            '\n'
        );

        expect(() => parseScene(md, resolve, 'act1.md')).toThrow(
            /act1\.md:2: malformed unlock block; expected .*blank-line-separated/
        );
    });

    it('rejects an unlock fence sharing a paragraph with a title', () => {
        const md = [
            '# 第一幕',
            '```unlock',
            'li_jie.name',
            '```',
            '',
            '**旁白**：a',
        ].join('\n');

        expect(() => parseScene(md, resolve, 'act1.md')).toThrow(
            /act1\.md:2: malformed unlock block; expected .*blank-line-separated/
        );
    });

    it('rejects a folded fence indented with Unicode whitespace after a title', () => {
        // U+3000 indentation: \s used to see it, [ \t] does not — a round-2
        // regression that let the title branch swallow the whole block.
        const md = [
            '# 第一幕',
            '　```unlock',
            'li_jie.name',
            '```',
            '',
            '**旁白**：a',
        ].join('\n');

        expect(() => parseScene(md, resolve, 'act1.md')).toThrow(
            /act1\.md:2: malformed unlock block; expected .*blank-line-separated/
        );
    });

    it('accepts a valid fence whose opening line ends in Unicode whitespace', () => {
        const md = [
            '```unlock　',
            'mystery.long_tunnel.open',
            '```',
            '',
            '**旁白**：a',
        ].join('\n');
        const result = parseScene(md, resolve, 'act1.md');
        expect(result.entries[0].unlocks).toEqual([
            { mysteryId: 'long_tunnel', kind: 'open', line: 1 },
        ]);
    });

    it('rejects a folded fence indented with a Unicode line separator after a title', () => {
        // U+2028/U+2029 are line terminators, never padding: /m's ^ still
        // anchors right after them, so the fence is found on its own line.
        for (const indent of ['\u2028', '\u2029']) {
            const md = [
                '# 第一幕',
                indent + '```unlock',
                'li_jie.name',
                '```',
                '',
                '**旁白**：a',
            ].join('\n');

            expect(() => parseScene(md, resolve, 'act1.md')).toThrow(
                /act1\.md:2: malformed unlock block; expected .*blank-line-separated/
            );
        }
    });

    it('rejects a fence whose opening line ends in a carriage return before the newline', () => {
        // CRLF normalization only rewrites \r\n pairs, so an opening line
        // ending "\r \n" keeps its CR — a line terminator, which must never
        // count as padding (a trailing U+3000 still parses; see above).
        const md = [
            '```unlock\r ',
            'li_jie.met',
            '```',
            '',
            '**旁白**：a',
        ].join('\n');

        expect(() => parseScene(md, resolve, 'act1.md')).toThrow(
            /act1\.md:1: malformed unlock block; expected .*blank-line-separated/
        );
    });

    it('rejects a fence whose opening line ends in a bare Unicode line separator', () => {
        // U+2028/U+2029 terminate the opening line; padding must stop there
        // instead of consuming them and accepting the block.
        for (const eol of ['\u2028', '\u2029']) {
            const md = [
                '```unlock' + eol,
                'li_jie.met',
                '```',
                '',
                '**旁白**：a',
            ].join('\n');

            expect(() => parseScene(md, resolve, 'act1.md')).toThrow(
                /act1\.md:1: malformed unlock block; expected .*blank-line-separated/
            );
        }
    });

    it('reports the true fence line past leading blanks and inside a folded paragraph', () => {
        // The block's raw text starts with a blank line that trim() strips:
        // the fence is on line 2, not the block's saved first line.
        const blankLead = [
            '',
            '```unlock',
            'mystery.tunnel.extra.age',
            '```',
        ].join('\n');
        expect(() => parseScene(blankLead, resolve, 'act1.md')).toThrow(
            /act1\.md:2: malformed unlock target "mystery\.tunnel\.extra\.age"/
        );

        // A fence folded into a multi-line paragraph is reported on the
        // fence's own line, not the paragraph's first line.
        const folded = [
            '**旁白**：a',
            '接續上一句。',
            '```unlock',
            'li_jie.met',
            '```',
        ].join('\n');
        expect(() => parseScene(folded, resolve, 'act1.md')).toThrow(
            /act1\.md:3: malformed unlock block; expected .*blank-line-separated/
        );

        // The same adjustment applies to a valid block, so the IR target
        // carries the fence's own line.
        const result = parseScene(
            ['', '```unlock', 'li_jie.met', '```', '', '**旁白**：b'].join(
                '\n'
            ),
            resolve,
            'act1.md'
        );
        expect(result.entries[0].unlocks).toEqual([
            { characterId: 'li_jie', kind: 'met', line: 2 },
        ]);
    });

    it('rejects adjacent unlock fences regardless of position or target validity', () => {
        for (const target of ['li_jie.name', 'nobody.met', 'li_jie.age']) {
            for (const md of [
                // Immediately after a dialogue paragraph.
                ['**李杰**：前一句', '```unlock', target, '```'].join('\n'),
                // Immediately after a title.
                ['# 第一幕', '```unlock', target, '```'].join('\n'),
                // Immediately before the entry it would otherwise unlock.
                ['```unlock', target, '```', '**李杰**：後一句'].join('\n'),
                // Indented inside a dialogue paragraph.
                ['**李杰**：前一句', '  ```unlock', target, '```'].join('\n'),
            ]) {
                expect(() => parseScene(md, resolve, 'act1.md')).toThrow(
                    /act1\.md:\d+: malformed unlock block; expected .*blank-line-separated/
                );
            }
        }
    });

    it('accepts a blank-line-separated fence after a title', () => {
        const md = [
            '# 第一幕',
            '',
            '```unlock',
            'li_jie.name',
            '```',
            '',
            '**李杰**：a',
        ].join('\n');
        const result = parseScene(md, resolve, 'act1.md');

        expect(result.title).toBe('第一幕');
        expect(result.entries[0].unlocks).toEqual([
            { characterId: 'li_jie', kind: 'name', line: 3 },
        ]);
    });

    it('rejects a dangling unlock block at end of scene', () => {
        const md = ['**旁白**：a', '', '```unlock', 'li_jie.age', '```'].join(
            '\n'
        );
        expect(() => parseScene(md, resolve, 'act1.md')).toThrow(
            /act1\.md:3: unconsumed unlock "li_jie\.age" at end of scene/
        );
    });

    it('reports the fence line in the malformed-target error', () => {
        const md = [
            '**旁白**：a',
            '',
            '',
            '```unlock',
            'mystery.tunnel.extra.age',
            '```',
            '',
            '**旁白**：b',
        ].join('\n');

        expect(() => parseScene(md, resolve, 'act1.md')).toThrow(
            /act1\.md:4: malformed unlock target "mystery\.tunnel\.extra\.age"/
        );
    });

    it('attaches mystery unlock targets to the next entry', () => {
        const md = [
            '```unlock',
            'mystery.long_tunnel.open',
            '```',
            '',
            '```unlock',
            'mystery.long_tunnel.elapsed_time',
            '```',
            '',
            '```unlock',
            'mystery.long_tunnel.answer',
            '```',
            '',
            '**旁白**：a',
        ].join('\n');
        const result = parseScene(md, resolve, 'act1.md');

        expect(result.entries).toHaveLength(1);
        expect(result.entries[0].unlocks).toEqual([
            { mysteryId: 'long_tunnel', kind: 'open', line: 1 },
            {
                mysteryId: 'long_tunnel',
                kind: 'clue',
                clueId: 'elapsed_time',
                line: 5,
            },
            { mysteryId: 'long_tunnel', kind: 'answer', line: 9 },
        ]);
    });

    it('rejects malformed mystery targets without touching two-segment parsing', () => {
        const scene = (body: string) =>
            ['```unlock', body, '```', '', '**旁白**：a'].join('\n');

        for (const body of [
            'mystery.long_tunnel.extra.age',
            'mystery.',
            'mystery.long_tunnel.',
        ]) {
            expect(() => parseScene(scene(body), resolve, 'act1.md')).toThrow(
                /malformed unlock target/
            );
        }
    });

    it('names the mystery target in the dangling end-of-scene unlock error', () => {
        const md = [
            '**旁白**：a',
            '',
            '```unlock',
            'mystery.long_tunnel.elapsed_time',
            '```',
        ].join('\n');
        expect(() => parseScene(md, resolve, 'act1.md')).toThrow(
            /act1\.md:3: unconsumed unlock "mystery\.long_tunnel\.elapsed_time" at end of scene/
        );
    });
});
