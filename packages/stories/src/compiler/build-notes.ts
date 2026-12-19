import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
    StoryMystery,
    StoryMysteryEvent,
    StoryNoteCharacter,
    StoryNoteEvent,
    StoryNotes,
    StoryNoteText,
} from '../notes-types';
import type { SceneIR } from './ir';
import { unlockTargetLabel } from './ir';
import type { MirrorLocale } from './localize';
import type { ParsedCharacterDirectory } from './parse-characters';
import { parseNotesMarkdown, type ParsedNotes } from './parse-notes';
import { DEFAULT_SUFFIX_RE, stripSuffix } from './resolve-character';
import type { StoryEnding } from '../story-stats';

const NARRATOR_ID = 'narrator';

export interface StoryNotesFiles {
    zh?: ParsedNotes;
    en?: ParsedNotes;
    ja?: ParsedNotes;
}

export interface CompileStoryNotesOptions {
    files: StoryNotesFiles;
    storyId: string;
    scenes: SceneIR[];
    mirrors?: Partial<Record<MirrorLocale, SceneIR[]>>;
    charDir: ParsedCharacterDirectory;
    suffixRegex?: RegExp;
}

function readNotesFile(
    rawDir: string,
    locale: 'zh' | MirrorLocale
): ParsedNotes | undefined {
    const sourcePath = `notes/${locale}.md`;
    const fullPath = join(rawDir, sourcePath);
    if (!existsSync(fullPath)) return undefined;
    return parseNotesMarkdown(
        readFileSync(fullPath, 'utf8'),
        sourcePath,
        locale
    );
}

/** Reads `notes/{zh,en,ja}.md` once for both notes and ending compilers. */
export function readStoryNotesFiles(rawDir: string): StoryNotesFiles {
    const zh = readNotesFile(rawDir, 'zh');
    const en = readNotesFile(rawDir, 'en');
    const ja = readNotesFile(rawDir, 'ja');
    if (!zh && (en || ja)) {
        throw new Error(
            `[story-compiler] notes/${en ? 'en' : 'ja'}.md exists without notes/zh.md`
        );
    }
    return { zh, en, ja };
}

function textWithFallback(
    zh: string,
    en: string | undefined,
    ja: string | undefined
): StoryNoteText {
    return { zh, en: en ?? zh, ja: ja ?? zh };
}

function labelOf(
    scene: SceneIR,
    entryIndex: number,
    mirror: Partial<Record<MirrorLocale, SceneIR[]>> | undefined,
    locale: MirrorLocale
): string {
    const translated = mirror?.[locale]?.find(s => s.id === scene.id);
    return translated?.entries[entryIndex]?.displayName ?? '';
}

/**
 * Compiles `raw/<story>/notes/{zh,en,ja}.md` plus the Chinese dialogue unlock
 * fences into the compact runtime notes contract. zh defines every character,
 * fact and structural flag; en/ja only override text. Returns undefined when
 * the story has no notes source.
 */
export function compileStoryNotes(
    opts: CompileStoryNotesOptions
): StoryNotes | undefined {
    const { zh, en, ja } = opts.files;

    if (!zh) {
        for (const scene of opts.scenes) {
            for (const [entryIndex, entry] of scene.entries.entries()) {
                const firstUnlock = entry.unlocks?.[0];
                if (firstUnlock) {
                    throw new Error(
                        `[story-compiler] ${scene.sourcePath}:${firstUnlock.line}: unlock marker "${unlockTargetLabel(firstUnlock)}" at entry ${entryIndex + 1} but the story has no notes/zh.md`
                    );
                }
            }
        }
        return undefined;
    }

    for (const [locale, parsed] of [
        ['zh', zh],
        ['en', en],
        ['ja', ja],
    ] as const) {
        const narrator = parsed?.getById(NARRATOR_ID);
        if (narrator) {
            throw new Error(
                `[story-compiler] notes/${locale}.md:${narrator.line}: "${NARRATOR_ID}" cannot have a notes section`
            );
        }
    }

    const enById = new Map((en?.characters ?? []).map(s => [s.id, s]));
    const jaById = new Map((ja?.characters ?? []).map(s => [s.id, s]));

    const suffixRegex = opts.suffixRegex ?? DEFAULT_SUFFIX_RE;
    const strip = (label: string) =>
        stripSuffix(label, suffixRegex) || label.trim();
    const characters: StoryNoteCharacter[] = [];
    const nameLabelsById = new Map<string, Set<string>>();
    const zhById = new Map(zh.characters.map(s => [s.id, s]));

    for (const section of zh.characters) {
        const info = opts.charDir.getById(section.id);
        if (!info) {
            throw new Error(
                `[story-compiler] notes/zh.md:${section.line}: unknown character "${section.id}"; add it to docs/characters.md or remove the section`
            );
        }
        const revealNames = new Set<string>([strip(info.name)]);
        for (const alias of section.nameAliases ?? []) {
            if (opts.charDir.getIdByName(alias) !== section.id) {
                throw new Error(
                    `[story-compiler] notes/zh.md:${section.nameAliasesLine}: name-alias "${alias}" does not resolve to character "${section.id}" in docs/characters.md`
                );
            }
            revealNames.add(strip(alias));
        }
        nameLabelsById.set(section.id, revealNames);
        const enSection = enById.get(section.id);
        const jaSection = jaById.get(section.id);

        for (const [locale, mirrorSection] of [
            ['en', enSection],
            ['ja', jaSection],
        ] as const) {
            if (
                mirrorSection?.knownAs !== undefined &&
                section.knownAs === undefined
            ) {
                throw new Error(
                    `[story-compiler] notes/${locale}.md:${mirrorSection.knownAsLine}: known-as can only be declared in zh.md`
                );
            }
        }

        const facts = section.facts.map(fact => {
            const enText = enSection?.facts.find(f => f.id === fact.id)?.text;
            const jaText = jaSection?.facts.find(f => f.id === fact.id)?.text;
            return {
                id: fact.id,
                text: textWithFallback(fact.text, enText, jaText),
            };
        });

        characters.push({
            id: section.id,
            hidden: section.hidden,
            name: textWithFallback(info.name, enSection?.name, jaSection?.name),
            ...(section.knownAs !== undefined
                ? {
                      knownAs: textWithFallback(
                          section.knownAs,
                          enSection?.knownAs,
                          jaSection?.knownAs
                      ),
                  }
                : {}),
            facts,
        });
    }

    for (const [locale, parsed] of [
        ['en', en],
        ['ja', ja],
    ] as const) {
        for (const section of parsed?.characters ?? []) {
            const zhSection = zhById.get(section.id);
            if (!zhSection) {
                throw new Error(
                    `[story-compiler] notes/${locale}.md:${section.line}: orphan character "${section.id}"; add it to notes/zh.md first`
                );
            }
            for (const fact of section.facts) {
                if (!zhSection.facts.some(f => f.id === fact.id)) {
                    throw new Error(
                        `[story-compiler] notes/${locale}.md:${fact.line}: orphan fact "${fact.id}" for character "${section.id}"`
                    );
                }
            }
        }
    }

    const noteById = new Map(characters.map(c => [c.id, c]));
    const events: StoryNoteEvent[] = [];
    const mysteryEvents: StoryMysteryEvent[] = [];
    const seenSpeech = new Set<string>();
    const seenName = new Set<string>();
    const explicitMet = new Set<string>();

    for (const section of zh.mysteries) {
        if (section.icon === undefined) {
            throw new Error(
                `[story-compiler] notes/zh.md:${section.line}: mystery "${section.id}" needs an "icon:" line`
            );
        }
        if (section.title === undefined) {
            throw new Error(
                `[story-compiler] notes/zh.md:${section.line}: mystery "${section.id}" needs a "title:" line`
            );
        }
        if (section.question === undefined) {
            throw new Error(
                `[story-compiler] notes/zh.md:${section.line}: mystery "${section.id}" needs a "question:" line`
            );
        }
    }

    const zhMysteryById = new Map(zh.mysteries.map(m => [m.id, m]));
    const enMysteryById = new Map((en?.mysteries ?? []).map(m => [m.id, m]));
    const jaMysteryById = new Map((ja?.mysteries ?? []).map(m => [m.id, m]));

    for (const [locale, parsed] of [
        ['en', en],
        ['ja', ja],
    ] as const) {
        for (const section of parsed?.mysteries ?? []) {
            const zhSection = zhMysteryById.get(section.id);
            if (!zhSection) {
                throw new Error(
                    `[story-compiler] notes/${locale}.md:${section.line}: orphan mystery "${section.id}"; add it to notes/zh.md first`
                );
            }
            if (
                section.answer !== undefined &&
                zhSection.answer === undefined
            ) {
                throw new Error(
                    `[story-compiler] notes/${locale}.md:${section.answerLine}: answer can only be declared in zh.md`
                );
            }
            for (const clue of section.clues) {
                if (!zhSection.clues.some(c => c.id === clue.id)) {
                    throw new Error(
                        `[story-compiler] notes/${locale}.md:${clue.line}: orphan clue "${clue.id}" for mystery "${section.id}"`
                    );
                }
            }
        }
    }

    const mysteries: StoryMystery[] = zh.mysteries.map(section => {
        const enSection = enMysteryById.get(section.id);
        const jaSection = jaMysteryById.get(section.id);
        return {
            id: section.id,
            icon: section.icon!,
            title: textWithFallback(
                section.title!,
                enSection?.title,
                jaSection?.title
            ),
            question: textWithFallback(
                section.question!,
                enSection?.question,
                jaSection?.question
            ),
            ...(section.answer !== undefined
                ? {
                      answer: textWithFallback(
                          section.answer,
                          enSection?.answer,
                          jaSection?.answer
                      ),
                  }
                : {}),
            clues: section.clues.map(clue => {
                const enText = enSection?.clues.find(
                    c => c.id === clue.id
                )?.text;
                const jaText = jaSection?.clues.find(
                    c => c.id === clue.id
                )?.text;
                return {
                    id: clue.id,
                    text: textWithFallback(clue.text, enText, jaText),
                };
            }),
        };
    });
    const mysteryById = new Map(mysteries.map(m => [m.id, m]));

    for (const scene of opts.scenes) {
        for (const [entryIndex, entry] of scene.entries.entries()) {
            const noteCharacter = noteById.get(entry.characterId);
            if (noteCharacter) {
                const sceneKey = `${entry.characterId}:${scene.id}`;
                if (!seenSpeech.has(sceneKey)) {
                    seenSpeech.add(sceneKey);
                    const zhLabel = strip(entry.displayName);
                    events.push({
                        sceneId: scene.id,
                        entryIndex,
                        characterId: entry.characterId,
                        kind: 'speech',
                        labels: {
                            zh: zhLabel,
                            en: strip(
                                labelOf(
                                    scene,
                                    entryIndex,
                                    opts.mirrors,
                                    'en'
                                ) || entry.displayName
                            ),
                            ja: strip(
                                labelOf(
                                    scene,
                                    entryIndex,
                                    opts.mirrors,
                                    'ja'
                                ) || entry.displayName
                            ),
                        },
                    });
                }
                if (
                    !seenName.has(sceneKey) &&
                    nameLabelsById
                        .get(entry.characterId)
                        ?.has(strip(entry.displayName))
                ) {
                    seenName.add(sceneKey);
                    events.push({
                        sceneId: scene.id,
                        entryIndex,
                        characterId: entry.characterId,
                        kind: 'name',
                    });
                }
            }

            const emittedAtEntry = new Set<string>();
            for (const target of entry.unlocks ?? []) {
                if (!('characterId' in target)) {
                    const mystery = mysteryById.get(target.mysteryId);
                    if (!mystery) {
                        throw new Error(
                            `[story-compiler] ${scene.sourcePath}:${target.line}: unlock target "${unlockTargetLabel(target)}" at entry ${entryIndex + 1} references unknown mystery "${target.mysteryId}"`
                        );
                    }
                    if (
                        target.kind === 'clue' &&
                        !mystery.clues.some(c => c.id === target.clueId)
                    ) {
                        throw new Error(
                            `[story-compiler] ${scene.sourcePath}:${target.line}: unlock target "${unlockTargetLabel(target)}" at entry ${entryIndex + 1} references clue "${target.clueId}" which is not defined for mystery "${target.mysteryId}"`
                        );
                    }
                    if (
                        target.kind === 'answer' &&
                        mystery.answer === undefined
                    ) {
                        throw new Error(
                            `[story-compiler] ${scene.sourcePath}:${target.line}: unlock target "${unlockTargetLabel(target)}" at entry ${entryIndex + 1} references an answer which is not defined for mystery "${target.mysteryId}"`
                        );
                    }
                    const mysteryKey = `${target.mysteryId}:${target.kind}:${target.clueId ?? ''}`;
                    if (emittedAtEntry.has(`mystery:${mysteryKey}`)) continue;
                    emittedAtEntry.add(`mystery:${mysteryKey}`);
                    mysteryEvents.push({
                        sceneId: scene.id,
                        entryIndex,
                        mysteryId: target.mysteryId,
                        kind: target.kind,
                        ...(target.kind === 'clue'
                            ? { clueId: target.clueId }
                            : {}),
                    });
                    continue;
                }
                const targetCharacter = noteById.get(target.characterId);
                if (!targetCharacter) {
                    throw new Error(
                        opts.charDir.getById(target.characterId)
                            ? `[story-compiler] ${scene.sourcePath}:${target.line}: unlock target "${unlockTargetLabel(target)}" at entry ${entryIndex + 1} references character "${target.characterId}" with no notes section`
                            : `[story-compiler] ${scene.sourcePath}:${target.line}: unlock target "${unlockTargetLabel(target)}" at entry ${entryIndex + 1} references unknown character "${target.characterId}"`
                    );
                }
                if (
                    target.kind === 'fact' &&
                    !targetCharacter.facts.some(f => f.id === target.factId)
                ) {
                    throw new Error(
                        `[story-compiler] ${scene.sourcePath}:${target.line}: unlock target "${unlockTargetLabel(target)}" at entry ${entryIndex + 1} references fact "${target.factId}" which is not defined for character "${target.characterId}"`
                    );
                }
                const key = `${target.characterId}:${target.kind}:${target.factId ?? ''}`;
                if (emittedAtEntry.has(key)) continue;
                emittedAtEntry.add(key);
                if (target.kind === 'met') {
                    explicitMet.add(target.characterId);
                }
                events.push({
                    sceneId: scene.id,
                    entryIndex,
                    characterId: target.characterId,
                    kind: target.kind,
                    ...(target.kind === 'fact'
                        ? { factId: target.factId }
                        : {}),
                });
            }
        }
    }

    for (const character of characters) {
        const section = zhById.get(character.id)!;
        if (!events.some(e => e.characterId === character.id)) {
            throw new Error(
                `[story-compiler] notes/zh.md:${section.line}: character "${character.id}" can never be met by any speech, .met, .name or fact marker`
            );
        }
        for (const fact of character.facts) {
            const unlocked = events.some(
                e =>
                    e.kind === 'fact' &&
                    e.characterId === character.id &&
                    e.factId === fact.id
            );
            if (!unlocked) {
                const factLine = section.facts.find(
                    f => f.id === fact.id
                )!.line;
                throw new Error(
                    `[story-compiler] notes/zh.md:${factLine}: fact "${fact.id}" is never unlocked by an unlock fence for character "${character.id}"`
                );
            }
        }
        if (character.knownAs !== undefined && !explicitMet.has(character.id)) {
            throw new Error(
                `[story-compiler] notes/zh.md:${section.knownAsLine}: known-as requires at least one explicit .met marker for character "${character.id}"`
            );
        }
    }

    for (const mystery of mysteries) {
        const section = zhMysteryById.get(mystery.id)!;
        if (!mysteryEvents.some(e => e.mysteryId === mystery.id)) {
            throw new Error(
                `[story-compiler] notes/zh.md:${section.line}: mystery "${mystery.id}" is never opened by any mystery marker`
            );
        }
        for (const clue of mystery.clues) {
            const unlocked = mysteryEvents.some(
                e =>
                    e.kind === 'clue' &&
                    e.mysteryId === mystery.id &&
                    e.clueId === clue.id
            );
            if (!unlocked) {
                const clueLine = section.clues.find(
                    c => c.id === clue.id
                )!.line;
                throw new Error(
                    `[story-compiler] notes/zh.md:${clueLine}: clue "${clue.id}" is never unlocked by a mystery marker for mystery "${mystery.id}"`
                );
            }
        }
        if (
            mystery.answer !== undefined &&
            !mysteryEvents.some(
                e => e.kind === 'answer' && e.mysteryId === mystery.id
            )
        ) {
            throw new Error(
                `[story-compiler] notes/zh.md:${section.answerLine}: answer of mystery "${mystery.id}" is never unlocked by a mystery.${mystery.id}.answer marker`
            );
        }
    }

    if (zh.characters.length === 0 && zh.mysteries.length === 0) {
        return undefined;
    }

    return {
        storyId: opts.storyId,
        characters,
        events,
        mysteries,
        mysteryEvents,
    };
}

/** Compiles the authored `## ending:<scene id>` list, validating zh structure
 *  and falling en/ja text back to zh per field. */
export function compileStoryEndings(
    files: StoryNotesFiles,
    scenes: SceneIR[]
): StoryEnding[] {
    const { zh, en, ja } = files;
    if (!zh) return [];

    const sceneById = new Map(scenes.map(s => [s.id, s]));
    const zhById = new Map(zh.endings.map(e => [e.id, e]));
    const enById = new Map((en?.endings ?? []).map(e => [e.id, e]));
    const jaById = new Map((ja?.endings ?? []).map(e => [e.id, e]));

    for (const section of zh.endings) {
        if (section.title === undefined) {
            throw new Error(
                `[story-compiler] notes/zh.md:${section.line}: ending "${section.id}" needs a "title:" line`
            );
        }
        const scene = sceneById.get(section.id);
        if (!scene || scene.next !== null) {
            throw new Error(
                `[story-compiler] notes/zh.md:${section.line}: ending "${section.id}" is not a terminal scene`
            );
        }
    }

    for (const [locale, parsed] of [
        ['en', en],
        ['ja', ja],
    ] as const) {
        for (const section of parsed?.endings ?? []) {
            const zhSection = zhById.get(section.id);
            if (!zhSection) {
                throw new Error(
                    `[story-compiler] notes/${locale}.md:${section.line}: orphan ending "${section.id}"; add it to notes/zh.md first`
                );
            }
            if (
                section.summary !== undefined &&
                zhSection.summary === undefined
            ) {
                throw new Error(
                    `[story-compiler] notes/${locale}.md:${section.summaryLine}: summary can only be declared in zh.md`
                );
            }
        }
    }

    return zh.endings.map(section => {
        const enSection = enById.get(section.id);
        const jaSection = jaById.get(section.id);
        return {
            id: section.id,
            title: textWithFallback(
                section.title!,
                enSection?.title,
                jaSection?.title
            ),
            ...(section.summary !== undefined
                ? {
                      summary: textWithFallback(
                          section.summary,
                          enSection?.summary,
                          jaSection?.summary
                      ),
                  }
                : {}),
        };
    });
}
