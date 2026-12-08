import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

/** A background id is also its R2 key and the name of its PNG
 *  (`<storyId>/backgrounds/<id>.png`): path-like segments of letters, digits
 *  and `_` joined by `/`. The first letter comes before any digit, so the
 *  `Background` enum member the emitter derives from the id is a valid
 *  identifier, and an id is never an integer-like key that a JS object would
 *  reorder. */
export const BACKGROUND_ID_RE = /^_*[A-Za-z][A-Za-z0-9_]*(?:\/[A-Za-z0-9_]+)*$/;

export interface BackgroundPromptEntry {
    prompt: string;
    /** YAML file the entry is written in, relative to the story's raw dir. */
    sourceFile: string;
}

/** Background id -> its prompt, merged from every YAML file. */
export type BackgroundPrompts = Map<string, BackgroundPromptEntry>;

const BACKGROUNDS_DIR = 'docs/backgrounds';

const entrySchema = z
    .object({
        prompt: z
            .string()
            .refine(p => p.trim() !== '', { message: 'prompt is empty' }),
    })
    .strict();

function listYaml(dir: string): string[] {
    const out: string[] = [];
    const dirents = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
        a.name < b.name ? -1 : a.name > b.name ? 1 : 0
    );
    for (const d of dirents) {
        const full = join(dir, d.name);
        if (d.isDirectory()) out.push(...listYaml(full));
        else if (d.isFile() && d.name.endsWith('.yaml')) out.push(full);
    }
    return out;
}

/**
 * Reads every `*.yaml` under `raw/<story>/docs/backgrounds/` and merges them
 * into one map. By convention there is one file per act, at the act's own path
 * (`docs/backgrounds/branch_1a/act4.yaml` for `branch_1a/act4.md`), holding the
 * shots that act introduces; the compiler does not depend on that layout.
 *
 * Each file is a map from background id to `{ prompt }`. A malformed file, a
 * bad id, an empty prompt or an id defined twice is an error. Returns an empty
 * map when the story has no `docs/backgrounds/` folder.
 */
export function loadBackgroundPrompts(rawDir: string): BackgroundPrompts {
    const prompts: BackgroundPrompts = new Map();
    const dir = join(rawDir, BACKGROUNDS_DIR);
    if (!existsSync(dir)) return prompts;

    for (const file of listYaml(dir)) {
        const sourceFile = relative(rawDir, file).split('\\').join('/');
        let doc: unknown;
        try {
            // stringKeys: `true` and "true" are one key, so a repeat is a duplicate.
            doc = parseYaml(readFileSync(file, 'utf8'), { stringKeys: true });
        } catch (error) {
            const reason = error instanceof Error ? error.message : error;
            throw new Error(
                `[story-compiler] ${sourceFile}: invalid YAML: ${reason}`,
                { cause: error }
            );
        }
        if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
            throw new Error(
                `[story-compiler] ${sourceFile}: expected a map from background id to { prompt }`
            );
        }
        for (const [id, value] of Object.entries(doc)) {
            if (!BACKGROUND_ID_RE.test(id)) {
                throw new Error(
                    `[story-compiler] ${sourceFile}: invalid background id "${id}"; use path-like segments of letters, digits and "_" joined by "/", starting with a letter`
                );
            }
            const entry = entrySchema.safeParse(value);
            if (!entry.success) {
                const issue = entry.error.issues[0];
                const where = issue.path.length > 0 ? ` (${issue.path})` : '';
                throw new Error(
                    `[story-compiler] ${sourceFile}: background "${id}": ${issue.message}${where}; an entry is { prompt: <text> }`
                );
            }
            const earlier = prompts.get(id);
            if (earlier) {
                throw new Error(
                    `[story-compiler] ${sourceFile}: background "${id}" is already defined in ${earlier.sourceFile}`
                );
            }
            prompts.set(id, { prompt: entry.data.prompt.trim(), sourceFile });
        }
    }
    return prompts;
}

/** Entries no bg cue uses stay out of the asset manifest; warn so a stale or
 *  misspelled id does not go unnoticed. */
export function unusedBackgroundWarnings(
    prompts: BackgroundPrompts,
    usedIds: ReadonlySet<string>
): string[] {
    const warnings: string[] = [];
    for (const [id, entry] of prompts) {
        if (!usedIds.has(id)) {
            warnings.push(
                `[story-compiler] unused background prompt "${id}" (${entry.sourceFile})`
            );
        }
    }
    return warnings;
}

/**
 * Position of every background id in `image-assets.json`: acts in story order,
 * then the order of entries inside the act's file. An act's file is the one at
 * its own path (`docs/backgrounds/<act path>.yaml`); entries in any other file
 * follow, in load order. The position depends only on where a prompt is
 * written, never on which act cues it, so a later act showing an image again
 * (or an earlier one showing an image a later act introduces) cannot move it.
 */
export function backgroundManifestOrder(
    prompts: BackgroundPrompts,
    sceneSourcePaths: readonly string[]
): Map<string, number> {
    const actRank = new Map(
        sceneSourcePaths.map((path, i) => [
            `${BACKGROUNDS_DIR}/${path.replace(/\.md$/, '.yaml')}`,
            i,
        ])
    );
    const ranked = [...prompts.entries()].map(([id, entry], loaded) => ({
        id,
        loaded,
        rank: actRank.get(entry.sourceFile) ?? sceneSourcePaths.length,
    }));
    ranked.sort((a, b) => a.rank - b.rank || a.loaded - b.loaded);
    return new Map(ranked.map((r, position) => [r.id, position]));
}
