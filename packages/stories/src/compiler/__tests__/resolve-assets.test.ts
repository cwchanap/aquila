import { describe, it, expect } from 'vitest';
import { buildAssetManifest, resolveSceneAssets } from '../resolve-assets';
import type { BackgroundPrompts } from '../background-prompts';
import type { DialogueEntryIR } from '../ir';

type PortraitPromptMap = Partial<Record<string, Record<string, string>>>;

const portraitMap: PortraitPromptMap = {
    ['li_jie']: {
        base: '17yo boy, school uniform',
        angry: 'clenched jaw, narrowed eyes',
    },
};

function prompts(
    entries: Record<string, string>,
    sourceFile = 'docs/backgrounds/act1.yaml'
): BackgroundPrompts {
    return new Map(
        Object.entries(entries).map(([id, prompt]) => [
            id,
            { prompt, sourceFile },
        ])
    );
}

function line(
    dialogue: string,
    backgroundId?: string,
    characterId = 'narrator'
): DialogueEntryIR {
    return {
        characterId,
        displayName: characterId === 'narrator' ? '旁白' : '李杰',
        dialogue,
        ...(backgroundId !== undefined ? { backgroundId } : {}),
    };
}

describe('resolveSceneAssets', () => {
    it('carries a bg cue to every following entry in the scene', () => {
        const entries = [
            line('a', '_root/act1_platform'),
            line('b'),
            line('c'),
        ];
        const { backgrounds } = resolveSceneAssets(
            'demo',
            'act1.md',
            entries,
            portraitMap,
            prompts({ '_root/act1_platform': '月台' })
        );
        expect(entries.map(e => e.background)).toEqual([
            '_root/act1_platform',
            '_root/act1_platform',
            '_root/act1_platform',
        ]);
        expect(backgrounds).toEqual([
            {
                key: '_root/act1_platform',
                path: 'demo/backgrounds/_root/act1_platform.png',
                prompt: '月台',
            },
        ]);
    });

    it('switches background at each cue and lists images in first-use order', () => {
        const entries = [
            line('a', '_root/act1_gate'),
            line('b', '_root/act1_platform'),
            line('c'),
        ];
        const { backgrounds } = resolveSceneAssets(
            'demo',
            'act1.md',
            entries,
            portraitMap,
            prompts({
                '_root/act1_platform': 'platform',
                '_root/act1_gate': 'gate',
            })
        );
        expect(entries.map(e => e.background)).toEqual([
            '_root/act1_gate',
            '_root/act1_platform',
            '_root/act1_platform',
        ]);
        expect(backgrounds.map(b => b.key)).toEqual([
            '_root/act1_gate',
            '_root/act1_platform',
        ]);
    });

    it('shows an id again without adding a second manifest entry', () => {
        const entries = [
            line('a', '_root/act1_gate'),
            line('b', '_root/act1_platform'),
            line('c', '_root/act1_gate'),
            line('d'),
        ];
        const { backgrounds } = resolveSceneAssets(
            'demo',
            'act1.md',
            entries,
            portraitMap,
            prompts({
                '_root/act1_gate': 'gate',
                '_root/act1_platform': 'platform',
            })
        );
        expect(entries.map(e => e.background)).toEqual([
            '_root/act1_gate',
            '_root/act1_platform',
            '_root/act1_gate',
            '_root/act1_gate',
        ]);
        expect(backgrounds.map(b => b.key)).toEqual([
            '_root/act1_gate',
            '_root/act1_platform',
        ]);
    });

    it('takes the key and path from the id, whatever the scene or folder', () => {
        const entries = [line('a', 'branch_1a/b1a_act4_gate')];
        const { backgrounds } = resolveSceneAssets(
            'demo',
            'branch_1a/act4.md',
            entries,
            portraitMap,
            prompts({ 'branch_1a/b1a_act4_gate': 'gate' })
        );
        expect(entries[0].background).toBe('branch_1a/b1a_act4_gate');
        expect(backgrounds[0].path).toBe(
            'demo/backgrounds/branch_1a/b1a_act4_gate.png'
        );
    });

    it('lets two acts cue the same id, and the manifest lists it once', () => {
        const defined = prompts({ '_root/act1_gate': 'gate' });
        const act1 = [line('a', '_root/act1_gate')];
        const act2 = [line('b', '_root/act1_gate'), line('c')];
        const assets = [
            resolveSceneAssets('demo', 'act1.md', act1, portraitMap, defined),
            resolveSceneAssets('demo', 'act2.md', act2, portraitMap, defined),
        ];
        expect(act2.map(e => e.background)).toEqual([
            '_root/act1_gate',
            '_root/act1_gate',
        ]);
        expect(
            buildAssetManifest('demo', assets).backgrounds.map(b => b.key)
        ).toEqual(['_root/act1_gate']);
    });

    it('rejects a cue whose id has no prompt in docs/backgrounds', () => {
        expect(() =>
            resolveSceneAssets(
                'demo',
                'act2.md',
                [line('a', '_root/act2_missing')],
                portraitMap,
                prompts({ '_root/act1_gate': 'gate' })
            )
        ).toThrow(
            /act2\.md: bg cue "_root\/act2_missing" has no prompt.*docs\/backgrounds/
        );
    });

    it('assigns portrait base key for characters with portrait prompts', () => {
        const entries: DialogueEntryIR[] = [
            {
                characterId: 'li_jie',
                displayName: '李杰',
                dialogue: 'a',
            },
        ];
        resolveSceneAssets(
            'demo',
            'act1.md',
            entries,
            portraitMap,
            prompts({})
        );
        expect(entries[0].portrait).toBe('li_jie/base');
    });

    it('assigns portrait expression override key', () => {
        const entries: DialogueEntryIR[] = [
            {
                characterId: 'li_jie',
                displayName: '李杰',
                dialogue: 'a',
                expressionKey: 'angry',
            },
        ];
        resolveSceneAssets(
            'demo',
            'act1.md',
            entries,
            portraitMap,
            prompts({})
        );
        expect(entries[0].portrait).toBe('li_jie/angry');
    });

    it('does not assign portrait for characters without portrait prompts', () => {
        const entries: DialogueEntryIR[] = [
            {
                characterId: 'narrator',
                displayName: '旁白',
                dialogue: 'a',
            },
        ];
        resolveSceneAssets(
            'demo',
            'act1.md',
            entries,
            portraitMap,
            prompts({})
        );
        expect(entries[0].portrait).toBeUndefined();
    });

    it('does not assign portrait when expression and base are both missing', () => {
        const incompleteMap: PortraitPromptMap = {
            ['li_jie']: { happy: 'smiling' } as Record<string, string>,
        };
        const entries: DialogueEntryIR[] = [
            {
                characterId: 'li_jie',
                displayName: '李杰',
                dialogue: 'a',
                expressionKey: 'nonexistent',
            },
        ];
        const { portraits } = resolveSceneAssets(
            'demo',
            'act1.md',
            entries,
            incompleteMap,
            prompts({})
        );
        expect(entries[0].portrait).toBeUndefined();
        expect(portraits).toHaveLength(0);
    });

    it('builds manifest entries with correct paths', () => {
        const entries: DialogueEntryIR[] = [
            {
                characterId: 'li_jie',
                displayName: '李杰',
                dialogue: 'a',
                backgroundId: '_root/act1_platform',
            },
        ];
        const { backgrounds, portraits } = resolveSceneAssets(
            'demo',
            'act1.md',
            entries,
            portraitMap,
            prompts({ '_root/act1_platform': '月台' })
        );
        expect(backgrounds[0].path).toBe(
            'demo/backgrounds/_root/act1_platform.png'
        );
        expect(portraits[0].path).toBe('demo/characters/li_jie/base.png');
        expect(portraits[0].prompt).toBe('17yo boy, school uniform');
    });
});
