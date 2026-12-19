import { describe, expect, it } from 'vitest';
import { parseNotesMarkdown } from '../parse-notes';

describe('parseNotesMarkdown', () => {
    it('parses character sections, structural flags and fact lines', () => {
        const parsed = parseNotesMarkdown(
            [
                '## li_jie',
                '',
                'hidden: true',
                '',
                '- age: 十七歲',
                '- secret: 其實是班長',
                '',
                '## emi',
                '',
                'known-as: 文靜少女',
                '',
                '- height: 很高',
            ].join('\n'),
            'notes/zh.md',
            'zh'
        );

        expect(parsed.characters).toMatchObject([
            {
                id: 'li_jie',
                line: 1,
                hidden: true,
                facts: [
                    { id: 'age', text: '十七歲', line: 5 },
                    { id: 'secret', text: '其實是班長', line: 6 },
                ],
            },
            {
                id: 'emi',
                line: 8,
                hidden: false,
                knownAs: '文靜少女',
                facts: [{ id: 'height', text: '很高', line: 12 }],
            },
        ]);
        expect(parsed.getById('li_jie')?.facts).toHaveLength(2);
        expect(parsed.getById('nope')).toBeUndefined();
    });

    it('accepts an empty notes file', () => {
        expect(
            parseNotesMarkdown('\n\n', 'notes/zh.md', 'zh').characters
        ).toEqual([]);
    });

    it('accepts name overrides in mirror locales', () => {
        const parsed = parseNotesMarkdown(
            ['## li_jie', '', 'name: Li Jie', '', '- age: seventeen'].join(
                '\n'
            ),
            'notes/en.md',
            'en'
        );
        expect(parsed.characters[0]).toMatchObject({
            id: 'li_jie',
            name: 'Li Jie',
            facts: [{ id: 'age', text: 'seventeen' }],
        });
    });

    it('rejects content before the first section', () => {
        expect(() =>
            parseNotesMarkdown('- age: 17', 'notes/zh.md', 'zh')
        ).toThrow(/before the first "## character_id" section/);
    });

    it('rejects duplicate character sections and fact ids', () => {
        expect(() =>
            parseNotesMarkdown(
                ['## li_jie', '', '## li_jie'].join('\n'),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/duplicate character section "li_jie"/);
        expect(() =>
            parseNotesMarkdown(
                ['## li_jie', '', '- age: 1', '', '- age: 2'].join('\n'),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/duplicate fact "age" for character "li_jie"/);
    });

    it('rejects invalid character ids, fact ids and reserved fact ids', () => {
        expect(() =>
            parseNotesMarkdown('## 李杰', 'notes/zh.md', 'zh')
        ).toThrow(/invalid character id/);
        expect(() =>
            parseNotesMarkdown(
                ['## li_jie', '', '- Age: 1'].join('\n'),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/malformed fact line/);
        expect(() =>
            parseNotesMarkdown(
                ['## li_jie', '', '- constructor: 1'].join('\n'),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/reserved/);
        expect(() =>
            parseNotesMarkdown(
                ['## li_jie', '', '- met: 1'].join('\n'),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/reserved/);
        expect(() =>
            parseNotesMarkdown(
                ['## li_jie', '', '- name: 1'].join('\n'),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/reserved/);
    });

    it('rejects malformed or duplicated structural fields', () => {
        expect(() =>
            parseNotesMarkdown(
                ['## li_jie', '', 'hidden: false'].join('\n'),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/hidden must be exactly "true"/);
        expect(() =>
            parseNotesMarkdown(
                ['## li_jie', '', 'known-as: A', '', 'known-as: B'].join('\n'),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/duplicate known-as/);
        expect(() =>
            parseNotesMarkdown(
                ['## li_jie', '', 'something: else'].join('\n'),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/unrecognized notes line/);
    });

    it('rejects zh name overrides and mirror-only structural flags', () => {
        expect(() =>
            parseNotesMarkdown(
                ['## li_jie', '', 'name: 李杰'].join('\n'),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/zh notes take canonical names from docs\/characters.md/);
        expect(() =>
            parseNotesMarkdown(
                ['## li_jie', '', 'hidden: true'].join('\n'),
                'notes/en.md',
                'en'
            )
        ).toThrow(/only zh notes can set "hidden"/);
        expect(() =>
            parseNotesMarkdown(
                ['## li_jie', '', 'name-aliases: 杰'].join('\n'),
                'notes/en.md',
                'en'
            )
        ).toThrow(/only zh notes can set "name-aliases"/);
    });

    it('parses and validates name-aliases in zh notes', () => {
        const parsed = parseNotesMarkdown(
            ['## tanaka_kenta', '', 'name-aliases: 健太, 田中'].join('\n'),
            'notes/zh.md',
            'zh'
        );
        expect(parsed.characters[0].nameAliases).toEqual(['健太', '田中']);

        expect(() =>
            parseNotesMarkdown(
                ['## tanaka_kenta', '', 'name-aliases:  , '].join('\n'),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/at least one comma-separated alias/);

        expect(() =>
            parseNotesMarkdown(
                [
                    '## tanaka_kenta',
                    '',
                    'name-aliases: 健太',
                    'name-aliases: 田中',
                ].join('\n'),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/duplicate name-aliases/);
    });
});

describe('mystery sections', () => {
    const zhSection = [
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
        'answer: 因為列車從未離開。',
        '',
        '- elapsed_time: 列車已在通常只需五分鐘的隧道內行駛了二十分鐘。',
        '- no_signal: 乘客的手機都無法傳送訊息。',
    ].join('\n');

    it('parses zh mystery sections with icon, title, question, answer and clues', () => {
        const parsed = parseNotesMarkdown(zhSection, 'notes/zh.md', 'zh');

        expect(parsed.characters.map(c => c.id)).toEqual(['li_jie']);
        expect(parsed.mysteries).toEqual([
            {
                id: 'long_tunnel',
                line: 5,
                icon: 'hourglass',
                iconLine: 7,
                title: '無盡隧道',
                titleLine: 9,
                question: '為甚麼這段隧道沒有盡頭？',
                questionLine: 11,
                answer: '因為列車從未離開。',
                answerLine: 13,
                clues: [
                    {
                        id: 'elapsed_time',
                        text: '列車已在通常只需五分鐘的隧道內行駛了二十分鐘。',
                        line: 15,
                    },
                    {
                        id: 'no_signal',
                        text: '乘客的手機都無法傳送訊息。',
                        line: 16,
                    },
                ],
            },
        ]);
        expect(parsed.getMysteryById('long_tunnel')).toBe(parsed.mysteries[0]);
        expect(parsed.getMysteryById('nope')).toBeUndefined();
    });

    it('accepts title, question, answer and clue text overrides in mirror locales', () => {
        const parsed = parseNotesMarkdown(
            [
                '## mystery:long_tunnel',
                '',
                'title: The Endless Tunnel',
                '',
                'question: Why does this tunnel never end?',
                '',
                'answer: Because the train never left.',
                '',
                '- elapsed_time: Twenty minutes inside a tunnel that normally takes five.',
            ].join('\n'),
            'notes/en.md',
            'en'
        );

        expect(parsed.mysteries[0]).toMatchObject({
            id: 'long_tunnel',
            title: 'The Endless Tunnel',
            question: 'Why does this tunnel never end?',
            answer: 'Because the train never left.',
        });
        expect(parsed.mysteries[0].icon).toBeUndefined();
        expect(parsed.mysteries[0].clues).toEqual([
            {
                id: 'elapsed_time',
                text: 'Twenty minutes inside a tunnel that normally takes five.',
                line: 9,
            },
        ]);
    });

    it('rejects invalid, empty, duplicate and reserved mystery ids', () => {
        expect(() =>
            parseNotesMarkdown('## mystery:Long_Tunnel', 'notes/zh.md', 'zh')
        ).toThrow(/invalid mystery id/);
        expect(() =>
            parseNotesMarkdown('## mystery:', 'notes/zh.md', 'zh')
        ).toThrow(/invalid mystery id/);
        expect(() =>
            parseNotesMarkdown(
                ['## mystery:a', '', '## mystery:a'].join('\n'),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/duplicate mystery section "a"/);
        expect(() =>
            parseNotesMarkdown('## mystery:constructor', 'notes/zh.md', 'zh')
        ).toThrow(/reserved/);
    });

    it('rejects unknown icons and mirror icon declarations', () => {
        expect(() =>
            parseNotesMarkdown(
                ['## mystery:a', '', 'icon: comet'].join('\n'),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/unknown mystery icon "comet"/);
        expect(() =>
            parseNotesMarkdown(
                ['## mystery:a', '', 'icon: hourglass'].join('\n'),
                'notes/en.md',
                'en'
            )
        ).toThrow(/only zh notes can set "icon"/);
    });

    it('rejects duplicate or unknown metadata lines in mystery sections', () => {
        expect(() =>
            parseNotesMarkdown(
                ['## mystery:a', '', 'title: T', '', 'title: T2'].join('\n'),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/duplicate title field/);
        expect(() =>
            parseNotesMarkdown(
                ['## mystery:a', '', 'question: Q', '', 'question: Q2'].join(
                    '\n'
                ),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/duplicate question field/);
        expect(() =>
            parseNotesMarkdown(
                ['## mystery:a', '', 'answer: A', '', 'answer: A2'].join('\n'),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/duplicate answer field/);
        expect(() =>
            parseNotesMarkdown(
                ['## mystery:a', '', 'icon: hourglass', '', 'icon: moon'].join(
                    '\n'
                ),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/duplicate icon field/);
        expect(() =>
            parseNotesMarkdown(
                ['## mystery:a', '', 'something: else'].join('\n'),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/unrecognized notes line/);
    });

    it('rejects reserved, malformed, invalid and duplicate clue ids', () => {
        for (const reserved of ['open', 'answer', 'constructor']) {
            expect(() =>
                parseNotesMarkdown(
                    ['## mystery:a', '', `- ${reserved}: x`].join('\n'),
                    'notes/zh.md',
                    'zh'
                )
            ).toThrow(/reserved/);
        }
        expect(() =>
            parseNotesMarkdown(
                ['## mystery:a', '', '- Bad: x'].join('\n'),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/malformed clue line/);
        expect(() =>
            parseNotesMarkdown(
                ['## mystery:a', '', '- _a: x'].join('\n'),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/invalid clue id/);
        expect(() =>
            parseNotesMarkdown(
                ['## mystery:a', '', '- a: x', '', '- a: y'].join('\n'),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/duplicate clue "a" for mystery "a"/);
    });
});

describe('ending sections', () => {
    it('parses zh ending sections with title, summary and line numbers in order', () => {
        const parsed = parseNotesMarkdown(
            [
                '## ending:act48',
                '',
                'title: 新生活的開始',
                '',
                'summary: 一句話。',
                '',
                '## ending:actFinal',
                '',
                'title: 終焉',
            ].join('\n'),
            'notes/zh.md',
            'zh'
        );

        expect(parsed.endings).toEqual([
            {
                id: 'act48',
                line: 1,
                title: '新生活的開始',
                titleLine: 3,
                summary: '一句話。',
                summaryLine: 5,
            },
            {
                id: 'actFinal',
                line: 7,
                title: '終焉',
                titleLine: 9,
            },
        ]);
    });

    it('accepts title and summary overrides in mirror locales', () => {
        const parsed = parseNotesMarkdown(
            [
                '## ending:actFinal',
                '',
                'title: The End',
                '',
                'summary: A summary.',
            ].join('\n'),
            'notes/en.md',
            'en'
        );

        expect(parsed.endings).toEqual([
            {
                id: 'actFinal',
                line: 1,
                title: 'The End',
                titleLine: 3,
                summary: 'A summary.',
                summaryLine: 5,
            },
        ]);
    });

    it('rejects invalid, empty and duplicate ending ids', () => {
        expect(() =>
            parseNotesMarkdown('## ending:Bad-Id', 'notes/zh.md', 'zh')
        ).toThrow(/notes\/zh\.md:1: invalid ending id "Bad-Id"/);
        expect(() =>
            parseNotesMarkdown('## ending:', 'notes/zh.md', 'zh')
        ).toThrow(/notes\/zh\.md:1: invalid ending id "ending:"/);
        expect(() =>
            parseNotesMarkdown(
                ['## ending:act2', '', '## ending:act2'].join('\n'),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/notes\/zh\.md:3: duplicate ending section "act2"/);
    });

    it('rejects duplicate, malformed and unknown lines in ending sections', () => {
        expect(() =>
            parseNotesMarkdown(
                ['## ending:act2', '', 'title: A', '', 'title: B'].join('\n'),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/notes\/zh\.md:5: duplicate title field/);
        expect(() =>
            parseNotesMarkdown(
                ['## ending:act2', '', 'summary: A', '', 'summary: B'].join(
                    '\n'
                ),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/notes\/zh\.md:5: duplicate summary field/);
        expect(() =>
            parseNotesMarkdown(
                ['## ending:act2', '', 'something: else'].join('\n'),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/notes\/zh\.md:3: unrecognized notes line/);
        expect(() =>
            parseNotesMarkdown(
                ['## ending:act2', '', 'title:'].join('\n'),
                'notes/zh.md',
                'zh'
            )
        ).toThrow(/notes\/zh\.md:3: unrecognized notes line/);
    });
});
