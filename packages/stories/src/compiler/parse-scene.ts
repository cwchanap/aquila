import type { DialogueEntryIR, NoteUnlockTargetIR } from './ir';
import type { ResolvedCharacter } from './config';
import { BACKGROUND_ID_RE } from './background-prompts';

const HEADER_RE = /^\*\*(.+?)\*\*(?:\s*\[([^\]]+)\])?[：:]\s*([\s\S]*)$/;
// ```bg\n<background id>\n```: the prompt lives in docs/backgrounds/*.yaml
const BG_BLOCK_RE = /^```bg(?:[ \t]+(\S+))?[ \t]*\n([\s\S]*?)\n```$/;
// ```unlock\n<character_id>.<met|name|fact_id>\n```
const UNLOCK_BLOCK_RE = /^```unlock[ \t]*\n([\s\S]*?)\n```$/;
const UNLOCK_TARGET_RE = /^([A-Za-z0-9_]+)\.([a-z0-9_]+)$/;
// ```unlock\nmystery.<mystery_id>.<open|answer|clue_id>\n```
const MYSTERY_UNLOCK_TARGET_RE = /^mystery\.([a-z0-9_]+)\.([a-z0-9_]+)$/;

function parseUnlockBody(body: string, sourcePath: string): NoteUnlockTargetIR {
    const trimmed = body.trim();
    const mystery = MYSTERY_UNLOCK_TARGET_RE.exec(trimmed);
    if (mystery) {
        const mysteryId = mystery[1];
        const terminal = mystery[2];
        if (terminal === 'open') return { mysteryId, kind: 'open' };
        if (terminal === 'answer') return { mysteryId, kind: 'answer' };
        return { mysteryId, kind: 'clue', clueId: terminal };
    }
    const match = UNLOCK_TARGET_RE.exec(trimmed);
    if (!match) {
        throw new Error(
            `[story-compiler] ${sourcePath}: malformed unlock target "${trimmed}"; write <character_id>.<met|name|fact_id> or mystery.<mystery_id>.<open|answer|clue_id> inside the block`
        );
    }
    const characterId = match[1];
    const target = match[2];
    if (target === 'met') return { characterId, kind: 'met' };
    if (target === 'name') return { characterId, kind: 'name' };
    return { characterId, kind: 'fact', factId: target };
}

function unlockTargetLabel(target: NoteUnlockTargetIR): string {
    if ('characterId' in target) {
        return target.kind === 'fact'
            ? `${target.characterId}.${target.factId}`
            : `${target.characterId}.${target.kind}`;
    }
    return target.kind === 'clue'
        ? `mystery.${target.mysteryId}.${target.clueId}`
        : `mystery.${target.mysteryId}.${target.kind}`;
}

function parseBgBlock(
    name: string | undefined,
    body: string,
    sourcePath: string
): string {
    const id = body.trim();
    if (name !== undefined) {
        throw new Error(
            `[story-compiler] ${sourcePath}: a bg block takes no fence name ("bg ${name}"); write \`\`\`bg and the background id alone, and move the prompt to docs/backgrounds/<act path>.yaml`
        );
    }
    if (!BACKGROUND_ID_RE.test(id)) {
        const flat = id.replace(/\s+/g, ' ');
        const shown = flat.length > 60 ? `${flat.slice(0, 60)}...` : flat;
        throw new Error(
            `[story-compiler] ${sourcePath}: a bg block holds one background id, not "${shown}"; move any prompt to docs/backgrounds/<act path>.yaml and write the id (to show an image again, write its id again)`
        );
    }
    return id;
}

function applyBackground(
    entry: DialogueEntryIR,
    backgroundId: string | undefined
): void {
    if (backgroundId !== undefined) entry.backgroundId = backgroundId;
}

function applyUnlocks(
    entry: DialogueEntryIR,
    unlocks: NoteUnlockTargetIR[] | undefined
): void {
    if (unlocks === undefined || unlocks.length === 0) return;
    entry.unlocks = unlocks;
}
const SFX_BLOCK_RE =
    /^```sfx[ \t]*\n[ \t]*([a-z0-9]+(?:-[a-z0-9]+)*)[ \t]*\n```$/;
const BGM_BLOCK_RE =
    /^```bgm[ \t]*\n[ \t]*(stop|[a-z0-9]+(?:-[a-z0-9]+)*)[ \t]*\n```$/;

export interface ParseSceneResult {
    title?: string;
    entries: DialogueEntryIR[];
}

export function parseScene(
    markdown: string,
    resolveCharacter: (name: string) => ResolvedCharacter | undefined,
    sourcePath: string,
    defaultSpeaker?: ResolvedCharacter
): ParseSceneResult {
    const text = markdown.replace(/\r\n/g, '\n');
    const blocks = text
        .split(/\n\s*\n/)
        .map(b => b.trim())
        .filter(Boolean);

    let title: string | undefined;
    const entries: DialogueEntryIR[] = [];
    let pendingBg: string | undefined;
    let pendingSfx: string | undefined;
    let pendingBgm: string | null | undefined;
    let pendingUnlocks: NoteUnlockTargetIR[] | undefined;

    for (const block of blocks) {
        // A fence sharing a paragraph with dialogue or a heading would otherwise
        // be folded into that text, or swallowed whole by the title branch.
        // Detect and reject before either path can hide the marker.
        const containsUnlockFence = /^\s*```unlock/m.test(block);
        if (containsUnlockFence && !UNLOCK_BLOCK_RE.test(block)) {
            throw new Error(
                `[story-compiler] ${sourcePath}: malformed unlock block; expected one <character_id>.<met|name|fact_id> or mystery.<mystery_id>.<open|answer|clue_id> target on its own line inside a blank-line-separated \`\`\`unlock block:\n${block}`
            );
        }
        if (block.startsWith('# ')) {
            title = block.slice(2).trim();
            continue;
        }
        // Horizontal-rule separators (scene breaks) are not dialogue.
        if (/^-{3,}$/.test(block)) continue;
        const bgMatch = BG_BLOCK_RE.exec(block);
        if (bgMatch) {
            if (pendingBg !== undefined) {
                throw new Error(
                    `[story-compiler] ${sourcePath}: pending bg was not consumed before another bg block`
                );
            }
            pendingBg = parseBgBlock(bgMatch[1], bgMatch[2], sourcePath);
            continue;
        }
        if (block.startsWith('```bg') && !block.startsWith('```bgm')) {
            throw new Error(
                `[story-compiler] ${sourcePath}: invalid bg block; expected \`\`\`bg followed by one background id on its own line`
            );
        }
        const sfxMatch = SFX_BLOCK_RE.exec(block);
        if (sfxMatch) {
            if (pendingSfx !== undefined) {
                throw new Error(
                    `[story-compiler] ${sourcePath}: pending sfx "${pendingSfx}" was not consumed before another sfx block`
                );
            }
            pendingSfx = sfxMatch[1];
            continue;
        }
        if (block.startsWith('```sfx')) {
            throw new Error(
                `[story-compiler] ${sourcePath}: invalid sfx block; expected one lowercase hyphenated cue key`
            );
        }
        const bgmMatch = BGM_BLOCK_RE.exec(block);
        if (bgmMatch) {
            if (pendingBgm !== undefined) {
                throw new Error(
                    `[story-compiler] ${sourcePath}: pending bgm was not consumed before another bgm block`
                );
            }
            const token = bgmMatch[1];
            if (token === 'stop') {
                pendingBgm = null;
            } else {
                pendingBgm = token;
            }
            continue;
        }
        if (block.startsWith('```bgm')) {
            throw new Error(
                `[story-compiler] ${sourcePath}: invalid bgm block; expected one lowercase hyphenated cue key or stop`
            );
        }
        const unlockMatch = UNLOCK_BLOCK_RE.exec(block);
        if (unlockMatch) {
            const target = parseUnlockBody(unlockMatch[1], sourcePath);
            (pendingUnlocks ??= []).push(target);
            continue;
        }
        const oneLine = block.replace(/\n+/g, ' ').trim();
        const m = HEADER_RE.exec(oneLine);
        if (!m) {
            // Non-header paragraph (forum post, news article, bold marker like
            // **<完>**). With a defaultSpeaker, render it as narration; otherwise
            // it is a malformed scene and we fail loudly.
            if (defaultSpeaker) {
                const wrapped = /^\*\*([\s\S]+)\*\*$/.exec(oneLine);
                const narration: DialogueEntryIR = {
                    characterId: defaultSpeaker.id,
                    displayName: defaultSpeaker.displayName,
                    dialogue: (wrapped ? wrapped[1] : oneLine).trim(),
                    ...(pendingSfx !== undefined ? { sfx: pendingSfx } : {}),
                    ...(pendingBgm !== undefined ? { bgm: pendingBgm } : {}),
                };
                applyBackground(narration, pendingBg);
                applyUnlocks(narration, pendingUnlocks);
                entries.push(narration);
                pendingBg = undefined;
                pendingSfx = undefined;
                pendingBgm = undefined;
                pendingUnlocks = undefined;
                continue;
            }
            throw new Error(
                `[story-compiler] ${sourcePath}: unrecognized paragraph (no "**name**：" header):\n${block}`
            );
        }
        const name = m[1].trim();
        const expressionKey = m[2]?.trim().toLowerCase();
        const dialogue = m[3].trim();
        const resolved = resolveCharacter(name);
        if (!resolved) {
            throw new Error(
                `[story-compiler] ${sourcePath}: unknown character "${name}"`
            );
        }
        const entry: DialogueEntryIR = {
            characterId: resolved.id,
            displayName: resolved.displayName,
            dialogue,
        };
        applyBackground(entry, pendingBg);
        applyUnlocks(entry, pendingUnlocks);
        pendingBg = undefined;
        pendingUnlocks = undefined;
        if (pendingSfx !== undefined) {
            entry.sfx = pendingSfx;
            pendingSfx = undefined;
        }
        if (pendingBgm !== undefined) {
            entry.bgm = pendingBgm;
            pendingBgm = undefined;
        }
        if (expressionKey) {
            entry.expressionKey = expressionKey;
        }
        entries.push(entry);
    }

    if (pendingSfx !== undefined) {
        throw new Error(
            `[story-compiler] ${sourcePath}: unconsumed sfx "${pendingSfx}" at end of scene`
        );
    }
    if (pendingBgm !== undefined) {
        throw new Error(
            `[story-compiler] ${sourcePath}: unconsumed bgm at end of scene`
        );
    }
    if (pendingBg !== undefined) {
        throw new Error(
            `[story-compiler] ${sourcePath}: unconsumed bg block at end of scene`
        );
    }
    if (pendingUnlocks !== undefined) {
        throw new Error(
            `[story-compiler] ${sourcePath}: unconsumed unlock "${unlockTargetLabel(pendingUnlocks[0])}" at end of scene`
        );
    }

    return { title, entries };
}
