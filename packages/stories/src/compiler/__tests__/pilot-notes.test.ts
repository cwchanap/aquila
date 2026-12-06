import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { compileNamedStory } from '../compile-named-story';
import { buildResolveCharacter } from '../resolve-character';
import { parseCharacters } from '../parse-characters';
import { parseScene } from '../parse-scene';
import { scanStory } from '../scan-story';
import { buildStoryGraph } from '../build-graph';
import type { StoryIR } from '../ir';
import type { StoryNotes, StoryNoteEvent } from '../../notes-types';
import config from '../../../raw/trainAdventure/compiler.config';

const rawDir = resolve(__dirname, '../../../raw/trainAdventure');
const PILOT_SCENES = ['act1', 'act2', 'act3'];
const STUDENTS = [
    'tanaka_kenta',
    'suzuki_asuka',
    'sato_takumi',
    'takahashi_misaki',
    'saito_ren',
];
const SILENT = ['shimizu_emi', 'ling_mo', 'kobayashi_yudai', 'kobayashi_hina'];
const PILOT_SILENT = ['shimizu_emi', 'ling_mo', 'kobayashi_hina'];

function eventsFor(
    notes: StoryNotes,
    characterId: string,
    kind?: StoryNoteEvent['kind']
): StoryNoteEvent[] {
    return notes.events.filter(
        e =>
            e.characterId === characterId &&
            (kind === undefined || e.kind === kind)
    );
}

function inPilot(event: StoryNoteEvent): boolean {
    return PILOT_SCENES.includes(event.sceneId);
}

/** Compiler-only marker metadata never reaches dialogue or emitted scenes. */
function runtimeEntries(entries: ReturnType<typeof parseScene>['entries']) {
    return entries.map(entry => {
        const copy = { ...entry };
        delete copy.unlocks;
        return copy;
    });
}

/** Drop standalone unlock fences the same way parseScene splits blocks. */
function withoutUnlockBlocks(markdown: string): string {
    return markdown
        .split(/\n\s*\n/)
        .map(block => block.trim())
        .filter(block => !/^```unlock[ \t]*\n[\s\S]*?\n```$/.test(block))
        .filter(Boolean)
        .join('\n\n');
}

let story: StoryIR;
let notes: StoryNotes;

beforeAll(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    story = await compileNamedStory('trainAdventure', false);
    if (!story.notes) throw new Error('expected compiled pilot notes');
    notes = story.notes;
}, 60_000);

afterAll(() => {
    vi.restoreAllMocks();
});

describe('trainAdventure pilot notes (Acts 1-3)', () => {
    it('names Li Jie from his first canonical Act 1 speech without a .name marker', () => {
        const names = eventsFor(notes, 'li_jie', 'name');
        const firstSpeech = eventsFor(notes, 'li_jie', 'speech').filter(
            inPilot
        )[0];
        const pilotMarkdown = PILOT_SCENES.map(name =>
            readFileSync(join(rawDir, `${name}.md`), 'utf8')
        ).join('\n');

        expect(firstSpeech).toMatchObject({
            sceneId: 'act1',
            entryIndex: 4,
        });
        expect(names[0]).toEqual({
            sceneId: 'act1',
            entryIndex: 4,
            characterId: 'li_jie',
            kind: 'name',
        });
        expect(pilotMarkdown).not.toMatch(/```unlock\n[^\n]+\.name\n```/);
        expect(notes.characters.find(c => c.id === 'li_jie')?.name).toEqual({
            zh: '李杰',
            en: 'Li Jie',
            ja: 'リー・ジエ',
        });
    });

    it('keeps the four students under their descriptive labels through Act 3', () => {
        const expected = [
            [
                'tanaka_kenta',
                8,
                '健談男大生',
                'Loudmouth Student',
                'おしゃべりな男子大学生',
            ],
            [
                'suzuki_asuka',
                10,
                '活潑女大生',
                'Bubbly Student',
                '元気な女子大生',
            ],
            [
                'takahashi_misaki',
                11,
                '多話女大生',
                'Chatterbox Student',
                '話好きな女子大生',
            ],
            [
                'sato_takumi',
                14,
                '沉穩男大生',
                'Steady Student',
                '落ち着いた男子大学生',
            ],
            [
                'saito_ren',
                19,
                '膽小眼鏡男',
                'Timid Guy in Glasses',
                '気弱な眼鏡の青年',
            ],
        ] as const;

        for (const [id, entryIndex, zh, en, ja] of expected) {
            const speech = eventsFor(notes, id, 'speech').find(
                e => e.sceneId === 'act1' && e.entryIndex === entryIndex
            );
            expect(speech?.labels).toEqual({ zh, en, ja });
            expect(eventsFor(notes, id, 'name').filter(inPilot)).toEqual([]);
        }

        for (const id of STUDENTS) {
            const character = notes.characters.find(c => c.id === id)!;
            expect(character.knownAs).toBeUndefined();
            expect(character.name.zh).not.toBe('');
            expect(
                eventsFor(notes, id, 'speech')
                    .filter(inPilot)
                    .map(e => e.labels?.zh)
            ).not.toContain(character.name.zh);
        }
    });

    it('introduces Emi, Ling Mo and Hina before they speak, with localized known-as only', () => {
        const expected = [
            [
                'shimizu_emi',
                'act1',
                36,
                '文靜少女',
                'Quiet Girl',
                '物静かな少女',
            ],
            [
                'ling_mo',
                'act1',
                41,
                '神秘黑衣男',
                'Mysterious Man in Black',
                '黒衣の謎の男',
            ],
            [
                'kobayashi_hina',
                'act2',
                41,
                '懂事姐姐',
                'Sensible Big Sister',
                'しっかり者の姉',
            ],
        ] as const;

        for (const [id, sceneId, entryIndex, zh, en, ja] of expected) {
            expect(eventsFor(notes, id, 'met')).toEqual([
                {
                    sceneId,
                    entryIndex,
                    characterId: id,
                    kind: 'met',
                },
            ]);
            expect(notes.characters.find(c => c.id === id)?.knownAs).toEqual({
                zh,
                en,
                ja,
            });
        }

        const yudai = notes.characters.find(c => c.id === 'kobayashi_yudai')!;
        expect(yudai.knownAs).toEqual({
            zh: '沉穩父親',
            en: 'Steady Father',
            ja: '落ち着いた父親',
        });
        expect(yudai.facts).toEqual([]);
        expect(eventsFor(notes, 'kobayashi_yudai', 'met')).toEqual([
            {
                sceneId: 'b1b_act7',
                entryIndex: 7,
                characterId: 'kobayashi_yudai',
                kind: 'met',
            },
        ]);
        expect(eventsFor(notes, 'kobayashi_yudai', 'fact')).toEqual([]);
    });

    it('does not reveal the students before Act 3 ends and keeps Yudai fully locked', () => {
        for (const id of STUDENTS) {
            const pilotEvents = notes.events.filter(
                e => e.characterId === id && inPilot(e)
            );
            expect(pilotEvents.length).toBeGreaterThan(0);
            expect(pilotEvents.filter(e => e.kind === 'name')).toEqual([]);
        }

        for (const id of PILOT_SILENT) {
            const pilotEvents = notes.events.filter(
                e => e.characterId === id && inPilot(e)
            );
            expect(pilotEvents.length).toBeGreaterThan(0);
            expect(pilotEvents.filter(e => e.kind === 'name')).toEqual([]);
            expect(pilotEvents.filter(e => e.kind === 'speech')).toEqual([]);
        }

        const yudaiPilot = notes.events.filter(
            e => e.characterId === 'kobayashi_yudai' && inPilot(e)
        );
        expect(yudaiPilot).toEqual([]);

        for (const id of SILENT) {
            const character = notes.characters.find(c => c.id === id)!;
            expect(character.knownAs).toBeDefined();
            expect(Object.values(character.knownAs!)).not.toContain(
                character.name.zh
            );
            expect(Object.values(character.knownAs!)).not.toContain(
                character.name.en
            );
            expect(Object.values(character.knownAs!)).not.toContain(
                character.name.ja
            );
        }
    });

    it('authors facts only for Acts 1-3 and unlocks every one of them', () => {
        expect(notes.characters.map(c => c.id).sort()).toEqual(
            [
                'ito_makoto',
                'ito_nana',
                'kobayashi_hina',
                'kobayashi_shota',
                'kobayashi_tomoko',
                'kobayashi_yudai',
                'li_jie',
                'ling_mo',
                'nakamura_hayato',
                'saito_ren',
                'sato_takumi',
                'shimizu_emi',
                'suzuki_asuka',
                'takahashi_misaki',
                'tanaka_kenta',
                'yamamoto_koji',
            ].sort()
        );

        const factEvents = notes.events.filter(e => e.kind === 'fact');
        expect(factEvents.length).toBeGreaterThan(0);
        expect(factEvents.every(inPilot)).toBe(true);

        for (const character of notes.characters) {
            const unlocked = new Set(
                eventsFor(notes, character.id, 'fact').map(e => e.factId)
            );
            expect([...unlocked].sort()).toEqual(
                character.facts.map(f => f.id).sort()
            );
        }

        expect(notes.events.some(e => 'sourcePath' in e)).toBe(false);
        expect(notes.events.every(e => inPilot(e) || e.kind !== 'fact')).toBe(
            true
        );
    });

    it('leaves dialogue indices, cues, mirrors and the graph untouched', () => {
        const charDir = parseCharacters(
            readFileSync(join(rawDir, 'docs/characters.md'), 'utf8')
        );
        const resolveCharacter = buildResolveCharacter(charDir, config);
        const defaultSpeaker = (() => {
            const info = charDir.getById(config.defaultSpeakerId!);
            if (!info) throw new Error('missing narrator');
            return { id: info.id, displayName: info.name };
        })();
        const graph = buildStoryGraph(scanStory(rawDir));

        expect(graph.start).toBe('act1');
        expect(graph.scenes).toHaveLength(501);
        expect(graph.choices).toHaveLength(29);

        for (const scene of graph.scenes) {
            const markdown = readFileSync(
                join(rawDir, scene.sourcePath),
                'utf8'
            );
            const withFences = parseScene(
                markdown,
                resolveCharacter,
                scene.sourcePath,
                defaultSpeaker
            );
            const withoutFences = parseScene(
                withoutUnlockBlocks(markdown),
                resolveCharacter,
                scene.sourcePath,
                defaultSpeaker
            );
            expect(withFences.title).toEqual(withoutFences.title);
            expect(runtimeEntries(withFences.entries)).toEqual(
                runtimeEntries(withoutFences.entries)
            );
            expect(withFences.title).not.toContain('unlock');
            for (const entry of withFences.entries) {
                expect(entry.dialogue).not.toContain('```unlock');
            }
        }

        const entries = (id: string) =>
            story.scenes.find(s => s.id === id)!.entries.length;
        expect(entries('act1')).toBe(60);
        expect(entries('act2')).toBe(69);
        expect(entries('act3')).toBe(47);

        for (const locale of ['en', 'ja'] as const) {
            const mirror = story.mirrors?.[locale] ?? [];
            for (const id of PILOT_SCENES) {
                expect(mirror.find(s => s.id === id)!.entries).toHaveLength(
                    entries(id)
                );
            }
        }
    });

    it('pins corrected facts and encounters to reader-visible source lines', () => {
        const entriesByScene = new Map(
            story.scenes.map(scene => [scene.id, scene.entries])
        );

        const factBoundaries = [
            ['li_jie', 'age', 'act1', 5, '二十八歲'],
            ['saito_ren', 'facade', 'act1', 20, '東京夜生活'],
            ['shimizu_emi', 'earphones', 'act1', 37, '耳機'],
            ['shimizu_emi', 'sketchbook', 'act1', 38, '素描本'],
            ['ling_mo', 'watcher', 'act1', 43, '觀察什麼'],
            ['saito_ren', 'excuse', 'act2', 31, '汗珠'],
            ['yamamoto_koji', 'commuter', 'act2', 33, '三十年'],
            ['ito_nana', 'wife', 'act2', 36, '這條路你很熟嗎'],
            ['kobayashi_shota', 'dark', 'act2', 40, '我怕黑'],
            ['kobayashi_tomoko', 'mother', 'act2', 41, '寶寶乖'],
            ['kobayashi_hina', 'sister', 'act2', 41, '姐姐都沒怕'],
            ['yamamoto_koji', 'emergency', 'act2', 47, '列車還在平穩運行'],
            ['shimizu_emi', 'drawing', 'act2', 52, '圖騰'],
        ] as const;

        for (const [
            id,
            factId,
            sceneId,
            entryIndex,
            support,
        ] of factBoundaries) {
            const facts = eventsFor(notes, id, 'fact').filter(
                event => event.factId === factId
            );
            expect(facts).toHaveLength(1);
            expect(facts[0]).toMatchObject({ sceneId, entryIndex });

            const entries = entriesByScene.get(sceneId)!;
            expect(entries[entryIndex]?.dialogue).toContain(support);
            expect(entries[entryIndex - 1]?.dialogue).not.toContain(support);
        }

        const metBoundaries = [
            ['kobayashi_hina', 'act2', 41, '姐姐都沒怕'],
            ['kobayashi_yudai', 'b1b_act7', 7, '孩子害怕'],
        ] as const;

        for (const [id, sceneId, entryIndex, support] of metBoundaries) {
            const met = eventsFor(notes, id, 'met');
            expect(met).toEqual([
                { sceneId, entryIndex, characterId: id, kind: 'met' },
            ]);

            const entries = entriesByScene.get(sceneId)!;
            expect(entries[entryIndex]?.dialogue).toContain(support);
            expect(entries[entryIndex - 1]?.dialogue).not.toContain(support);
        }
    });

    it('keeps corrected note text inside reader-visible evidence in every locale', () => {
        const text = (
            id: string,
            factId: string,
            locale: 'zh' | 'en' | 'ja'
        ): string => {
            const character = notes.characters.find(c => c.id === id)!;
            const fact = character.facts.find(f => f.id === factId)!;
            return fact.text[locale];
        };

        expect(text('shimizu_emi', 'earphones', 'zh')).toBe(
            '戴著一副復古風格的有線耳機。'
        );
        expect(text('shimizu_emi', 'earphones', 'en')).toBe(
            'Wears retro wired earphones.'
        );
        expect(text('shimizu_emi', 'earphones', 'ja')).toBe(
            'レトロな有線イヤホンをつけている。'
        );

        expect(text('kobayashi_hina', 'sister', 'zh')).not.toContain('十二');
        expect(text('kobayashi_hina', 'sister', 'en')).not.toContain('twelve');
        expect(text('kobayashi_hina', 'sister', 'ja')).not.toContain('十二');
        expect(text('kobayashi_hina', 'sister', 'zh')).toContain('姐姐');
        expect(text('kobayashi_hina', 'sister', 'en')).toContain('sister');
        expect(text('kobayashi_hina', 'sister', 'ja')).toContain('姉');

        expect(text('kobayashi_shota', 'dark', 'zh')).not.toContain('哭');
        expect(text('kobayashi_shota', 'dark', 'en')).not.toMatch(/cr(y|ies)/i);
        expect(text('kobayashi_shota', 'dark', 'ja')).not.toContain('泣');

        expect(text('ito_nana', 'wife', 'zh')).not.toContain('抓');
        expect(text('ito_nana', 'wife', 'en')).not.toMatch(/clutch/i);
        expect(text('ito_nana', 'wife', 'ja')).not.toContain('袖');

        expect(text('kobayashi_tomoko', 'mother', 'zh')).not.toContain(
            '護在身邊'
        );
        expect(text('kobayashi_tomoko', 'mother', 'en')).not.toContain('close');
        expect(text('kobayashi_tomoko', 'mother', 'ja')).not.toContain(
            'そばに寄せ'
        );

        expect(text('yamamoto_koji', 'commuter', 'en')).not.toContain(
            'better than anyone'
        );
        expect(text('yamamoto_koji', 'commuter', 'ja')).not.toContain(
            '誰よりも'
        );
        expect(text('yamamoto_koji', 'emergency', 'en')).toContain(
            'Warns against pressing'
        );
        expect(text('yamamoto_koji', 'emergency', 'en')).not.toContain(
            'Refuses to touch'
        );

        expect(text('saito_ren', 'excuse', 'zh')).toContain('異常延長');
        expect(text('saito_ren', 'excuse', 'zh')).not.toContain('隧道停滯');
        expect(text('saito_ren', 'excuse', 'en')).toContain('unusually long');
        expect(text('saito_ren', 'excuse', 'ja')).toContain('異常に長引く');

        const yudai = notes.characters.find(c => c.id === 'kobayashi_yudai')!;
        expect(yudai.facts).toEqual([]);
    });

    it('unlocks character names when spoken by their given-name labels', () => {
        const misakiNames = eventsFor(notes, 'takahashi_misaki', 'name').filter(
            e => e.sceneId === 'b1b_b2a_b3b_b4a_b5b_b6a_b7a_b8a_b9a_act52'
        );
        expect(misakiNames).toHaveLength(1);

        for (const [id, sceneId] of [
            ['tanaka_kenta', 'b1b_b2a_b3b_b4a_b5a_b6b_b7a_act60'],
            ['suzuki_asuka', 'b1b_b2a_b3b_b4a_b5a_b6b_b7a_act60'],
            ['sato_takumi', 'b1b_b2a_b3b_b4a_b5a_b6b_b7a_act60'],
            ['kobayashi_yudai', 'b1b_b2a_b3b_b4a_b5a_b6b_b7a_act62'],
            ['kobayashi_tomoko', 'b1b_b2a_b3b_b4a_b5a_b6b_b7a_act62'],
            ['shimizu_emi', 'b1b_b2a_b3b_b4a_b5a_b6b_b7a_act62'],
        ] as const) {
            const firstInScene = eventsFor(notes, id, 'name').find(
                e => e.sceneId === sceneId
            );
            expect(firstInScene).toBeDefined();
            const entries = story.scenes.find(s => s.id === sceneId)!.entries;
            expect(entries[firstInScene!.entryIndex].displayName).toMatch(
                /的聲音$/
            );
        }
    });

    it('compiles the long-tunnel pilot mystery from the real Act 2 script', () => {
        const mystery = (notes.mysteries ?? []).find(
            m => m.id === 'long_tunnel'
        );
        expect(mystery).toEqual({
            id: 'long_tunnel',
            icon: 'hourglass',
            title: {
                zh: '無盡隧道',
                en: 'The Endless Tunnel',
                ja: '果てしないトンネル',
            },
            question: {
                zh: '為甚麼這段隧道沒有盡頭？',
                en: 'Why does this tunnel never end?',
                ja: 'なぜこのトンネルには終わりがないのか？',
            },
            clues: [
                {
                    id: 'elapsed_time',
                    text: {
                        zh: '列車已在通常只需五分鐘的隧道內行駛了二十分鐘。',
                        en: 'The train has been inside a tunnel that normally takes five minutes for twenty minutes.',
                        ja: '通常5分で通過できるトンネルを、列車はすでに20分走り続けている。',
                    },
                },
                {
                    id: 'no_signal',
                    text: {
                        zh: '一名乘客的手機完全沒有訊號，顯示「沒有服務」。',
                        en: 'One passenger\'s phone shows "No Service" with no signal at all.',
                        ja: 'ある乗客のスマホは「サービスなし」と表示され、アンテナは一本も立っていない。',
                    },
                },
            ],
        });
        // The pilot question stays genuinely unresolved.
        expect(mystery?.answer).toBeUndefined();
    });

    it('unlocks the long-tunnel clues at their reader-visible Act 2 lines', () => {
        const mysteryEvents = notes.mysteryEvents;
        const entriesByScene = new Map(
            story.scenes.map(scene => [scene.id, scene.entries])
        );

        const clueBoundaries = [
            ['long_tunnel', 'elapsed_time', 'act2', 20, '二十分鐘'],
            // First no-signal evidence is Li Jie's own phone display, three
            // entries before the other students react.
            ['long_tunnel', 'no_signal', 'act2', 21, '沒有服務'],
        ] as const;

        expect(
            mysteryEvents.filter(e => e.mysteryId === 'long_tunnel')
        ).toHaveLength(clueBoundaries.length);
        for (const [
            mysteryId,
            clueId,
            sceneId,
            entryIndex,
            support,
        ] of clueBoundaries) {
            const clues = mysteryEvents.filter(
                e => e.mysteryId === mysteryId && e.clueId === clueId
            );
            expect(clues).toEqual([
                { sceneId, entryIndex, mysteryId, kind: 'clue', clueId },
            ]);

            const entries = entriesByScene.get(sceneId)!;
            expect(entries[entryIndex]?.dialogue).toContain(support);
            expect(entries[entryIndex - 1]?.dialogue).not.toContain(support);
        }

        // Clue-first discovery: no explicit open or answer events for the
        // tunnel.
        expect(
            mysteryEvents
                .filter(e => e.mysteryId === 'long_tunnel')
                .every(e => e.kind === 'clue')
        ).toBe(true);
    });

    it('authors the remaining pilot mysteries with the same evidence in every locale and no answers', () => {
        const mysteries = notes.mysteries ?? [];
        expect(mysteries.map(m => m.id)).toEqual([
            'long_tunnel',
            'sketchbook_spiral',
            'two_moons',
            'deserted_station',
        ]);

        expect(mysteries.find(m => m.id === 'sketchbook_spiral')).toEqual({
            id: 'sketchbook_spiral',
            icon: 'orbit',
            title: {
                zh: '素描本上的奇異圖騰',
                en: 'The Sketchbook Totem',
                ja: 'スケッチブックの紋様',
            },
            question: {
                zh: '那位文靜少女不停畫出的奇異圖騰，究竟是甚麼？',
                en: 'What is the strange totem the Quiet Girl keeps drawing?',
                ja: '物静かな少女が描き続けている奇妙な紋様は、いったい何なのか？',
            },
            clues: [
                {
                    id: 'strange_totem',
                    text: {
                        zh: '素描本上的圖案不是人物，也不是風景，而是由複雜螺旋、尖銳稜角與扭曲線條構成的奇異圖騰。',
                        en: 'The sketchbook page shows neither a person nor a landscape, but a strange totem of complex spirals, sharp angles and twisted lines.',
                        ja: 'スケッチブックの絵は人物でも風景でもなく、複雑な螺旋と鋭い角、ねじれた線で構成された奇妙な紋様だった。',
                    },
                },
                {
                    id: 'unsettling_symmetry',
                    text: {
                        zh: '圖騰的線條相互纏繞交織，形成令人不安的對稱，像古老的符號，又像不應存在於這個世界的語言。',
                        en: "The totem's lines interweave into an unsettling symmetry, like some ancient symbol — or a language that should not exist in this world.",
                        ja: '紋様の線はまるで命を持つように絡み合い、不安をかき立てる対称を形づっている。古い記号のようにも、この世界に存在するはずのない言語のようにも見える。',
                    },
                },
            ],
        });

        expect(mysteries.find(m => m.id === 'two_moons')).toEqual({
            id: 'two_moons',
            icon: 'moon',
            title: {
                zh: '兩輪紫月',
                en: 'The Two Violet Moons',
                ja: '二つの紫の月',
            },
            question: {
                zh: '天上為甚麼掛著兩輪月亮？',
                en: 'Why are there two moons in the sky?',
                ja: 'なぜ空に月が二つあるのか？',
            },
            clues: [
                {
                    id: 'twin_crescents',
                    text: {
                        zh: '天上掛著兩輪紫色的殘月，一大一小；兩月之間的星辰排列成奇異的圖形，緩緩旋轉著。',
                        en: 'Two violet crescent moons hang in the sky, one large and one small; between them, unfamiliar stars are set in a strange pattern, slowly turning.',
                        ja: '空には二つの紫の三日月がかかり、一方は大きく、他方は小さい。二つの月のあいだでは、見たこともない星々が奇妙な図形をなして、ゆっくりと回っている。',
                    },
                },
            ],
        });

        expect(mysteries.find(m => m.id === 'deserted_station')).toEqual({
            id: 'deserted_station',
            icon: 'map-pin',
            title: {
                zh: '「寂海」車站',
                en: 'The "Jakkai" Station',
                ja: '「寂海」駅',
            },
            question: {
                zh: '名為「寂海」的車站，究竟是一個怎樣的地方？',
                en: 'What kind of place is the station called "Jakkai"?',
                ja: '「寂海」という名の駅は、いったいどんな場所なのか？',
            },
            clues: [
                {
                    id: 'dead_silence',
                    text: {
                        zh: '所有人屏息等待廣播，等來的卻只有死一般的寂靜。',
                        en: 'Everyone held their breath waiting for an announcement — only a deathly silence came.',
                        ja: 'みなが息をひそめて放送を待っていたが、聞こえてきたのは死んだような静けさだけだった。',
                    },
                },
                {
                    id: 'no_lights_no_people',
                    text: {
                        zh: '月台外是一片深不見底的黑暗，沒有燈光，也沒有人影。',
                        en: 'Beyond the platform lay bottomless darkness: no lights, and no figures at all.',
                        ja: 'ホームの外には底知れない闇が広がり、明かりも、人の姿もない。',
                    },
                },
            ],
        });

        // No unresolved pilot question may carry an invented answer.
        expect(mysteries.every(m => m.answer === undefined)).toBe(true);

        // The spiral mystery labels the drawer by her known-as only; her
        // canonical name is unrevealed until a much later act.
        const spiral = mysteries.find(m => m.id === 'sketchbook_spiral')!;
        for (const field of [
            spiral.title,
            spiral.question,
            ...spiral.clues.map(c => c.text),
        ]) {
            expect(field.zh).not.toContain('恵美');
            expect(field.en).not.toMatch(/Emi/i);
            expect(field.ja).not.toContain('恵美');
        }

        // The station opens at its sign line, so the title/question may name
        // 寂海 but must not assert the later deserted-platform evidence.
        const station = mysteries.find(m => m.id === 'deserted_station')!;
        expect(station.title.zh).toContain('寂海');
        expect(station.title.en).toContain('Jakkai');
        expect(station.title.ja).toContain('寂海');
        for (const field of [station.title, station.question]) {
            for (const locale of ['zh', 'en', 'ja'] as const) {
                expect(field[locale]).not.toMatch(/寂靜|silence|静けさ/);
                expect(field[locale]).not.toMatch(
                    /沒有燈光|no lights|明かりも/
                );
                expect(field[locale]).not.toMatch(
                    /沒有人影|no figures|人の姿も/
                );
            }
        }
    });

    it('unlocks the remaining mysteries at their reader-visible Act 2/3 lines', () => {
        const mysteryEvents = notes.mysteryEvents;
        const entriesByScene = new Map(
            story.scenes.map(scene => [scene.id, scene.entries])
        );

        const boundaries = [
            [
                'sketchbook_spiral',
                'clue',
                'strange_totem',
                'act2',
                52,
                '奇異圖騰',
            ],
            [
                'sketchbook_spiral',
                'clue',
                'unsettling_symmetry',
                'act2',
                53,
                '令人不安的對稱',
            ],
            [
                'two_moons',
                'clue',
                'twin_crescents',
                'act3',
                5,
                '兩輪紫色的殘月',
            ],
            ['deserted_station', 'open', undefined, 'act3', 30, '寂海'],
            [
                'deserted_station',
                'clue',
                'dead_silence',
                'act3',
                32,
                '死一樣的寂靜',
            ],
            [
                'deserted_station',
                'clue',
                'no_lights_no_people',
                'act3',
                34,
                '沒有人影',
            ],
        ] as const;

        expect(mysteryEvents).toHaveLength(boundaries.length + 2);
        for (const [
            mysteryId,
            kind,
            clueId,
            sceneId,
            entryIndex,
            support,
        ] of boundaries) {
            const events = mysteryEvents.filter(
                e =>
                    e.mysteryId === mysteryId &&
                    e.kind === kind &&
                    e.clueId === clueId
            );
            expect(events).toEqual([
                { sceneId, entryIndex, mysteryId, kind, clueId },
            ]);

            const entries = entriesByScene.get(sceneId)!;
            expect(entries[entryIndex]?.dialogue).toContain(support);
            expect(entries[entryIndex - 1]?.dialogue).not.toContain(support);
        }

        // The totem clue shares its line with Emi's character fact: one
        // entry, two unlock kinds — the reader groups them into one toast.
        expect(
            notes.events.filter(
                e =>
                    e.sceneId === 'act2' &&
                    e.entryIndex === 52 &&
                    e.kind === 'fact' &&
                    e.factId === 'drawing'
            )
        ).toHaveLength(1);

        // Kind sets per mystery: clue-first everywhere except the station,
        // which opens question-only at its sign line.
        for (const [mysteryId, kinds] of [
            ['long_tunnel', ['clue', 'clue']],
            ['sketchbook_spiral', ['clue', 'clue']],
            ['two_moons', ['clue']],
            ['deserted_station', ['open', 'clue', 'clue']],
        ] as const) {
            expect(
                mysteryEvents
                    .filter(e => e.mysteryId === mysteryId)
                    .map(e => e.kind)
            ).toEqual(kinds);
        }
    });
});
