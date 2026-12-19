import type { AssetManifest } from './resolve-assets';
import type { StoryEnding, StoryStats } from '../story-stats';
import type { MirrorLocale } from './localize';
import type { StoryNotes } from '../notes-types';

/** A character unlock fence target; never emitted into a dialogue entry. */
interface CharacterUnlockTargetIR {
    characterId: string;
    kind: 'met' | 'name' | 'fact';
    factId?: string;
    /** 1-based Markdown line of the unlock fence; compiler diagnostics
     *  only — never emitted into a payload. */
    line: number;
}

/** A mystery unlock fence target (`mystery.<id>.<open|answer|clue_id>`). */
interface MysteryUnlockTargetIR {
    mysteryId: string;
    kind: 'open' | 'clue' | 'answer';
    clueId?: string;
    /** 1-based Markdown line of the unlock fence; compiler diagnostics
     *  only — never emitted into a payload. */
    line: number;
}

/** A source-only unlock fence target; never emitted into a dialogue entry. */
export type NoteUnlockTargetIR =
    CharacterUnlockTargetIR | MysteryUnlockTargetIR;

/** `<character_id>.<met|name|fact_id>` or `mystery.<id>.<terminal>` label,
 *  shared by the parser and the notes compiler so their diagnostics cannot
 *  drift. */
export function unlockTargetLabel(target: NoteUnlockTargetIR): string {
    if ('characterId' in target) {
        return target.kind === 'fact'
            ? `${target.characterId}.${target.factId}`
            : `${target.characterId}.${target.kind}`;
    }
    return target.kind === 'clue'
        ? `mystery.${target.mysteryId}.${target.clueId}`
        : `mystery.${target.mysteryId}.${target.kind}`;
}

export interface DialogueEntryIR {
    // Always concrete: the parser resolves every "**name**：" line to a character id
    // string (narrator included, via 旁白 → 'narrator') and throws on unknowns,
    // so unlike the runtime DialogueEntry this is never speakerless.
    characterId: string;
    // Speaker label to display for this line: the as-written header, or a
    // canonicalized form for misspelled/verbose source labels.
    displayName: string;
    dialogue: string;
    /** Unlock fences immediately preceding this entry. Compiler-only: the
     *  scene emitter ignores them and they become notes events instead. */
    unlocks?: NoteUnlockTargetIR[];
    sfx?: string;
    bgm?: string | null;
    /** Id of the background a ```bg block shows from here on. Its prompt
     *  lives in `docs/backgrounds/*.yaml`; the id is also the image's R2 key. */
    backgroundId?: string;
    expressionKey?: string;
    /** The background in view for this entry: the last cue's id, carried
     *  forward to the following lines by the asset resolver. */
    background?: string;
    portrait?: string;
}

export interface SceneIR {
    id: string;
    title?: string;
    entries: DialogueEntryIR[];
    next: string | null;
    sourcePath: string;
}

export interface ChoiceOptionIR {
    optionId: string;
    nextScene: string;
}

export interface ChoiceIR {
    choiceId: string;
    fromSceneId: string;
    options: ChoiceOptionIR[];
}

export interface StoryIR {
    storyId: string;
    name: string;
    start: string;
    scenes: SceneIR[];
    choices: ChoiceIR[];
    assetManifest?: AssetManifest;
    /** Translated scenes from each `<locale>/` mirror tree, in `scenes`
     *  order; scenes without a translated file are left out and read the zh
     *  text. A locale with no mirror tree is absent. */
    mirrors?: Partial<Record<MirrorLocale, SceneIR[]>>;
    /** Compiled character notes, absent when the story has no notes/zh.md. */
    notes?: StoryNotes;
    /** Authored ending list in zh section order. */
    endings?: StoryEnding[];
    stats?: StoryStats;
}
