import { describe, it, expect } from 'vitest';
import { getTranslations, translations, type Locale } from '../translations';

describe('translations', () => {
    describe('translations object', () => {
        it('has en and zh locales', () => {
            expect(translations.en).toBeDefined();
            expect(translations.zh).toBeDefined();
        });
    });

    describe('getTranslations', () => {
        it('returns English translations for en locale', () => {
            const t = getTranslations('en');
            expect(t.locale).toBe('en');
            expect(typeof t.menu).toBe('object');
        });

        it('returns Chinese translations for zh locale', () => {
            const t = getTranslations('zh');
            expect(t.locale).toBe('zh');
            expect(typeof t.menu).toBe('object');
        });

        it('includes locale in returned object', () => {
            const en = getTranslations('en');
            const zh = getTranslations('zh');

            expect(en.locale).toBe('en');
            expect(zh.locale).toBe('zh');
        });

        it('has consistent keys between locales', () => {
            const en = getTranslations('en');
            const zh = getTranslations('zh');

            // Check top-level keys match (excluding locale which is added)
            const enKeys = Object.keys(en)
                .filter(k => k !== 'locale')
                .sort();
            const zhKeys = Object.keys(zh)
                .filter(k => k !== 'locale')
                .sort();

            expect(enKeys).toEqual(zhKeys);
        });

        it('has menu translations', () => {
            const en = getTranslations('en');
            expect(en.menu).toBeDefined();
            expect(typeof en.menu.heading).toBe('string');
        });

        it('has character-related translations', () => {
            const en = getTranslations('en');
            expect(en.characterNames).toBeDefined();
        });

        it('has localized reader story-load messages in both locales', () => {
            for (const locale of ['en', 'zh'] as const) {
                const reader = getTranslations(locale).reader;
                expect(reader.loadingStory).toBeTruthy();
                expect(reader.storyLoadFailed).toBeTruthy();
                expect(reader.unknownStory).toBeTruthy();
                expect(reader.unsupportedLocale).toBeTruthy();
                expect(reader.backToStories).toBeTruthy();
            }
        });

        it('has the exact reader mode and visual status translations', () => {
            expect(getTranslations('en').reader).toMatchObject({
                readerMode: 'Reader mode',
                textMode: 'Text',
                visualNovelMode: 'Visual Novel',
                visualStaleRelease: 'Using previously validated visuals',
                visualAssetFallback: 'Some visuals are unavailable',
                visualUnavailable: 'Visuals are unavailable',
            });
            expect(getTranslations('zh').reader).toMatchObject({
                readerMode: '閱讀模式',
                textMode: '文字',
                visualNovelMode: '視覺小說',
                visualStaleRelease: '正在使用先前驗證的視覺素材',
                visualAssetFallback: '部分視覺素材無法使用',
                visualUnavailable: '視覺素材無法使用',
            });
        });

        it('has validation translations', () => {
            const en = getTranslations('en');
            expect(en.email).toBeDefined();
            expect(en.username).toBeDefined();
        });

        it('provides story-map labels and the Acts range in every locale', () => {
            for (const locale of ['en', 'zh', 'ja'] as const) {
                const reader = getTranslations(locale).reader;
                const storyMap = reader.storyMap;
                expect(storyMap).toBeDefined();
                for (const [key, value] of Object.entries(storyMap)) {
                    if (typeof value === 'string') {
                        expect(
                            value.length,
                            `${locale}.${key}`
                        ).toBeGreaterThan(0);
                    } else {
                        expect(
                            value.one.length,
                            `${locale}.${key}.one`
                        ).toBeGreaterThan(0);
                        expect(
                            value.other.length,
                            `${locale}.${key}.other`
                        ).toBeGreaterThan(0);
                    }
                }
                for (const key of [
                    'title',
                    'open',
                    'close',
                    'locateCurrent',
                    'currentPosition',
                    'youAreHere',
                    'legend',
                    'yourRoute',
                    'explored',
                    'ending',
                    'jumpToDecision',
                    'jumpToEnding',
                    'statsActs',
                    'statsDecisions',
                    'statsEndings',
                    'statsActsLabel',
                    'statsDecisionsLabel',
                    'statsEndingsLabel',
                    'expandRun',
                    'collapseRun',
                    'decision',
                    'options',
                    'unreadLabel',
                    'currentNode',
                    'decisionNode',
                    'jumpTo',
                ] as const) {
                    expect(storyMap[key], `${locale}.${key}`).toBeTruthy();
                }
                expect(storyMap.statsActs.one).toContain('{n}');
                expect(storyMap.statsActs.other).toContain('{n}');
                expect(storyMap.statsDecisions.one).toContain('{n}');
                expect(storyMap.statsDecisions.other).toContain('{n}');
                expect(storyMap.statsEndings.one).toContain('{n}');
                expect(storyMap.statsEndings.other).toContain('{n}');
                expect(storyMap.options.one).toContain('{n}');
                expect(storyMap.options.other).toContain('{n}');
                expect(storyMap.expandRun).toContain('{label}');
                expect(storyMap.collapseRun).toContain('{label}');
                expect(storyMap.jumpTo).toContain('{label}');
                expect(storyMap.currentNode).toContain('{position}');
                expect(storyMap.currentNode).toContain('{label}');
                expect(storyMap.decisionNode).toContain('{decision}');
                expect(storyMap.decisionNode).toContain('{options}');
                expect(reader.actRangeLabel).toContain('{first}');
                expect(reader.actRangeLabel).toContain('{last}');
                expect(
                    getTranslations(locale).languages.switcherLabel
                ).toContain('{language}');
            }
            expect(getTranslations('en').reader.actRangeLabel).toBe(
                'Acts {first}–{last}'
            );
        });

        it('provides pluralized ending-gallery count templates in every locale', () => {
            for (const locale of ['en', 'zh', 'ja'] as const) {
                const storyFound = getTranslations(locale).endings.storyFound;
                expect(storyFound.one).toContain('{found}');
                expect(storyFound.one).toContain('{total}');
                expect(storyFound.other).toContain('{found}');
                expect(storyFound.other).toContain('{total}');
            }
            expect(getTranslations('en').endings.storyFound.one).toBe(
                '{found} of {total} ending found'
            );
            expect(getTranslations('en').endings.storyFound.other).toBe(
                '{found} of {total} endings found'
            );
        });

        it('retains the desktop menu.settings and adventure.title keys in every locale', () => {
            for (const locale of ['en', 'zh', 'ja'] as const) {
                const t = getTranslations(locale);
                expect(t.menu.settings, `${locale}.menu.settings`).toBeTruthy();
                expect(
                    t.adventure.title,
                    `${locale}.adventure.title`
                ).toBeTruthy();
            }
        });

        it('drops the retired web menu.settingsComingSoon and nav.storyConfig keys', () => {
            for (const locale of ['en', 'zh', 'ja'] as const) {
                const t = getTranslations(locale);
                expect(
                    'settingsComingSoon' in t.menu,
                    `${locale}.menu.settingsComingSoon`
                ).toBe(false);
                expect(
                    'storyConfig' in t.nav,
                    `${locale}.nav.storyConfig`
                ).toBe(false);
            }
        });

        it('falls back to English for an unknown locale (exercises the || branch)', () => {
            // Cast to bypass TypeScript's Locale type restriction to cover the fallback branch
            const t = getTranslations('fr' as Locale);
            // locale field reflects what was passed
            expect(t.locale).toBe('fr');
            // Content falls back to English
            expect(t.menu).toEqual(translations.en.menu);
        });
    });
});
