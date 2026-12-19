import type { MirrorLocale } from './localize';
import { RESERVED_OBJECT_PROPERTY_NAMES } from './parse-characters';
import { MYSTERY_ICONS, type MysteryIcon } from '../notes-types';

/** Locales notes can be authored in; zh defines structure, en/ja override text. */
export type NotesLocale = 'zh' | MirrorLocale;

export interface ParsedNoteFact {
    id: string;
    text: string;
    line: number;
}

export interface ParsedNoteCharacter {
    id: string;
    line: number;
    hidden: boolean;
    knownAs?: string;
    knownAsLine?: number;
    name?: string;
    nameLine?: number;
    nameAliases?: string[];
    nameAliasesLine?: number;
    facts: ParsedNoteFact[];
}

export interface ParsedEnding {
    id: string;
    line: number;
    title?: string;
    titleLine?: number;
    summary?: string;
    summaryLine?: number;
}

export interface ParsedNotes {
    characters: ParsedNoteCharacter[];
    mysteries: ParsedMystery[];
    endings: ParsedEnding[];
    getById(id: string): ParsedNoteCharacter | undefined;
    getMysteryById(id: string): ParsedMystery | undefined;
}

// `met` and `name` are unlock-target kinds, so they cannot also be fact ids.
const RESERVED_NOTE_FACT_IDS = new Set(['met', 'name']);

// `open` and `answer` are mystery unlock-target kinds, so they cannot also be
// clue ids.
const RESERVED_MYSTERY_CLUE_IDS = new Set(['open', 'answer']);

export interface ParsedMystery {
    id: string;
    line: number;
    /** zh only; validated against MYSTERY_ICONS. */
    icon?: MysteryIcon;
    iconLine?: number;
    title?: string;
    titleLine?: number;
    question?: string;
    questionLine?: number;
    /** zh declares it; en/ja may only override its text. */
    answer?: string;
    answerLine?: number;
    clues: ParsedNoteFact[];
}

const CHARACTER_ID_RE = /^[A-Za-z0-9_]+$/;
const FACT_ID_RE = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;
const FACT_LINE_RE = /^-\s+([a-z0-9_]+)\s*:\s*(.+)$/;
const HIDDEN_RE = /^hidden\s*:\s*(.*)$/;
const KNOWN_AS_RE = /^known-as\s*:\s*(.+)$/;
const NAME_RE = /^name\s*:\s*(.+)$/;
const NAME_ALIASES_RE = /^name-aliases\s*:\s*(.*)$/;
const MYSTERY_SECTION_PREFIX = 'mystery:';
const ENDING_SECTION_PREFIX = 'ending:';
const ICON_RE = /^icon\s*:\s*(.+)$/;
const TITLE_RE = /^title\s*:\s*(.+)$/;
const QUESTION_RE = /^question\s*:\s*(.+)$/;
const ANSWER_RE = /^answer\s*:\s*(.+)$/;
const SUMMARY_RE = /^summary\s*:\s*(.+)$/;

function fail(sourcePath: string, line: number, message: string): never {
    throw new Error(`[story-compiler] ${sourcePath}:${line}: ${message}`);
}

/**
 * Parses the tiny per-story notes Markdown:
 *
 *     ## li_jie
 *     hidden: true            (optional, zh only)
 *     known-as: 文靜少女      (optional, requires a .met marker)
 *     name: Li Jie            (optional, en/ja only)
 *     - age: 十七歲
 */
export function parseNotesMarkdown(
    markdown: string,
    sourcePath: string,
    locale: NotesLocale
): ParsedNotes {
    const lines = markdown.replace(/\r\n/g, '\n').split('\n');
    const characters: ParsedNoteCharacter[] = [];
    const byId = new Map<string, ParsedNoteCharacter>();
    const mysteries: ParsedMystery[] = [];
    const mysteryById = new Map<string, ParsedMystery>();
    const endings: ParsedEnding[] = [];
    const endingById = new Map<string, ParsedEnding>();
    let current: ParsedNoteCharacter | undefined;
    let currentMystery: ParsedMystery | undefined;
    let currentEnding: ParsedEnding | undefined;
    let currentFacts = new Set<string>();
    let currentClues = new Set<string>();
    let metadata = new Set<string>();
    let mysteryMetadata = new Set<string>();
    let endingMetadata = new Set<string>();

    for (let i = 0; i < lines.length; i++) {
        const lineNo = i + 1;
        const line = lines[i].trim();
        if (!line) continue;

        if (line.startsWith('##')) {
            const id = line.slice(2).trim();
            if (id.startsWith(MYSTERY_SECTION_PREFIX)) {
                const mysteryId = id
                    .slice(MYSTERY_SECTION_PREFIX.length)
                    .trim();
                if (!FACT_ID_RE.test(mysteryId)) {
                    fail(
                        sourcePath,
                        lineNo,
                        `invalid mystery id "${mysteryId || id}"; use lowercase snake_case`
                    );
                }
                if (RESERVED_OBJECT_PROPERTY_NAMES.has(mysteryId)) {
                    fail(
                        sourcePath,
                        lineNo,
                        `mystery id "${mysteryId}" is reserved and cannot be used as a plain-record key`
                    );
                }
                if (mysteryById.has(mysteryId)) {
                    fail(
                        sourcePath,
                        lineNo,
                        `duplicate mystery section "${mysteryId}"`
                    );
                }
                current = undefined;
                currentEnding = undefined;
                currentFacts = new Set();
                metadata = new Set();
                currentMystery = {
                    id: mysteryId,
                    line: lineNo,
                    clues: [],
                };
                currentClues = new Set();
                mysteryMetadata = new Set();
                mysteries.push(currentMystery);
                mysteryById.set(mysteryId, currentMystery);
                continue;
            }
            if (id.startsWith(ENDING_SECTION_PREFIX)) {
                const endingId = id.slice(ENDING_SECTION_PREFIX.length).trim();
                if (!CHARACTER_ID_RE.test(endingId)) {
                    fail(
                        sourcePath,
                        lineNo,
                        `invalid ending id "${endingId || id}"; use a scene id from the acts`
                    );
                }
                if (endingById.has(endingId)) {
                    fail(
                        sourcePath,
                        lineNo,
                        `duplicate ending section "${endingId}"`
                    );
                }
                current = undefined;
                currentMystery = undefined;
                currentClues = new Set();
                mysteryMetadata = new Set();
                currentEnding = { id: endingId, line: lineNo };
                endingMetadata = new Set();
                endings.push(currentEnding);
                endingById.set(endingId, currentEnding);
                continue;
            }
            if (!CHARACTER_ID_RE.test(id)) {
                fail(
                    sourcePath,
                    lineNo,
                    `invalid character id "${id}"; use snake_case ids from docs/characters.md`
                );
            }
            if (byId.has(id)) {
                fail(sourcePath, lineNo, `duplicate character section "${id}"`);
            }
            currentMystery = undefined;
            currentClues = new Set();
            mysteryMetadata = new Set();
            currentEnding = undefined;
            current = { id, line: lineNo, hidden: false, facts: [] };
            currentFacts = new Set();
            metadata = new Set();
            characters.push(current);
            byId.set(id, current);
            continue;
        }

        if (currentEnding) {
            const title = TITLE_RE.exec(line);
            if (title) {
                if (endingMetadata.has('title')) {
                    fail(sourcePath, lineNo, 'duplicate title field');
                }
                endingMetadata.add('title');
                currentEnding.title = title[1].trim();
                currentEnding.titleLine = lineNo;
                continue;
            }
            const summary = SUMMARY_RE.exec(line);
            if (summary) {
                if (endingMetadata.has('summary')) {
                    fail(sourcePath, lineNo, 'duplicate summary field');
                }
                endingMetadata.add('summary');
                currentEnding.summary = summary[1].trim();
                currentEnding.summaryLine = lineNo;
                continue;
            }
            fail(sourcePath, lineNo, `unrecognized notes line "${line}"`);
        }

        if (currentMystery) {
            const icon = ICON_RE.exec(line);
            if (icon) {
                if (locale !== 'zh') {
                    fail(
                        sourcePath,
                        lineNo,
                        'only zh notes can set "icon"; move structure to notes/zh.md'
                    );
                }
                if (mysteryMetadata.has('icon')) {
                    fail(sourcePath, lineNo, 'duplicate icon field');
                }
                const value = icon[1].trim();
                if (!(MYSTERY_ICONS as readonly string[]).includes(value)) {
                    fail(
                        sourcePath,
                        lineNo,
                        `unknown mystery icon "${value}"; use one of ${MYSTERY_ICONS.join(', ')}`
                    );
                }
                mysteryMetadata.add('icon');
                currentMystery.icon = value as MysteryIcon;
                currentMystery.iconLine = lineNo;
                continue;
            }
            const title = TITLE_RE.exec(line);
            if (title) {
                if (mysteryMetadata.has('title')) {
                    fail(sourcePath, lineNo, 'duplicate title field');
                }
                mysteryMetadata.add('title');
                currentMystery.title = title[1].trim();
                currentMystery.titleLine = lineNo;
                continue;
            }
            const question = QUESTION_RE.exec(line);
            if (question) {
                if (mysteryMetadata.has('question')) {
                    fail(sourcePath, lineNo, 'duplicate question field');
                }
                mysteryMetadata.add('question');
                currentMystery.question = question[1].trim();
                currentMystery.questionLine = lineNo;
                continue;
            }
            const answer = ANSWER_RE.exec(line);
            if (answer) {
                if (mysteryMetadata.has('answer')) {
                    fail(sourcePath, lineNo, 'duplicate answer field');
                }
                mysteryMetadata.add('answer');
                currentMystery.answer = answer[1].trim();
                currentMystery.answerLine = lineNo;
                continue;
            }
            if (line.startsWith('-')) {
                const clue = FACT_LINE_RE.exec(line);
                if (!clue) {
                    fail(
                        sourcePath,
                        lineNo,
                        `malformed clue line "${line}"; expected "- <clue_id>: <text>"`
                    );
                }
                const clueId = clue[1];
                if (!FACT_ID_RE.test(clueId)) {
                    fail(
                        sourcePath,
                        lineNo,
                        `invalid clue id "${clueId}"; use lowercase snake_case`
                    );
                }
                if (
                    RESERVED_OBJECT_PROPERTY_NAMES.has(clueId) ||
                    RESERVED_MYSTERY_CLUE_IDS.has(clueId)
                ) {
                    fail(
                        sourcePath,
                        lineNo,
                        `clue id "${clueId}" is reserved and cannot be used as a plain-record key`
                    );
                }
                if (currentClues.has(clueId)) {
                    fail(
                        sourcePath,
                        lineNo,
                        `duplicate clue "${clueId}" for mystery "${currentMystery.id}"`
                    );
                }
                const text = clue[2].trim();
                if (!text) {
                    fail(sourcePath, lineNo, `clue "${clueId}" has no text`);
                }
                currentClues.add(clueId);
                currentMystery.clues.push({
                    id: clueId,
                    text,
                    line: lineNo,
                });
                continue;
            }
            fail(sourcePath, lineNo, `unrecognized notes line "${line}"`);
        }

        if (!current) {
            fail(
                sourcePath,
                lineNo,
                'content before the first "## character_id" section'
            );
        }

        const hidden = HIDDEN_RE.exec(line);
        if (hidden) {
            if (metadata.has('hidden')) {
                fail(sourcePath, lineNo, 'duplicate hidden field');
            }
            if (locale !== 'zh') {
                fail(
                    sourcePath,
                    lineNo,
                    'only zh notes can set "hidden"; move structure to notes/zh.md'
                );
            }
            if (hidden[1].trim() !== 'true') {
                fail(sourcePath, lineNo, 'hidden must be exactly "true"');
            }
            metadata.add('hidden');
            current.hidden = true;
            continue;
        }

        const knownAs = KNOWN_AS_RE.exec(line);
        if (knownAs) {
            if (metadata.has('known-as')) {
                fail(sourcePath, lineNo, 'duplicate known-as field');
            }
            metadata.add('known-as');
            current.knownAs = knownAs[1].trim();
            current.knownAsLine = lineNo;
            continue;
        }

        const name = NAME_RE.exec(line);
        if (name) {
            if (locale === 'zh') {
                fail(
                    sourcePath,
                    lineNo,
                    'zh notes take canonical names from docs/characters.md; remove "name:"'
                );
            }
            if (metadata.has('name')) {
                fail(sourcePath, lineNo, 'duplicate name field');
            }
            metadata.add('name');
            current.name = name[1].trim();
            current.nameLine = lineNo;
            continue;
        }

        const nameAliases = NAME_ALIASES_RE.exec(line);
        if (nameAliases) {
            if (locale !== 'zh') {
                fail(
                    sourcePath,
                    lineNo,
                    'only zh notes can set "name-aliases"; move structure to notes/zh.md'
                );
            }
            if (metadata.has('name-aliases')) {
                fail(sourcePath, lineNo, 'duplicate name-aliases field');
            }
            const aliases = nameAliases[1]
                .split(',')
                .map(s => s.trim())
                .filter(s => s.length > 0);
            if (aliases.length === 0) {
                fail(
                    sourcePath,
                    lineNo,
                    'name-aliases must list at least one comma-separated alias'
                );
            }
            metadata.add('name-aliases');
            current.nameAliases = aliases;
            current.nameAliasesLine = lineNo;
            continue;
        }

        if (line.startsWith('-')) {
            const fact = FACT_LINE_RE.exec(line);
            if (!fact) {
                fail(
                    sourcePath,
                    lineNo,
                    `malformed fact line "${line}"; expected "- <fact_id>: <text>"`
                );
            }
            const id = fact[1];
            if (!FACT_ID_RE.test(id)) {
                fail(
                    sourcePath,
                    lineNo,
                    `invalid fact id "${id}"; use lowercase snake_case`
                );
            }
            if (
                RESERVED_OBJECT_PROPERTY_NAMES.has(id) ||
                RESERVED_NOTE_FACT_IDS.has(id)
            ) {
                fail(
                    sourcePath,
                    lineNo,
                    `fact id "${id}" is reserved and cannot be used as a plain-record key`
                );
            }
            if (currentFacts.has(id)) {
                fail(
                    sourcePath,
                    lineNo,
                    `duplicate fact "${id}" for character "${current.id}"`
                );
            }
            const text = fact[2].trim();
            if (!text) {
                fail(sourcePath, lineNo, `fact "${id}" has no text`);
            }
            currentFacts.add(id);
            current.facts.push({ id, text, line: lineNo });
            continue;
        }

        fail(sourcePath, lineNo, `unrecognized notes line "${line}"`);
    }

    return {
        characters,
        mysteries,
        endings,
        getById: id => byId.get(id),
        getMysteryById: id => mysteryById.get(id),
    };
}
