import type { DialogueEntryIR } from './ir';
import type { BackgroundPrompts } from './background-prompts';

type PortraitPromptMap = Partial<Record<string, Record<string, string>>>;

export interface AssetManifestEntry {
    key: string;
    path: string;
    prompt: string;
}

export interface SceneAssets {
    backgrounds: AssetManifestEntry[];
    portraits: AssetManifestEntry[];
}

export function resolveSceneAssets(
    storyId: string,
    sourcePath: string,
    entries: DialogueEntryIR[],
    portraitMap: PortraitPromptMap,
    backgroundPrompts: BackgroundPrompts
): SceneAssets {
    const backgrounds: AssetManifestEntry[] = [];
    const portraits: AssetManifestEntry[] = [];
    const seenBg = new Set<string>();
    const portraitByKey = new Map<string, AssetManifestEntry>();

    let currentBgKey: string | undefined;

    for (const entry of entries) {
        if (entry.backgroundId !== undefined) {
            // The cue id is the image's key. Writing an id again shows that
            // image again, so only its first use adds a manifest entry.
            const bgKey = entry.backgroundId;
            const defined = backgroundPrompts.get(bgKey);
            if (!defined) {
                throw new Error(
                    `[story-compiler] ${sourcePath}: bg cue "${bgKey}" has no prompt; add it to a YAML file under docs/backgrounds/`
                );
            }
            if (!seenBg.has(bgKey)) {
                seenBg.add(bgKey);
                backgrounds.push({
                    key: bgKey,
                    path: `${storyId}/backgrounds/${bgKey}.png`,
                    prompt: defined.prompt,
                });
            }
            currentBgKey = bgKey;
        }

        if (currentBgKey !== undefined) entry.background = currentBgKey;

        const prompts = portraitMap[entry.characterId];
        if (prompts) {
            const expression = entry.expressionKey || 'base';
            const promptText = prompts[expression] || prompts['base'];
            if (promptText) {
                const portraitKey = `${entry.characterId}/${expression}`;
                entry.portrait = portraitKey;
                if (!portraitByKey.has(portraitKey)) {
                    portraitByKey.set(portraitKey, {
                        key: portraitKey,
                        path: `${storyId}/characters/${portraitKey}.png`,
                        prompt: promptText,
                    });
                    portraits.push(portraitByKey.get(portraitKey)!);
                }
            }
        }
    }

    return { backgrounds, portraits };
}

export interface AssetManifest {
    storyId: string;
    backgrounds: AssetManifestEntry[];
    portraits: AssetManifestEntry[];
}

export function buildAssetManifest(
    storyId: string,
    sceneAssets: SceneAssets[]
): AssetManifest {
    const bgByKey = new Map<string, AssetManifestEntry>();
    const portraitByKey = new Map<string, AssetManifestEntry>();
    for (const sa of sceneAssets) {
        for (const bg of sa.backgrounds) bgByKey.set(bg.key, bg);
        for (const p of sa.portraits) portraitByKey.set(p.key, p);
    }
    return {
        storyId,
        backgrounds: [...bgByKey.values()],
        portraits: [...portraitByKey.values()],
    };
}
