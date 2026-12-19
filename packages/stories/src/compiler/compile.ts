import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { StoryCompilerConfig } from './config';
import type { ResolvedCharacter } from './config';
import type { StoryIR } from './ir';
import { scanStory } from './scan-story';
import { buildStoryGraph } from './build-graph';
import { parseScene } from './parse-scene';
import { validateStory } from './validate';
import { emitStory } from './emit';
import { parseCharacters } from './parse-characters';
import type { ParsedCharacterDirectory } from './parse-characters';
import { buildResolveCharacter } from './resolve-character';
import { buildAssetManifest, resolveSceneAssets } from './resolve-assets';
import {
    backgroundManifestOrder,
    loadBackgroundPrompts,
    unusedBackgroundWarnings,
} from './background-prompts';
import type { SceneAssets } from './resolve-assets';
import { loadAudioPlan } from '../audio-plan-loader';
import { collectAudioUsage, validateAudioUsage } from './audio-usage';
import { buildMirrorScenes, MIRROR_LOCALES } from './localize';
import {
    compileStoryEndings,
    compileStoryNotes,
    readStoryNotesFiles,
} from './build-notes';
import { computeStoryStats } from './stats';

export interface CompileOptions {
    rawDir: string;
    name: string;
    outDir: string;
    choicesPath: string;
    config: StoryCompilerConfig;
    writeOutputs?: boolean;
}

function loadCharacterDir(opts: CompileOptions): ParsedCharacterDirectory {
    const docPath = opts.config.charactersDocPath ?? 'docs/characters.md';
    const fullPath = join(opts.rawDir, docPath);
    if (!existsSync(fullPath)) {
        throw new Error(
            `[story-compiler] no characters.md at ${docPath} for story "${opts.name}"`
        );
    }
    const md = readFileSync(fullPath, 'utf8');
    return parseCharacters(md);
}

export function compileStory(opts: CompileOptions): StoryIR {
    const charDir = loadCharacterDir(opts);
    const resolveCharacter = buildResolveCharacter(charDir, opts.config);

    let defaultSpeaker: ResolvedCharacter | undefined;
    if (opts.config.defaultSpeakerId) {
        const info = charDir.getById(opts.config.defaultSpeakerId);
        if (!info) {
            throw new Error(
                `[story-compiler] defaultSpeakerId "${opts.config.defaultSpeakerId}" not found in characters.md`
            );
        }
        defaultSpeaker = { id: info.id, displayName: info.name };
    }

    const backgroundPrompts = loadBackgroundPrompts(opts.rawDir);
    const tree = scanStory(opts.rawDir);
    const graph = buildStoryGraph(tree);
    const allSceneAssets: SceneAssets[] = [];

    const portraitMap: Partial<Record<string, Record<string, string>>> = {};
    for (const c of charDir.characters) {
        if (Object.keys(c.portraits).length > 0) {
            portraitMap[c.id] = c.portraits;
        }
    }

    const scenes = graph.scenes.map(s => {
        const md = readFileSync(join(opts.rawDir, s.sourcePath), 'utf8');
        const parsed = parseScene(
            md,
            resolveCharacter,
            s.sourcePath,
            defaultSpeaker
        );

        const sceneAssets = resolveSceneAssets(
            opts.config.storyId,
            s.sourcePath,
            parsed.entries,
            portraitMap,
            backgroundPrompts
        );
        allSceneAssets.push(sceneAssets);

        return {
            id: s.id,
            title: parsed.title,
            entries: parsed.entries,
            next: s.next,
            sourcePath: s.sourcePath,
        };
    });

    const assetManifest = buildAssetManifest(
        opts.config.storyId,
        allSceneAssets
    );
    const bgOrder = backgroundManifestOrder(
        backgroundPrompts,
        scenes.map(s => s.sourcePath)
    );
    assetManifest.backgrounds.sort(
        (a, b) => bgOrder.get(a.key)! - bgOrder.get(b.key)!
    );

    const story: StoryIR = {
        storyId: opts.config.storyId,
        name: opts.name,
        start: graph.start,
        scenes,
        choices: graph.choices,
        assetManifest,
    };
    story.stats = computeStoryStats(story, tree.chapters.length);
    for (const locale of MIRROR_LOCALES) {
        const mirror = buildMirrorScenes(
            opts.rawDir,
            locale,
            scenes,
            resolveCharacter,
            defaultSpeaker
        );
        if (mirror) (story.mirrors ??= {})[locale] = mirror;
    }

    const notesFiles = readStoryNotesFiles(opts.rawDir);
    story.notes = compileStoryNotes({
        files: notesFiles,
        storyId: opts.config.storyId,
        scenes,
        mirrors: story.mirrors,
        charDir,
        suffixRegex: opts.config.suffixRegex,
    });
    story.endings = compileStoryEndings(notesFiles, scenes);

    const audioPlan = loadAudioPlan(opts.rawDir);
    const audioUsage = collectAudioUsage(story);
    const warnings = [
        ...unusedBackgroundWarnings(
            backgroundPrompts,
            new Set(assetManifest.backgrounds.map(bg => bg.key))
        ),
        ...validateAudioUsage(audioUsage, audioPlan, 'docs/audio-plan.json'),
        ...validateStory(story, portraitMap),
    ];
    for (const warning of warnings) console.warn(warning);

    if (opts.writeOutputs !== false) {
        emitStory(story, opts.outDir, charDir);
        scaffoldChoices(story, opts.choicesPath);
    }
    return story;
}

/** Create choices.zh.ts on first run; otherwise warn about drift, never overwrite. */
function scaffoldChoices(story: StoryIR, choicesPath: string): void {
    if (!existsSync(choicesPath)) {
        const entries = story.choices
            .map(c => {
                const labels = c.options
                    .map(o => `      ${JSON.stringify(o.optionId)}: '',`)
                    .join('\n');
                return `  ${JSON.stringify(c.choiceId)}: {\n    prompt: '',\n    labels: {\n${labels}\n    },\n  },`;
            })
            .join('\n');
        mkdirSync(dirname(choicesPath), { recursive: true });
        writeFileSync(
            choicesPath,
            `import type { ChoiceText } from '../choice-utils';\n\n` +
                `// Hand-maintained choice text (prompt + labels). Fill in the blanks.\n` +
                `export const ${story.name}ChoiceText: ChoiceText = {\n${entries}\n};\n`
        );
        console.log(
            `[story-compiler] scaffolded ${choicesPath} (fill in prompts/labels)`
        );
        return;
    }
    console.log(
        `[story-compiler] ${choicesPath} exists; left untouched. ` +
            `Required choiceIds: ${story.choices.map(c => c.choiceId).join(', ') || '(none)'}`
    );
}
