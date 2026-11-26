import { expect, test, type Locator, type Page } from '@playwright/test';
import { getTranslations } from '@aquila/stories/translations';
import {
    composite,
    contrastRatio,
    expectNoHorizontalOverflow,
    readCssColor,
} from './utils';

const t = getTranslations('en');
const notesT = t.notes;
const notesTzh = getTranslations('zh').notes;

const STORY_ID = 'train_adventure';
const MIRROR_ID = 'the_seventh_mirror';
const PROGRESS_KEY = 'aquila:storyProgress:v1';
// The pilot's four mysteries: the tunnel opens (2 clues) at act2 entry 20;
// before that every mystery must render as an anonymous undiscovered slot.
const BOUNDARY = {
    sceneId: 'act2',
    dialogueIndex: 24,
    visited: ['act1', 'act2'],
};
const BEFORE_BOUNDARY = {
    sceneId: 'act2',
    dialogueIndex: 5,
    visited: ['act1', 'act2'],
};
const MIRROR_SEED = {
    sceneId: 'ch2_act1',
    dialogueIndex: 9,
    visited: ['ch1_act1', 'ch2_act1'],
};
// The dev server compiles story modules lazily; hydration and async data
// waits need more than Playwright's 5s default (see character-notes.spec.ts).
const ASYNC_LOAD_TIMEOUT = 15_000;
const TUNNEL_TITLE = 'The Endless Tunnel';
const TUNNEL_QUESTION = 'Why does this tunnel never end?';
const TUNNEL_ELAPSED =
    'The train has been inside a tunnel that normally takes five minutes for twenty minutes.';
const TUNNEL_NO_SIGNAL =
    'One passenger\'s phone shows "No Service" with no signal at all.';
const SPIRAL_TITLE = 'The Sketchbook Totem';
const SPIRAL_QUESTION =
    'What is the strange totem the Quiet Girl keeps drawing?';
const SPIRAL_TOTEM =
    'The sketchbook page shows neither a person nor a landscape, but a strange totem of complex spirals, sharp angles and twisted lines.';
const SPIRAL_SYMMETRY =
    "The totem's lines interweave into an unsettling symmetry, like some ancient symbol — or a language that should not exist in this world.";
const MOONS_TITLE = 'The Two Violet Moons';
const MOONS_QUESTION = 'Why are there two moons in the sky?';
const MOONS_CLUE =
    'Two violet crescent moons hang in the sky, one large and one small; between them, unfamiliar stars are set in a strange pattern, slowly turning.';
const STATION_TITLE = 'The "Jakkai" Station';
const STATION_QUESTION = 'What kind of place is the station called "Jakkai"?';
const STATION_SILENCE =
    'Everyone held their breath waiting for an announcement — only a deathly silence came.';
const STATION_DARKNESS =
    'Beyond the platform lay bottomless darkness: no lights, and no figures at all.';
const UNREACHED_AFTER_TUNNEL = [
    SPIRAL_TITLE,
    SPIRAL_QUESTION,
    SPIRAL_TOTEM,
    SPIRAL_SYMMETRY,
    'Shimizu Emi',
    MOONS_TITLE,
    MOONS_QUESTION,
    MOONS_CLUE,
    STATION_TITLE,
    STATION_QUESTION,
    STATION_SILENCE,
    STATION_DARKNESS,
];
const UNREACHED_AT_START = [
    TUNNEL_TITLE,
    TUNNEL_QUESTION,
    TUNNEL_ELAPSED,
    TUNNEL_NO_SIGNAL,
    ...UNREACHED_AFTER_TUNNEL,
];

async function seedProgress(
    page: Page,
    progress: Record<
        string,
        { sceneId: string; dialogueIndex: number; visited: string[] }
    >
) {
    // Init scripts are serialized without their closure, so the storage key
    // travels as an argument (the same pattern seedEightMet uses).
    await page.addInitScript(
        ({ key, value }) => {
            localStorage.setItem(
                key,
                JSON.stringify(
                    Object.fromEntries(
                        Object.entries(value).map(([id, seed]) => [
                            id,
                            {
                                ...seed,
                                updatedAt: Date.now(),
                                finished: false,
                                endings: [],
                            },
                        ])
                    )
                )
            );
        },
        { key: PROGRESS_KEY, value: progress }
    );
}

/** Contrast of a Notes text against the sky gradient it sits on. */
async function expectReadableOnSky(page: Page, text: Locator) {
    const styles = await text.evaluate(element => {
        const backgrounds: string[] = [];
        let node: Element | null = element;
        while (node) {
            backgrounds.push(getComputedStyle(node).backgroundColor);
            if (
                node.classList.contains('characters') ||
                node.classList.contains('mysteries')
            )
                break;
            node = node.parentElement;
        }
        return { color: getComputedStyle(element).color, backgrounds };
    });
    const sheet = page.locator('[aria-labelledby="reader-notes-title"]');
    const host = (await sheet.count())
        ? sheet
        : page.locator('.bg-linear-to-b');
    const gradient = await host.evaluate(
        element => getComputedStyle(element).backgroundImage
    );
    const firstStop = gradient.match(
        /(?:oklch|oklab|rgba?|hsla?)\([^)]*\)|#[0-9a-f]{3,8}/i
    )?.[0];
    if (!firstStop)
        throw new Error(`Cannot read gradient stop from ${gradient}`);
    let background = await readCssColor(page, firstStop);
    for (const color of styles.backgrounds.reverse()) {
        background = composite(await readCssColor(page, color), background);
    }
    const foreground = composite(
        await readCssColor(page, styles.color),
        background
    );
    expect(
        contrastRatio(foreground, background),
        `Contrast for ${await text.textContent()}`
    ).toBeGreaterThanOrEqual(4.5);
}

async function expectTargetAtLeast44(page: Page, selector: string) {
    const boxes = await page.evaluate(
        id =>
            [...document.querySelectorAll(id)].map(element =>
                (element as HTMLElement).getBoundingClientRect().toJSON()
            ),
        selector
    );
    expect(
        boxes.length,
        `${selector} not found for the 44px check`
    ).toBeGreaterThan(0);
    for (const box of boxes) {
        expect(
            box.height,
            `${selector} tap target under 44px tall`
        ).toBeGreaterThanOrEqual(44);
        expect(
            box.width,
            `${selector} tap target under 44px wide`
        ).toBeGreaterThanOrEqual(44);
    }
}

async function openStandaloneNotes(page: Page, query = `?story=${STORY_ID}`) {
    await page.goto(`/en/notes${query}`);
    const tablist = page.getByRole('tablist', { name: notesT.title });
    await expect(tablist).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });
    return tablist;
}

async function expectNoMysteryLeak(
    panel: Locator,
    secrets: string[],
    page?: Page
) {
    // Keep the focused panel check and also guard against a leak elsewhere.
    const scopes = page ? [panel, page.locator('body')] : [panel];
    for (const scope of scopes) {
        for (const secret of secrets)
            await expect(scope).not.toContainText(secret);
        const labels = await scope
            .locator('[aria-label], [title], [alt]')
            .evaluateAll(elements =>
                elements
                    .flatMap(element =>
                        ['aria-label', 'title', 'alt'].map(
                            attribute => element.getAttribute(attribute) ?? ''
                        )
                    )
                    .join(' ')
            );
        for (const secret of secrets) expect(labels).not.toContain(secret);
    }
}

test.describe('story mysteries', () => {
    test('a story with zero mysteries offers no Mysteries tab and no Mysteries chip', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await seedProgress(page, { [MIRROR_ID]: MIRROR_SEED });

        // The mirror's authored notes contain zero mysteries; the standalone
        // Notes page must not offer the tab (in the pilot registry it has no
        // wired notes at all, so it lands on the general choose-story state).
        await page.goto(`/en/notes?story=${MIRROR_ID}`);
        await expect(page.getByText(notesT.chooseStory)).toBeVisible({
            timeout: ASYNC_LOAD_TIMEOUT,
        });
        await expect(page.getByRole('tablist')).toHaveCount(0);
        await expect(
            page.getByRole('tab', { name: notesT.mysteriesTab })
        ).toHaveCount(0);

        await page.goto('/en/progress');
        const row = page.locator(`a[data-story-id="${MIRROR_ID}"]`);
        await expect(row).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });
        await expect(
            row.locator('xpath=..').getByRole('link', { name: /Mysteries/ })
        ).toHaveCount(0);
    });

    test('before the Act 2 boundary the tunnel is an anonymous undiscovered slot (1440×900)', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await seedProgress(page, { [STORY_ID]: BEFORE_BOUNDARY });
        const tablist = await openStandaloneNotes(page);

        await tablist.getByRole('tab', { name: notesT.mysteriesTab }).click();
        const panel = page.getByRole('tabpanel', { name: notesT.mysteriesTab });
        // All four authored mysteries are visible, anonymous slots here.
        const slots = panel.getByRole('img', { name: notesT.unknownMystery });
        await expect(slots).toHaveCount(4);
        for (const slot of await slots.all()) await expect(slot).toBeVisible();
        const anonymousGlyphs = panel.locator('.slot .glyph');
        await expect(anonymousGlyphs).toHaveCount(4);
        for (const glyph of await anonymousGlyphs.all())
            await expect(glyph).toBeVisible();
        // No title, question, clue, answer or canonical character name leaks
        // to the DOM or an explicit accessible label.
        await expectNoMysteryLeak(panel, UNREACHED_AT_START, page);
        await expect(panel.locator('.mystery-icon')).toHaveCount(0);
        await expect(panel.getByRole('button')).toHaveCount(0);
        await expect(panel.getByText(notesT.answerLocked)).toHaveCount(0);
        // Nothing discovered to auto-select: desktop shows the placeholder.
        await expect(panel.getByText(notesT.selectMystery)).toBeVisible();
    });

    test('after the boundary the desktop detail auto-opens with 2 clue pips and stays readable (1440×900)', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await seedProgress(page, { [STORY_ID]: BOUNDARY });
        const tablist = await openStandaloneNotes(page);

        await tablist.getByRole('tab', { name: notesT.mysteriesTab }).click();
        const detail = page.locator('.desktop-detail');
        const heading = detail.getByRole('heading', { name: TUNNEL_TITLE });
        await expect(heading).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });
        await expect(detail.getByText(TUNNEL_QUESTION)).toBeVisible();

        // Clue pips: 2 authored, both reached at this seed.
        const row = page.locator('button[data-id="long_tunnel"]');
        await expect(row.locator('.pip')).toHaveCount(2);
        await expect(row.locator('.pip.filled')).toHaveCount(2);
        const panel = page.getByRole('tabpanel', { name: notesT.mysteriesTab });
        const slots = panel.getByRole('img', { name: notesT.unknownMystery });
        await expect(slots).toHaveCount(3);
        for (const slot of await slots.all()) await expect(slot).toBeVisible();
        await expect(row.locator('.mystery-icon')).toHaveCount(1);
        await expect(panel.locator('.rail .mystery-icon')).toHaveCount(1);
        await expect(
            panel.locator('.desktop-detail .mystery-icon')
        ).toHaveCount(1);
        await expectNoMysteryLeak(panel, UNREACHED_AFTER_TUNNEL, page);
        // Still open, not solved: no solved tag on the row or in the detail.
        await expect(row).not.toContainText(notesT.solved);
        await expect(detail).not.toContainText(notesT.solved);

        // Both clues are reached with their localized act labels; the pilot
        // keeps the answer locked.
        const clues = detail.locator('.clues li:not(.locked)');
        await expect(clues).toHaveCount(2);
        await expect(detail.getByText(TUNNEL_ELAPSED)).toBeVisible();
        await expect(detail.getByText(TUNNEL_NO_SIGNAL)).toBeVisible();
        for (const clue of await clues.all()) {
            await expect(clue.locator('small')).toHaveText('Act 2');
        }
        await expect(detail.getByText(notesT.answerLocked)).toBeVisible();
        await expect(detail.locator('.locked')).toHaveCount(0);

        await expectReadableOnSky(page, heading);
        await expectReadableOnSky(page, page.locator('.rail-heading span'));

        // Geometry: no overflow and >=44px targets on desktop.
        for (const selector of ['.rail ul', '.desktop-detail']) {
            const fits = await page.evaluate(id => {
                const element = document.querySelector<HTMLElement>(id)!;
                return element.scrollWidth <= element.clientWidth;
            }, selector);
            expect(fits, `${selector} overflows horizontally`).toBe(true);
        }
        await expectNoHorizontalOverflow(page);
        // Measures BOTH tab buttons: every `[role="tab"]` must qualify.
        await expectTargetAtLeast44(page, '[role="tab"]');
        await expectTargetAtLeast44(page, 'button[data-id="long_tunnel"]');

        // The rail and the detail sit side by side with vertical overlap.
        const railBox = await page.locator('.rail').boundingBox();
        const detailBox = await page.locator('.desktop-detail').boundingBox();
        expect(railBox, 'mysteries rail box missing').not.toBeNull();
        expect(detailBox, 'desktop detail box missing').not.toBeNull();
        expect(
            railBox!.x + railBox!.width,
            'rail must end left of the detail'
        ).toBeLessThanOrEqual(detailBox!.x);
        const overlapTop = Math.max(railBox!.y, detailBox!.y);
        const overlapBottom = Math.min(
            railBox!.y + railBox!.height,
            detailBox!.y + detailBox!.height
        );
        expect(
            overlapBottom,
            'rail and detail must overlap vertically'
        ).toBeGreaterThan(overlapTop);
    });

    test('the zh route reveals only the reached spiral evidence at its Act 2 boundary', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await seedProgress(page, {
            [STORY_ID]: {
                sceneId: 'act2',
                dialogueIndex: 52,
                visited: ['act1', 'act2'],
            },
        });
        await page.goto(`/zh/notes?story=${STORY_ID}&tab=mysteries`);
        const tablist = page.getByRole('tablist', { name: notesTzh.title });
        await expect(tablist).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });
        await tablist.getByRole('tab', { name: notesTzh.mysteriesTab }).click();
        const panel = page.getByRole('tabpanel', {
            name: notesTzh.mysteriesTab,
        });
        const slots = panel.getByRole('img', { name: notesTzh.unknownMystery });
        await expect(slots).toHaveCount(2);
        for (const slot of await slots.all()) await expect(slot).toBeVisible();

        const spiral = panel.getByRole('button', {
            name: /素描本上的奇異圖騰/,
        });
        await expect(spiral).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });
        await spiral.click();
        await expect(
            panel.getByText('那位文靜少女不停畫出的奇異圖騰，究竟是甚麼？')
        ).toBeVisible();
        await expect(
            panel.getByText(
                '素描本上的圖案不是人物，也不是風景，而是由複雜螺旋、尖銳稜角與扭曲線條構成的奇異圖騰。'
            )
        ).toBeVisible();
        await expect(panel.getByText(notesTzh.answerLocked)).toBeVisible();
        await expectNoMysteryLeak(panel, [
            '圖騰的線條相互纏繞交織，形成令人不安的對稱，像古老的符號，又像不應存在於這個世界的語言。',
            '清水恵美',
            '兩輪紫月',
            '天上為甚麼掛著兩輪月亮？',
            '天上掛著兩輪紫色的殘月，一大一小；兩月之間的星辰排列成奇異的圖形，緩緩旋轉著。',
            '「寂海」車站',
            '名為「寂海」的車站，究竟是一個怎樣的地方？',
            '所有人屏息等待廣播，等來的卻只有死一般的寂靜。',
            '月台外是一片深不見底的黑暗，沒有燈光，也沒有人影。',
        ]);
    });

    test('phone shows a tile grid; tapping opens the detail and Back/Escape restore tile focus (390×844)', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await seedProgress(page, { [STORY_ID]: BOUNDARY });
        await openStandaloneNotes(page, `?story=${STORY_ID}&tab=mysteries`);

        // Grid by default; no detail opens without a tap.
        const tile = page.locator('button[data-id="long_tunnel"]');
        await expect(tile).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });
        await expect(page.locator('.mobile-dialog')).toHaveCount(0);
        await expect(tile).toContainText(TUNNEL_TITLE);
        const tileBox = (await tile.boundingBox())!;
        expect(
            tileBox.height / tileBox.width,
            'phone mystery tiles should be compact rather than portrait cards'
        ).toBeLessThanOrEqual(1.3);
        const iconBox = await tile.locator('.mystery-icon').boundingBox();
        expect(iconBox, 'phone mystery icon should be visible').not.toBeNull();
        expect(Math.abs(iconBox!.width - iconBox!.height)).toBeLessThanOrEqual(
            1
        );

        await expectTargetAtLeast44(page, '[role="tab"]');
        await expectTargetAtLeast44(page, 'button[data-id="long_tunnel"]');

        const openDialog = async () => {
            await tile.click();
            const dialog = page.getByRole('dialog', { name: TUNNEL_TITLE });
            await expect(dialog).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });
            return dialog;
        };

        // Tap → full-screen detail; the answer stays locked.
        let dialog = await openDialog();
        await expect(dialog.getByText(TUNNEL_QUESTION)).toBeVisible();
        await expect(dialog.getByText(notesT.answerLocked)).toBeVisible();
        // The detail fills the viewport.
        const dialogBox = await dialog.boundingBox();
        expect(dialogBox, 'phone detail box missing').not.toBeNull();
        expect(Math.abs(dialogBox!.x), 'detail x ≈ 0').toBeLessThanOrEqual(1);
        expect(Math.abs(dialogBox!.y), 'detail y ≈ 0').toBeLessThanOrEqual(1);
        expect(
            Math.abs(dialogBox!.width - 390),
            'detail width ≈ viewport width'
        ).toBeLessThanOrEqual(1);
        expect(
            Math.abs(dialogBox!.height - 844),
            'detail height ≈ viewport height'
        ).toBeLessThanOrEqual(1);
        const clipped = await dialog.evaluate(element => ({
            scroll: element.scrollWidth,
            client: element.clientWidth,
        }));
        expect(
            clipped.scroll,
            'phone detail overflows horizontally'
        ).toBeLessThanOrEqual(clipped.client);
        await expectNoHorizontalOverflow(page);

        // Back returns focus to the tapped tile.
        const back = dialog.getByRole('button', { name: notesT.back });
        await expectTargetAtLeast44(page, '.mobile-dialog .back');
        await back.click();
        await expect(dialog).not.toBeVisible();
        await expect(tile).toBeVisible();
        expect(
            await page.evaluate(
                () => document.activeElement?.getAttribute('data-id') ?? null
            )
        ).toBe('long_tunnel');

        // Escape closes too, with the same focus restoration.
        dialog = await openDialog();
        await page.keyboard.press('Escape');
        await expect(dialog).not.toBeVisible();
        await expect(tile).toBeVisible();
        expect(
            await page.evaluate(
                () => document.activeElement?.getAttribute('data-id') ?? null
            )
        ).toBe('long_tunnel');
    });

    test('the anonymous slot fills its grid cell like a discovered tile (390×844)', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await seedProgress(page, { [STORY_ID]: BEFORE_BOUNDARY });
        await openStandaloneNotes(page, `?story=${STORY_ID}&tab=mysteries`);

        const slot = page.locator('.slot');
        await expect(slot).toHaveCount(4, { timeout: ASYNC_LOAD_TIMEOUT });
        await expect(slot.first()).toBeVisible();
        // The 3-column tile grid cell the slot must fill.
        const cell = await page.evaluate(() => {
            const ul = document.querySelector<HTMLElement>('.rail ul')!;
            const style = getComputedStyle(ul);
            const gap = parseFloat(style.columnGap || '0');
            const inner =
                ul.clientWidth -
                parseFloat(style.paddingLeft) -
                parseFloat(style.paddingRight) -
                2 * gap;
            return inner / 3;
        });
        const slotBox = await slot.first().boundingBox();
        expect(slotBox, 'anonymous slot box missing').not.toBeNull();
        expect(
            Math.abs(slotBox!.width - cell),
            `anonymous slot must fill its grid cell (≈${cell}px)`
        ).toBeLessThanOrEqual(2);
    });

    test('the My Progress Mysteries chip counts found mysteries and deep-links to the tab', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await seedProgress(page, { [STORY_ID]: BOUNDARY });
        await page.goto('/en/progress');

        const chip = page.getByRole('link', { name: `Mysteries 1` });
        await expect(chip).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });
        await expect(chip).toHaveAttribute(
            'href',
            `/en/notes?story=${STORY_ID}&tab=mysteries`
        );
        await chip.click();
        const tablist = page.getByRole('tablist', { name: notesT.title });
        await expect(tablist).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });
        await expect(
            tablist.getByRole('tab', { name: notesT.mysteriesTab })
        ).toHaveAttribute('aria-selected', 'true');
        await expect(
            page
                .getByRole('tabpanel', { name: notesT.mysteriesTab })
                .getByRole('heading', { name: TUNNEL_TITLE })
        ).toBeVisible();
    });
});

/* ─── Note notifications (HPA-1132 reader toasts, dot, silent navigation) ─── */

const NOTE_NOTIFICATIONS_KEY = 'aquila:note-notifications:v1';
const NOTE_BOUNDARY = {
    sceneId: 'act1',
    // Li Jie's met+name markers sit at act1 entry 4; the age fact unlocks
    // at entry 5 and the habit fact at entry 6.
    dialogueIndex: 4,
    visited: ['act1'],
};
const MYSTERY_BOUNDARY = {
    sceneId: 'act2',
    // act2 entries 2–6 announced at the seed; the first tunnel clue unlocks
    // at entry 20 (clue-first: open + clue in one reached-set change).
    dialogueIndex: 19,
    visited: ['act1', 'act2'],
};
const DRAWING_KEY = 'train_adventure/c/shimizu_emi/fact/drawing';
// The same act2 entry also carries the spiral mystery's clue-first unlock:
// the totem clue contributes the implied open + clue keys on one line.
const SPIRAL_OPEN_KEY = 'train_adventure/m/sketchbook_spiral/open';
const SPIRAL_TOTEM_KEY =
    'train_adventure/m/sketchbook_spiral/clue/strange_totem';
const MOONS_OPEN_KEY = 'train_adventure/m/two_moons/open';
const MOONS_CLUE_KEY = 'train_adventure/m/two_moons/clue/twin_crescents';
const ACT3_ORDINARY_REVEAL_KEY = 'train_adventure/c/ito_makoto/fact/hologram';

// Story Map / act-drawer jumps land at the destination's entry 0, and every
// scene except one starts its note events at entry >= 1, so those controls
// can only seed a fresh key where a scene's ENTRY 0 names something never
// named before: Act 37 of the b1b→b6b branch holds Ito Makoto's first-ever
// name event at entry 0 (act1–act36 keys are forced-announced because the
// visited scene's strict ancestors all pass). The seed visits the whole
// branch chain but stops reading inside Act 36, leaving Act 37
// visited-but-not-passed and its own keys unannounced.
const DEEP_ACT36 = 'b1b_b2a_b3b_b4a_b5a_b6b_act36';
const DEEP_ACT37 = 'b1b_b2a_b3b_b4a_b5a_b6b_act37';
const DEEP_CHAIN = [
    'act1',
    'act2',
    'act3',
    'b1b_act4',
    'b1b_act5',
    'b1b_act6',
    'b1b_act7',
    'b1b_act8',
    'b1b_b2a_act9',
    'b1b_b2a_act10',
    'b1b_b2a_act11',
    'b1b_b2a_act12',
    'b1b_b2a_act13',
    'b1b_b2a_act14',
    'b1b_b2a_b3b_act15',
    'b1b_b2a_b3b_act16',
    'b1b_b2a_b3b_b4a_act17',
    'b1b_b2a_b3b_b4a_act18',
    'b1b_b2a_b3b_b4a_act19',
    'b1b_b2a_b3b_b4a_act20',
    'b1b_b2a_b3b_b4a_b5a_act21',
    'b1b_b2a_b3b_b4a_b5a_b6b_act22',
    'b1b_b2a_b3b_b4a_b5a_b6b_act23',
    'b1b_b2a_b3b_b4a_b5a_b6b_act24',
    'b1b_b2a_b3b_b4a_b5a_b6b_act25',
    'b1b_b2a_b3b_b4a_b5a_b6b_act26',
    'b1b_b2a_b3b_b4a_b5a_b6b_act27',
    'b1b_b2a_b3b_b4a_b5a_b6b_act28',
    'b1b_b2a_b3b_b4a_b5a_b6b_act29',
    'b1b_b2a_b3b_b4a_b5a_b6b_act30',
    'b1b_b2a_b3b_b4a_b5a_b6b_act31',
    'b1b_b2a_b3b_b4a_b5a_b6b_act32',
    'b1b_b2a_b3b_b4a_b5a_b6b_act33',
    'b1b_b2a_b3b_b4a_b5a_b6b_act34',
    'b1b_b2a_b3b_b4a_b5a_b6b_act35',
    DEEP_ACT36,
    DEEP_ACT37,
];
const DEEP_SEED = {
    sceneId: DEEP_ACT36,
    // Act 36's first note event sits at entry 5; entry 4 announces nothing
    // of its own beyond the already-passed acts 1–36.
    dialogueIndex: 4,
    visited: DEEP_CHAIN,
};
const DEEP_DESTINATION_KEY = 'train_adventure/c/ito_makoto/name';
// The first genuinely unannounced key after ordinary reading resumes from
// the Act 37 landing (Saito Ren is first named on this route at Act 39
// entry 73, after 248 already-announced lines).
const DEEP_ORDINARY_REVEAL_KEY = 'train_adventure/c/saito_ren/name';

const readerUrl = (dialogue: number, scene = 'act1') =>
    `/en/reader?story=${STORY_ID}&scene=${scene}&dialogue=${dialogue}`;

async function seedReaderPrefs(
    page: Page,
    mode?: 'visual' | 'text'
): Promise<void> {
    // Init scripts are serialized without their closure: the storage keys
    // must be literals inside the callback (the seedInstantTyping pattern
    // in character-notes.spec.ts). A module-scope const reference throws
    // ReferenceError inside the page and the prefs silently never apply.
    await page.addInitScript(
        ({ mode }) => {
            localStorage.setItem('aquila:reader-typing-speed:v1', 'instant');
            if (mode) localStorage.setItem('aquila:reader-mode:v1', mode);
        },
        { mode: mode ?? null }
    );
}

const savedPosition = async (page: Page) => {
    const record = await page.evaluate(
        ({ key, storyId }) => {
            const stored = JSON.parse(localStorage.getItem(key) ?? 'null');
            return stored?.[storyId] ?? null;
        },
        { key: PROGRESS_KEY, storyId: STORY_ID }
    );
    return { url: page.url(), record };
};

const currentLine = async (page: Page) => {
    const passage = page.locator('.passage-visible').first();
    await expect(passage).toBeVisible();
    return (await passage.innerText()).trim();
};

async function advanceDesktop(page: Page): Promise<void> {
    const reader = page.getByTestId('reader-ready');
    const continueButton = reader.getByRole('button', {
        name: t.reader.continue,
    });
    if (await continueButton.count()) {
        await continueButton.click();
    } else {
        await reader.getByRole('button', { name: t.reader.nextScene }).click();
    }
}

async function advancePhoneText(
    page: Page,
    locale: 'en' | 'zh' | 'ja' = 'en'
): Promise<void> {
    await page
        .getByRole('button', {
            name: getTranslations(locale).reader.tapToContinue,
        })
        .tap();
}

async function openReader(page: Page, url: string): Promise<void> {
    await page.clock.install();
    await page.goto(url);
    await expect(page.getByTestId('reader-ready')).toBeVisible({
        timeout: ASYNC_LOAD_TIMEOUT,
    });
    await page.addStyleTag({
        content:
            'astro-dev-toolbar, #auth-degraded-banner { display: none !important; }',
    });
}

/** Wait until the payload has produced reached keys, not merely until the
 *  store constructor has written an empty record. */
async function awaitNotesSeeded(page: Page): Promise<void> {
    await expect
        .poll(
            () =>
                page.evaluate(key => {
                    const record = JSON.parse(
                        localStorage.getItem(key) ?? '{}'
                    );
                    return (
                        Array.isArray(record.announced) &&
                        record.announced.length > 0
                    );
                }, NOTE_NOTIFICATIONS_KEY),
            { timeout: ASYNC_LOAD_TIMEOUT }
        )
        .toBe(true);
}

async function announcedKeys(page: Page): Promise<string[]> {
    return page.evaluate(key => {
        const record = JSON.parse(localStorage.getItem(key) ?? '{}');
        return Array.isArray(record.announced)
            ? [...record.announced].sort()
            : [];
    }, NOTE_NOTIFICATIONS_KEY);
}

async function openedKeys(page: Page): Promise<string[]> {
    return page.evaluate(key => {
        const record = JSON.parse(localStorage.getItem(key) ?? '{}');
        return Array.isArray(record.opened) ? [...record.opened].sort() : [];
    }, NOTE_NOTIFICATIONS_KEY);
}

async function expectAnnouncedKeys(page: Page, expected: string[]) {
    await expect.poll(() => announcedKeys(page)).toEqual([...expected].sort());
}

/** True when the reader element survived (no remount) between the two calls. */
async function rememberReaderNode(page: Page): Promise<void> {
    await page.evaluate(() => {
        (window as unknown as { __readerNode?: Element | null }).__readerNode =
            document.querySelector('[data-testid="reader-ready"]');
    });
}

async function expectSameReaderNode(page: Page): Promise<void> {
    const same = await page.evaluate(() => {
        const state = window as unknown as { __readerNode?: Element | null };
        const current = document.querySelector('[data-testid="reader-ready"]');
        return state.__readerNode !== null && state.__readerNode === current;
    });
    expect(same, 'the reader must not remount').toBe(true);
}

/** Arms a monotonic journal that records whether ANY note toast attaches
 *  after the call, via a generic DOM MutationObserver (no app hooks). The
 *  journal inspects each record's ADDED NODES — not the live DOM — so a
 *  toast that attaches and detaches before the callback runs, or arrives
 *  nested inside a wrapper element, is still caught (a detached node keeps
 *  matches()/querySelector() on its subtree). A point-in-time count cannot
 *  prove silence: a broken announce flashes a toast that a later consume
 *  dismisses before the next sample. */
async function armToastJournal(page: Page): Promise<void> {
    await page.evaluate(() => {
        const state = window as unknown as {
            __noteToastSeen?: boolean;
            __noteToastObserver?: MutationObserver;
        };
        state.__noteToastSeen = false;
        // Re-arming replaces the previous journal's observer.
        state.__noteToastObserver?.disconnect();
        // Anything already attached counts.
        if (document.querySelector('[data-testid="note-toast"]')) {
            state.__noteToastSeen = true;
        }
        const isToastNode = (node: Node): boolean =>
            node.nodeType === Node.ELEMENT_NODE &&
            ((node as Element).matches('[data-testid="note-toast"]') ||
                (node as Element).querySelector(
                    '[data-testid="note-toast"]'
                ) !== null);
        state.__noteToastObserver = new MutationObserver(records => {
            for (const record of records) {
                for (const node of record.addedNodes) {
                    if (isToastNode(node)) {
                        state.__noteToastSeen = true;
                        return;
                    }
                }
            }
        });
        state.__noteToastObserver.observe(document.documentElement, {
            childList: true,
            subtree: true,
        });
    });
}

/** No toast may have attached since `armToastJournal`, and none may be
 *  visible now. */
async function expectNoToastEver(page: Page): Promise<void> {
    expect(
        await page.evaluate(
            () =>
                (window as unknown as { __noteToastSeen?: boolean })
                    .__noteToastSeen
        ),
        'no note toast may attach during silent navigation'
    ).toBe(false);
    await expect(page.getByTestId('note-toast')).toHaveCount(0);
}

function boxesIntersect(
    a: { x: number; y: number; width: number; height: number },
    b: { x: number; y: number; width: number; height: number }
): boolean {
    return (
        a.x < b.x + b.width &&
        a.x + a.width > b.x &&
        a.y < b.y + b.height &&
        a.y + a.height > b.y
    );
}

async function settleReactiveLayout(page: Page): Promise<void> {
    let previous = '';
    let stableSamples = 0;
    await expect
        .poll(
            async () => {
                const current = JSON.stringify(await readerToastGeometry(page));
                stableSamples = current === previous ? stableSamples + 1 : 0;
                previous = current;
                return stableSamples;
            },
            { timeout: 5_000, intervals: [50, 100, 200] }
        )
        .toBeGreaterThanOrEqual(2);
}

async function readerToastGeometry(page: Page) {
    return page.evaluate(previousLineLabel => {
        const rect = (element: Element | null) => {
            if (!element) return null;
            const { x, y, width, height } = element.getBoundingClientRect();
            return { x, y, width, height };
        };
        const toolbar = document.querySelector('#mobile-reader-toolbar');
        const controls = toolbar
            ? [...toolbar.querySelectorAll('button, a')]
                  .filter(element => {
                      const style = getComputedStyle(element);
                      return (
                          style.display !== 'none' &&
                          style.visibility !== 'hidden'
                      );
                  })
                  .map(rect)
            : [];
        return {
            toast: rect(document.querySelector('[data-testid="note-toast"]')),
            dialogue: rect(document.querySelector('.mobile-dialogue-box')),
            menu: rect(document.querySelector('#mobile-reader-menu-trigger')),
            previousLine: rect(
                [...document.querySelectorAll('button[aria-label]')].find(
                    element =>
                        element.getAttribute('aria-label') === previousLineLabel
                ) ?? null
            ),
            toolbar: rect(toolbar),
            controls,
        };
    }, t.reader.previousLine);
}

test.describe('note notifications', () => {
    // Test-only probes of the journal itself (generic DOM observer, no app
    // hooks): each synchronously attaches a realistic toast node and removes
    // it again BEFORE the observer callback runs. The callback has therefore
    // not executed inside the same script (flag still false) and the live DOM
    // no longer contains the toast — only the recorded mutation nodes can
    // reveal the attachment.
    test('toast journal catches a toast that detaches before the observer callback', async ({
        page,
    }) => {
        await page.goto('/en/');
        await armToastJournal(page);

        const beforeCallback = await page.evaluate(() => {
            const toast = document.createElement('div');
            toast.setAttribute('data-testid', 'note-toast');
            document.body.appendChild(toast);
            toast.remove();
            return (window as unknown as { __noteToastSeen?: boolean })
                .__noteToastSeen;
        });
        expect(
            beforeCallback,
            'the observer callback must not have run inside the same script'
        ).toBe(false);
        await expect
            .poll(() =>
                page.evaluate(
                    () =>
                        (window as unknown as { __noteToastSeen?: boolean })
                            .__noteToastSeen
                )
            )
            .toBe(true);
    });

    test('toast journal catches a toast nested in a wrapper detached before the callback', async ({
        page,
    }) => {
        await page.goto('/en/');
        await armToastJournal(page);

        const beforeCallback = await page.evaluate(() => {
            const wrapper = document.createElement('div');
            const toast = document.createElement('div');
            toast.setAttribute('data-testid', 'note-toast');
            wrapper.appendChild(toast);
            document.body.appendChild(wrapper);
            wrapper.remove();
            return (window as unknown as { __noteToastSeen?: boolean })
                .__noteToastSeen;
        });
        expect(
            beforeCallback,
            'the observer callback must not have run inside the same script'
        ).toBe(false);
        await expect
            .poll(() =>
                page.evaluate(
                    () =>
                        (window as unknown as { __noteToastSeen?: boolean })
                            .__noteToastSeen
                )
            )
            .toBe(true);
    });

    test.describe('desktop', () => {
        test.use({ viewport: { width: 1440, height: 900 } });

        test('desktop VN: one toast for the age reveal, timer expiry, pill coexists', async ({
            page,
        }) => {
            await seedReaderPrefs(page, 'visual');
            await seedProgress(page, { [STORY_ID]: NOTE_BOUNDARY });
            await openReader(page, readerUrl(5));
            // Readiness WITHOUT opening Notes: no notification record is
            // seeded, so the persisted announced set can only grow through
            // the eager cached-notes load feeding the notification effect's
            // silent first-load seed — fixture data alone can never satisfy
            // this poll. (Seeding `opened` cannot substitute: the store
            // absorbs opened keys into announced, which would make the load
            // seed a persisted no-op and the dot-hidden state fixture-true.)
            const initialKeys = [
                'train_adventure/c/li_jie/met',
                'train_adventure/c/li_jie/name',
            ];
            await expect
                .poll(() => announcedKeys(page), {
                    timeout: ASYNC_LOAD_TIMEOUT,
                })
                .toEqual(initialKeys.sort());
            // The unread derivation is also eager-load output: it exists only
            // once the payload and the matching snapshot are ready. Nothing
            // below may open the sheet before the reveal.
            await expect(
                page
                    .locator('#reader-notes-trigger')
                    .getByTestId('reader-notes-dot')
            ).toBeVisible();
            await expect(page.locator('#reader-notes-trigger')).toHaveAttribute(
                'aria-label',
                `${notesT.title}, ${notesT.unread}`
            );
            // Prove the readiness came from eager loading, not an open.
            await expect(
                page.getByRole('dialog', { name: notesT.title })
            ).toHaveCount(0);
            await expect(
                page.getByText('Page 5 of 60', { exact: true })
            ).toBeVisible();
            // No toast on load: the reached markers are seeded silently. In VN
            // mode the resolver-less visual runtime (no PUBLIC_ASSET_BASE_URL
            // locally) reports the pilot's missing release as unavailable, so
            // the visual-status pill renders deterministically here.
            await expect(page.getByTestId('note-toast')).toHaveCount(0);
            const pill = page.getByTestId('visual-status');
            await expect(pill).toBeVisible();

            // Pause the fake clock so the toast's 4000ms timer starts exactly at
            // the advance below and the expiry split is deterministic. Pause
            // in the future: real page setup can outlast the fake-clock now,
            // and pauseAt cannot fast-forward to the past.
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            await advanceDesktop(page);
            await expect(
                page.getByText('Page 6 of 60', { exact: true })
            ).toBeVisible();
            const toast = page.getByTestId('note-toast');
            await expect(toast).toHaveCount(1);
            await expect(toast).toContainText('Li Jie');
            await expect(
                page
                    .locator('#reader-notes-trigger')
                    .getByTestId('reader-notes-dot')
            ).toBeVisible();
            await expect(page.locator('#reader-notes-trigger')).toHaveAttribute(
                'aria-label',
                `${notesT.title}, ${notesT.unread}`
            );
            await expectAnnouncedKeys(page, [
                'train_adventure/c/li_jie/fact/age',
                'train_adventure/c/li_jie/met',
                'train_adventure/c/li_jie/name',
            ]);
            // Timer bar is decoration; the dismissal is the 4000ms timeout.
            await expect(toast.locator('.toast-timer-bar')).toBeVisible();

            // The toast stacks directly above the status pill without
            // intersecting it.
            const toastBox = (await toast.boundingBox())!;
            const pillBox = (await pill.boundingBox())!;
            expect(
                boxesIntersect(toastBox, pillBox),
                'toast must not intersect the visual status pill'
            ).toBe(false);

            // Visible just under the timeout, gone right after it.
            await page.clock.runFor(3999);
            await expect(toast).toHaveCount(1);
            await page.clock.runFor(1);
            await expect(toast).toHaveCount(0);
            // Expiry is not an open: the age key must still be absent from
            // the persisted opened set. The met/name keys already lit the
            // dot before the reveal, so the dot cannot witness this — only
            // the persisted record can.
            expect(await openedKeys(page)).not.toContain(
                'train_adventure/c/li_jie/fact/age'
            );
            await expect(
                page
                    .locator('#reader-notes-trigger')
                    .getByTestId('reader-notes-dot')
            ).toBeVisible();
            await expect(page.locator('#reader-notes-trigger')).toHaveAttribute(
                'aria-label',
                `${notesT.title}, ${notesT.unread}`
            );

            // Expiry leaves the reached keys unopened (the toast view, not the
            // timeout, is what opens). Opening the sheet on desktop auto-selects
            // Li Jie's detail, which is exactly what clears its New tag — that
            // clearing is pinned by the auto-selected test below; here the sheet
            // must simply open at the reached item without a replayed toast.
            await page.clock.runFor(1000);
            await expect(page.getByTestId('note-toast')).toHaveCount(0);
            await page.locator('#reader-notes-trigger').click();
            const sheet = page.getByRole('dialog', { name: notesT.title });
            await expect(
                sheet.getByRole('button', { name: /Li Jie/ })
            ).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(sheet).toHaveCount(0);
        });

        test('desktop text: grouped toast View opens Mysteries at the target and Close restores everything', async ({
            page,
        }) => {
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: MYSTERY_BOUNDARY });
            await openReader(page, readerUrl(20, 'act2'));
            await awaitNotesSeeded(page);
            await expect
                .poll(
                    async () =>
                        (await savedPosition(page)).record?.dialogueIndex
                )
                .toBe(19);
            await rememberReaderNode(page);

            await advanceDesktop(page);
            const toast = page.getByTestId('note-toast');
            await expect(toast).toHaveCount(1);
            // Clue-first discovery: open + clue keys in ONE grouped toast.
            await expect(toast).toContainText('2 new notes');

            // Settled baseline, captured right before opening Notes: the advance
            // above is ordinary reading, so Close must restore the position as it
            // was at the View click (the pre-advance poll only settles the load).
            // The fake clock freezes the 500ms persist debounce, so run it out
            // first or the saved record would trail the replaced URL.
            await page.clock.runFor(600);
            const position = await savedPosition(page);
            expect(position.record?.dialogueIndex).toBe(20);
            const line = await currentLine(page);
            await toast.getByRole('button', { name: notesT.view }).click();
            await expect(toast).toHaveCount(0);
            const sheet = page.getByRole('dialog', { name: notesT.title });
            await expect(sheet).toBeVisible();
            await expect(
                sheet.getByRole('tab', { name: notesT.mysteriesTab })
            ).toHaveAttribute('aria-selected', 'true');
            await expect(
                sheet.getByRole('heading', { name: TUNNEL_TITLE })
            ).toBeVisible();
            await expect(
                sheet.getByText(
                    'The train has been inside a tunnel that normally takes five minutes for twenty minutes.'
                )
            ).toBeVisible();

            await page.keyboard.press('Escape');
            await expect(sheet).toHaveCount(0);
            await page.clock.runFor(600);
            expect(await savedPosition(page)).toEqual(position);
            expect(await currentLine(page)).toBe(line);
            await expectSameReaderNode(page);
        });

        test('desktop text: one line revealing a character fact and a mystery clue toasts once as a group', async ({
            page,
        }) => {
            await seedReaderPrefs(page);
            await seedProgress(page, {
                [STORY_ID]: {
                    sceneId: 'act2',
                    dialogueIndex: 51,
                    visited: ['act1', 'act2'],
                },
            });
            await openReader(page, readerUrl(52, 'act2'));
            await awaitNotesSeeded(page);
            const beforeJump = await announcedKeys(page);
            expect(beforeJump).not.toContain(DRAWING_KEY);
            // Pause in the future: real page setup can outlast the fake-clock
            // now, and pauseAt cannot fast-forward to the past.
            await page.clock.pauseAt(new Date(Date.now() + 60_000));

            await advanceDesktop(page);
            const toast = page.getByTestId('note-toast');
            await expect(toast).toHaveCount(1);
            // act2 entry 52 carries the Quiet Girl's drawing fact AND the
            // spiral mystery's clue-first unlock: fact + implied open + clue
            // keys from ONE reached-set change land in ONE grouped toast.
            await expect(toast).toContainText('3 new notes');
            await expectAnnouncedKeys(page, [
                ...beforeJump,
                DRAWING_KEY,
                SPIRAL_OPEN_KEY,
                SPIRAL_TOTEM_KEY,
            ]);

            // Grouped View lands on the first fresh item (characters before
            // mysteries); the Mysteries tab lists the spiral as New until its
            // own detail is opened.
            await toast.getByRole('button', { name: notesT.view }).click();
            const sheet = page.getByRole('dialog', { name: notesT.title });
            await expect(sheet).toBeVisible();
            await expect(
                sheet.getByRole('tab', { name: notesT.charactersTab })
            ).toHaveAttribute('aria-selected', 'true');
            await sheet.getByRole('tab', { name: notesT.mysteriesTab }).click();
            const spiralRow = sheet.getByRole('button', {
                name: SPIRAL_TITLE,
            });
            await expect(spiralRow).toContainText(notesT.new);
            await spiralRow.click();
            await expect(
                sheet.getByRole('heading', { name: SPIRAL_TITLE })
            ).toBeVisible();
            await expect(
                sheet.getByText(
                    'The sketchbook page shows neither a person nor a landscape, but a strange totem of complex spirals, sharp angles and twisted lines.'
                )
            ).toBeVisible();
            // Opening its detail consumed the grouped item's New tag.
            await expect(spiralRow).not.toContainText(notesT.new);
        });

        test('reload never replays announced keys but the next reveal still notifies', async ({
            page,
        }) => {
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: NOTE_BOUNDARY });
            await openReader(page, readerUrl(5));
            await awaitNotesSeeded(page);
            const seedKeys = [
                'train_adventure/c/li_jie/met',
                'train_adventure/c/li_jie/name',
            ];
            await expectAnnouncedKeys(page, seedKeys);
            await expect(page.locator('#reader-notes-trigger')).toHaveAttribute(
                'aria-label',
                `${notesT.title}, ${notesT.unread}`
            );

            await advanceDesktop(page);
            const toast = page.getByTestId('note-toast');
            await expect(toast).toHaveCount(1);
            const ageKeys = [...seedKeys, 'train_adventure/c/li_jie/fact/age'];
            await expectAnnouncedKeys(page, ageKeys);
            await page.clock.runFor(4200);
            await expect(toast).toHaveCount(0);
            const announced = await page.evaluate(
                key => JSON.parse(localStorage.getItem(key) ?? '{}').announced,
                NOTE_NOTIFICATIONS_KEY
            );
            expect(announced).toContain('train_adventure/c/li_jie/fact/age');

            await page.reload();
            await expect(page.getByTestId('reader-ready')).toBeVisible({
                timeout: ASYNC_LOAD_TIMEOUT,
            });
            // The localized unread control is only derived after Notes has a
            // matched payload/snapshot; exact keys must survive the reload.
            await expect(page.locator('#reader-notes-trigger')).toHaveAttribute(
                'aria-label',
                `${notesT.title}, ${notesT.unread}`
            );
            await expectAnnouncedKeys(page, ageKeys);
            await expect(page.getByTestId('note-toast')).toHaveCount(0);
            await advanceDesktop(page);
            // The habit fact (act1 entry 6) was never announced: it notifies.
            await expect(page.getByTestId('note-toast')).toHaveCount(1);
            await expect(page.getByTestId('note-toast')).toContainText(
                'Li Jie'
            );
            await expectAnnouncedKeys(page, [
                ...ageKeys,
                'train_adventure/c/li_jie/fact/habit',
            ]);
        });

        test('desktop Story Map jump is silent and browser history restores silently', async ({
            page,
        }) => {
            // The ordinary-reading walk to the first fresh reveal runs 248
            // already-announced lines; a generous budget documents that.
            test.setTimeout(180_000);
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: DEEP_SEED });
            await openReader(page, readerUrl(5, DEEP_ACT36));
            await awaitNotesSeeded(page);
            const beforeJump = await announcedKeys(page);
            // The load announced every passed-act key (acts 1–36); Act 37's
            // own keys are genuinely unannounced because the scene was
            // entered but never passed and the saved position never crossed
            // its first line.
            expect(beforeJump).toContain(
                'train_adventure/c/shimizu_emi/fact/earphones'
            );
            expect(beforeJump).not.toContain(DEEP_DESTINATION_KEY);
            expect(beforeJump).not.toContain(DEEP_ORDINARY_REVEAL_KEY);
            await armToastJournal(page);

            // Jump to Act 37 via the Story Map selection CTA. With the
            // current scene inside the Act 22–37 run, that run is expanded
            // and "Act 37" is directly clickable (branch runs label their
            // scene nodes "<act> — <branch>").
            await page
                .getByRole('button', { name: t.reader.openSettings })
                .click();
            const settings = page.getByRole('dialog', {
                name: t.reader.settingsTitle,
            });
            await expect(settings).toBeVisible();
            await settings
                .getByRole('button', { name: t.reader.storyMap.title })
                .click();
            const map = page.getByRole('dialog', {
                name: t.reader.storyMap.title,
            });
            await expect(map).toBeVisible();
            const surface = map.getByTestId('story-map-surface');
            await surface.getByRole('button', { name: /Act 37/ }).click();
            await map
                .getByRole('button', {
                    name: t.reader.storyMap.jumpTo.replace('{label}', 'Act 37'),
                })
                .click();
            await expect(page).toHaveURL(new RegExp(`scene=${DEEP_ACT37}`));
            // The silent jump must seed exactly the destination's fresh key
            // with NO toast ever attaching — not even a transient one. A
            // diff-based announce flashes a toast that a later consume
            // dismisses, which a point-in-time count misses, so observe a
            // full post-jump consume window before judging the journal.
            const jumpAt = Date.now();
            await expect
                .poll(
                    async () => ({
                        seeded: (await announcedKeys(page)).includes(
                            DEEP_DESTINATION_KEY
                        ),
                        settled: Date.now() - jumpAt >= 2_000,
                    }),
                    { intervals: [200], timeout: ASYNC_LOAD_TIMEOUT }
                )
                .toEqual({ seeded: true, settled: true });
            await expectNoToastEver(page);
            await expectAnnouncedKeys(page, [
                ...beforeJump,
                DEEP_DESTINATION_KEY,
            ]);

            // Browser history back/forward applies cached sessions silently.
            await page.goBack();
            await expect(page).toHaveURL(new RegExp(`scene=${DEEP_ACT36}`));
            await expect(page).toHaveURL(/dialogue=5/);
            await expect(page.getByTestId('note-toast')).toHaveCount(0);
            await expectAnnouncedKeys(page, [
                ...beforeJump,
                DEEP_DESTINATION_KEY,
            ]);

            await page.goForward();
            await expect(page).toHaveURL(new RegExp(`scene=${DEEP_ACT37}`));
            await expect(page).toHaveURL(/dialogue=1/);
            await expectNoToastEver(page);
            await expectAnnouncedKeys(page, [
                ...beforeJump,
                DEEP_DESTINATION_KEY,
            ]);

            // History itself stays silent, but the next ordinary reading
            // reveal after it must still notify with the exact new keys.
            // Saito Ren is first named on this route at Act 39 entry 73, so
            // the walk crosses two already-announced scene boundaries before
            // the toast.
            let toastSeen = false;
            for (let index = 0; index < 300 && !toastSeen; index += 1) {
                await advanceDesktop(page);
                toastSeen = (await page.getByTestId('note-toast').count()) > 0;
            }
            await expect(page.getByTestId('note-toast')).toContainText(
                'Saito Ren'
            );
            await expectAnnouncedKeys(page, [
                ...beforeJump,
                DEEP_DESTINATION_KEY,
                DEEP_ORDINARY_REVEAL_KEY,
            ]);
        });

        test('same-scene Back/Forward silently seeds the fresh drawing and spiral clue; ordinary Act 3 reveal still toasts', async ({
            page,
        }) => {
            await seedReaderPrefs(page);
            await seedProgress(page, {
                [STORY_ID]: {
                    sceneId: 'act2',
                    dialogueIndex: 51,
                    visited: ['act1', 'act2'],
                },
            });
            await openReader(page, readerUrl(52, 'act2'));
            await awaitNotesSeeded(page);
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            const beforeJump = await announcedKeys(page);
            expect(beforeJump).not.toContain(DRAWING_KEY);
            expect(beforeJump).not.toContain(SPIRAL_OPEN_KEY);
            expect(beforeJump).not.toContain(ACT3_ORDINARY_REVEAL_KEY);
            await armToastJournal(page);

            // Seed a real same-scene browser-history destination without
            // reading it first; popstate must apply the new index silently.
            await page.evaluate(() => {
                const destination = new URL(location.href);
                destination.searchParams.set('dialogue', '53');
                history.pushState(history.state, '', destination.toString());
            });
            await page.goBack();
            await expect(page).toHaveURL(/scene=act2.*dialogue=52/);
            await expect(page.getByTestId('note-toast')).toHaveCount(0);
            await expectAnnouncedKeys(page, beforeJump);

            await page.goForward();
            await expect(page).toHaveURL(/scene=act2.*dialogue=53/);
            // The fresh destination must seed with NO toast ever attaching
            // across the whole Back/Forward navigation — not even a
            // transient one. A diff-based announce flashes a toast that a
            // later consume dismisses, which a point-in-time count misses,
            // so observe a full post-jump consume window before judging
            // the journal armed before the navigation.
            const forwardAt = Date.now();
            await expect
                .poll(
                    async () => ({
                        seeded: (await announcedKeys(page)).includes(
                            DRAWING_KEY
                        ),
                        settled: Date.now() - forwardAt >= 2_000,
                    }),
                    { intervals: [200], timeout: ASYNC_LOAD_TIMEOUT }
                )
                .toEqual({ seeded: true, settled: true });
            await expectNoToastEver(page);
            await expectAnnouncedKeys(page, [
                ...beforeJump,
                DRAWING_KEY,
                SPIRAL_OPEN_KEY,
                SPIRAL_TOTEM_KEY,
            ]);

            let ordinaryRevealSeen = false;
            for (
                let index = 0;
                index < 100 && !ordinaryRevealSeen;
                index += 1
            ) {
                await advanceDesktop(page);
                ordinaryRevealSeen = (await announcedKeys(page)).includes(
                    ACT3_ORDINARY_REVEAL_KEY
                );
            }
            await expect(page.getByTestId('note-toast')).toContainText(
                'Irritable Husband'
            );
            await expectAnnouncedKeys(page, [
                ...beforeJump,
                DRAWING_KEY,
                SPIRAL_OPEN_KEY,
                SPIRAL_TOTEM_KEY,
                // The walk crosses the spiral's second clue (act2 entry 53)
                // and the moons' clue-first unlock (act3 entry 5) before
                // Ito Makoto's hologram fact at act3 entry 13.
                'train_adventure/m/sketchbook_spiral/clue/unsettling_symmetry',
                MOONS_OPEN_KEY,
                MOONS_CLUE_KEY,
                ACT3_ORDINARY_REVEAL_KEY,
            ]);
        });

        test('desktop auto-selected detail clears only its item across tab switches', async ({
            page,
        }) => {
            await seedReaderPrefs(page);
            await seedProgress(page, {
                [STORY_ID]: {
                    sceneId: 'act2',
                    dialogueIndex: 5,
                    visited: ['act1', 'act2'],
                },
            });
            await page.goto(`/en/notes?story=${STORY_ID}`);
            const tablist = page.getByRole('tablist', { name: notesT.title });
            await expect(tablist).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });

            const liJie = page.getByRole('button', { name: /Li Jie/ });
            const kenta = page.getByRole('button', {
                name: /Loudmouth Student/,
            });
            // The desktop detail auto-opens the first met character on sheet
            // open: only that item's New tag clears.
            await expect(liJie).not.toContainText(notesT.new);
            await expect(kenta).toContainText(notesT.new);

            // A tab round-trip re-selects the first item; nothing else clears.
            await tablist
                .getByRole('tab', { name: notesT.mysteriesTab })
                .click();
            await tablist
                .getByRole('tab', { name: notesT.charactersTab })
                .click();
            await expect(kenta).toContainText(notesT.new);

            // Opened state survives a reload; the untouched item is still New.
            await page.reload();
            await expect(
                page.getByRole('button', { name: /Li Jie/ })
            ).not.toContainText(notesT.new);
            await expect(
                page.getByRole('button', { name: /Loudmouth Student/ })
            ).toContainText(notesT.new);
        });
    });

    test.describe('phone', () => {
        test.use({
            viewport: { width: 390, height: 844 },
            isMobile: true,
            hasTouch: true,
        });

        test('phone text: grouped toast View opens the detail dialog; grid alone clears nothing', async ({
            page,
        }) => {
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: MYSTERY_BOUNDARY });
            await openReader(page, readerUrl(20, 'act2'));
            await awaitNotesSeeded(page);
            await rememberReaderNode(page);

            await advancePhoneText(page);
            const toast = page.getByTestId('note-toast');
            await expect(toast).toHaveCount(1);
            await expect(toast).toContainText('2 new notes');

            // Settled baseline, captured right before opening Notes: the advance
            // above is ordinary reading, so Close must restore the position as it
            // was at the View click, not rewind it. The fake clock freezes the
            // 500ms persist debounce, so run it out first or the saved record
            // would trail the replaced URL.
            await page.clock.runFor(600);
            const position = await savedPosition(page);
            expect(position.record?.dialogueIndex).toBe(20);
            const line = await currentLine(page);

            await toast.getByRole('button', { name: notesT.view }).click();
            const sheet = page.getByRole('dialog', { name: notesT.title });
            await expect(sheet).toBeVisible();
            // Phone: the target opens the full-screen detail directly.
            const detail = page.getByRole('dialog', { name: TUNNEL_TITLE });
            await expect(detail).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });
            await expect(
                detail.getByText(
                    'The train has been inside a tunnel that normally takes five minutes for twenty minutes.'
                )
            ).toBeVisible();

            await detail.getByRole('button', { name: notesT.back }).click();
            await expect(detail).not.toBeVisible();
            await page.keyboard.press('Escape');
            await expect(sheet).toHaveCount(0);
            await page.clock.runFor(600);
            expect(await savedPosition(page)).toEqual(position);
            expect(await currentLine(page)).toBe(line);
            await expectSameReaderNode(page);
        });

        test('phone VN: grouped toast behaves identically over the visual reader', async ({
            page,
        }) => {
            await seedReaderPrefs(page, 'visual');
            await seedProgress(page, { [STORY_ID]: MYSTERY_BOUNDARY });
            await openReader(page, readerUrl(20, 'act2'));
            await awaitNotesSeeded(page);
            await rememberReaderNode(page);

            await page
                .getByTestId('reader-ready')
                .getByRole('button', { name: t.reader.continue })
                .tap();
            const toast = page.getByTestId('note-toast');
            await expect(toast).toHaveCount(1);
            await expect(toast).toContainText('2 new notes');

            // Settled baseline, captured right before opening Notes: the advance
            // above is ordinary reading, so Close must restore the position as it
            // was at the View click, not rewind it. The fake clock freezes the
            // 500ms persist debounce, so run it out first or the saved record
            // would trail the replaced URL.
            await page.clock.runFor(600);
            const position = await savedPosition(page);
            expect(position.record?.dialogueIndex).toBe(20);
            const line = await currentLine(page);

            await toast.getByRole('button', { name: notesT.view }).click();
            await expect(toast).toHaveCount(0);
            const sheet = page.getByRole('dialog', { name: notesT.title });
            await expect(sheet).toBeVisible();
            const detail = page.getByRole('dialog', { name: TUNNEL_TITLE });
            await expect(detail).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });
            await detail.getByRole('button', { name: notesT.back }).click();
            await expect(detail).not.toBeVisible();
            await page.keyboard.press('Escape');
            await expect(sheet).toHaveCount(0);
            await page.clock.runFor(600);
            expect(await savedPosition(page)).toEqual(position);
            expect(await currentLine(page)).toBe(line);
            await expectSameReaderNode(page);
        });

        test('phone act drawer jump is silent; the next ordinary reveal still notifies', async ({
            page,
        }) => {
            // The ordinary-reading walk to the first fresh reveal runs 248
            // already-announced lines; a generous budget documents that.
            test.setTimeout(180_000);
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: DEEP_SEED });
            await openReader(page, readerUrl(5, DEEP_ACT36));
            await awaitNotesSeeded(page);
            const beforeJump = await announcedKeys(page);
            expect(beforeJump).toContain(
                'train_adventure/c/shimizu_emi/fact/earphones'
            );
            expect(beforeJump).not.toContain(DEEP_DESTINATION_KEY);
            expect(beforeJump).not.toContain(DEEP_ORDINARY_REVEAL_KEY);
            await armToastJournal(page);

            // Jump to Act 37 through the act drawer (a silent navigation).
            // The drawer is the phone counterpart of the Story Map jump: its
            // destination must seed a genuinely unannounced key too.
            await page.locator('#mobile-reader-menu-trigger').tap();
            await page
                .getByRole('button', { name: t.reader.openActsPanel })
                .tap();
            const drawer = page.getByRole('dialog', {
                name: t.reader.actPanel,
            });
            await expect(drawer).toBeVisible();
            await drawer.getByRole('button', { name: /Act 37/ }).click();
            await expect(page).toHaveURL(new RegExp(`scene=${DEEP_ACT37}`));
            // Same rule as the Story Map jump: seed the destination's fresh
            // key with NO toast ever attaching. Observe a full post-jump
            // consume window before judging the journal — a diff-based
            // announce flashes a toast that a later consume dismisses, which
            // a point-in-time count misses.
            const jumpAt = Date.now();
            await expect
                .poll(
                    async () => ({
                        seeded: (await announcedKeys(page)).includes(
                            DEEP_DESTINATION_KEY
                        ),
                        settled: Date.now() - jumpAt >= 2_000,
                    }),
                    { intervals: [200], timeout: ASYNC_LOAD_TIMEOUT }
                )
                .toEqual({ seeded: true, settled: true });
            await expectNoToastEver(page);
            await expectAnnouncedKeys(page, [
                ...beforeJump,
                DEEP_DESTINATION_KEY,
            ]);

            // Ordinary advances through already-announced entries never
            // toast. The first unannounced reveal after the jump is Saito
            // Ren's naming at Act 39 entry 73: the walk crosses two
            // already-announced scene boundaries, and the tap that lands on a
            // fresh scene can be consumed by the transition, so advance until
            // the toast appears instead of counting taps.
            let toastSeen = false;
            for (let index = 0; index < 300 && !toastSeen; index += 1) {
                await advancePhoneText(page);
                toastSeen = (await page.getByTestId('note-toast').count()) > 0;
            }
            const toast = page.getByTestId('note-toast');
            await expect(toast).toContainText('Saito Ren');
            await expectAnnouncedKeys(page, [
                ...beforeJump,
                DEEP_DESTINATION_KEY,
                DEEP_ORDINARY_REVEAL_KEY,
            ]);
        });

        test('phone unread dot persists across reload and transfers with the chrome', async ({
            page,
        }) => {
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: NOTE_BOUNDARY });
            await openReader(page, readerUrl(5));

            // Collapsed chrome: dot on the persistent menu trigger.
            const trigger = page.locator('#mobile-reader-menu-trigger');
            await expect(
                trigger.locator('[data-testid="mobile-notes-dot"]')
            ).toBeVisible();

            await page.reload();
            await expect(page.locator('.mobile-reader')).toBeVisible({
                timeout: ASYNC_LOAD_TIMEOUT,
            });
            const triggerAfter = page.locator('#mobile-reader-menu-trigger');
            await expect(
                triggerAfter.locator('[data-testid="mobile-notes-dot"]')
            ).toBeVisible();

            // Expanded chrome: the dot transfers to the toolbar Notes button.
            await triggerAfter.tap();
            const toolbarNotes = page.getByRole('button', {
                name: notesT.title,
                exact: true,
            });
            await expect(
                toolbarNotes.locator('[data-testid="mobile-notes-dot"]')
            ).toBeVisible();
            await expect(
                triggerAfter.locator('[data-testid="mobile-notes-dot"]')
            ).toHaveCount(0);

            // Collapsed again: back on the trigger.
            await triggerAfter.tap();
            await expect(
                triggerAfter.locator('[data-testid="mobile-notes-dot"]')
            ).toBeVisible();
        });

        test('phone notes grid alone clears nothing; the visible detail clears its item', async ({
            page,
        }) => {
            await seedProgress(page, {
                [STORY_ID]: {
                    sceneId: 'act2',
                    dialogueIndex: 5,
                    visited: ['act1', 'act2'],
                },
            });
            await page.goto(`/en/notes?story=${STORY_ID}`);
            const tablist = page.getByRole('tablist', { name: notesT.title });
            await expect(tablist).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });

            const liJie = page.getByRole('button', { name: /Li Jie/ });
            const kenta = page.getByRole('button', {
                name: /Loudmouth Student/,
            });
            // Grid without a visible detail: nothing counts as opened.
            await expect(liJie).toContainText(notesT.new);
            await expect(kenta).toContainText(notesT.new);

            await liJie.tap();
            const detail = page.locator('.mobile-dialog');
            await expect(detail).toBeVisible();
            await expect(liJie).not.toContainText(notesT.new);
            await expect(kenta).toContainText(notesT.new);
        });

        test('phone toast clears the chrome and dialogue box; actions stay 44px; moves below the toolbar', async ({
            page,
        }) => {
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: NOTE_BOUNDARY });
            await openReader(page, readerUrl(5));
            await awaitNotesSeeded(page);
            // Pause in the future: real page setup can outlast the fake-clock
            // now, and pauseAt cannot fast-forward to the past.
            await page.clock.pauseAt(new Date(Date.now() + 60_000));

            await advancePhoneText(page);
            const toast = page.getByTestId('note-toast');
            await expect(toast).toHaveCount(1);

            const toastBox = (await toast.boundingBox())!;
            expect(
                toastBox.width,
                'phone toast should match the compact reference card width'
            ).toBeGreaterThanOrEqual(320);
            expect(
                toastBox.height,
                'phone toast should show the reference-like hierarchy'
            ).toBeGreaterThanOrEqual(76);
            const timerBox = (await toast
                .locator('.toast-timer-bar')
                .boundingBox())!;
            expect(timerBox.height).toBeGreaterThanOrEqual(3);
            const triggerBox = (await page
                .locator('#mobile-reader-menu-trigger')
                .boundingBox())!;
            const dialogueBox = (await page
                .locator('.mobile-dialogue-box')
                .boundingBox())!;
            expect(
                boxesIntersect(toastBox, triggerBox),
                'toast must not intersect the menu trigger'
            ).toBe(false);
            expect(
                boxesIntersect(toastBox, dialogueBox),
                'toast must not intersect the dialogue box'
            ).toBe(false);

            // Buttons are comfortable tap targets.
            for (const name of [notesT.view, notesT.dismiss]) {
                const box = (await toast
                    .getByRole('button', { name })
                    .boundingBox())!;
                expect(box.height).toBeGreaterThanOrEqual(44);
                expect(box.width).toBeGreaterThanOrEqual(44);
            }

            // Expanding the chrome moves the toast below the visible toolbar.
            await page.locator('#mobile-reader-menu-trigger').tap();
            const toolbar = page.locator('#mobile-reader-toolbar');
            await expect(toolbar).toBeVisible();
            await expect
                .poll(
                    async () => {
                        const shifted = await toast.boundingBox();
                        const bar = await toolbar.boundingBox();
                        return Boolean(
                            shifted &&
                            bar &&
                            !boxesIntersect(shifted, bar) &&
                            shifted.y > bar.y
                        );
                    },
                    { timeout: 5_000 }
                )
                .toBe(true);
            const toolbarBox = (await toolbar.boundingBox())!;
            const shiftedBox = (await toast.boundingBox())!;
            expect(shiftedBox.y).toBeGreaterThan(toolbarBox.y);
            expect(
                boxesIntersect(shiftedBox, toolbarBox),
                'toast must not intersect the expanded toolbar'
            ).toBe(false);

            // A resize within the phone breakpoint rewraps the toolbar. Assert
            // its bottom actually moves, then measure the toast's 8px gap from
            // that new edge so the old anchor cannot satisfy this check.
            const toolbarBottomBeforeResize = toolbarBox.y + toolbarBox.height;
            await page.setViewportSize({ width: 280, height: 844 });
            await expect
                .poll(async () => {
                    const bar = await toolbar.boundingBox();
                    return bar ? bar.y + bar.height : null;
                })
                .not.toBe(toolbarBottomBeforeResize);
            const resizedToolbarBox = (await toolbar.boundingBox())!;
            const resizedToastBox = (await toast.boundingBox())!;
            const toastGap =
                resizedToastBox.y -
                (resizedToolbarBox.y + resizedToolbarBox.height);
            expect(toastGap).toBeGreaterThanOrEqual(8);
            expect(toastGap).toBeLessThanOrEqual(9);
        });

        for (const { locale, label } of [
            { locale: 'en', label: 'Li Jie' },
            { locale: 'zh', label: '李杰' },
            { locale: 'ja', label: 'リー・ジエ' },
        ] as const) {
            test(`single-item toast keeps its reached label visible at 280px (${locale})`, async ({
                page,
            }) => {
                await page.setViewportSize({ width: 280, height: 844 });
                await seedReaderPrefs(page);
                await seedProgress(page, { [STORY_ID]: NOTE_BOUNDARY });
                await openReader(
                    page,
                    `/${locale}/reader?story=${STORY_ID}&scene=act1&dialogue=5`
                );
                await awaitNotesSeeded(page);
                await page.clock.pauseAt(new Date(Date.now() + 60_000));
                await advancePhoneText(page, locale);

                const toast = page.getByTestId('note-toast');
                await expect(toast).toHaveCount(1);
                const localeNotes = getTranslations(locale).notes;
                await expect(toast).toContainText(localeNotes.newNote);
                const headline = toast.locator(
                    'div[aria-hidden="true"] p.text-base.font-semibold'
                );
                await expect(headline).toHaveText(label);
                const layout = await headline.evaluate(element => {
                    const style = getComputedStyle(element);
                    return {
                        width: element.clientWidth,
                        height: element.clientHeight,
                        scrollWidth: element.scrollWidth,
                        scrollHeight: element.scrollHeight,
                        whiteSpace: style.whiteSpace,
                        textOverflow: style.textOverflow,
                    };
                });
                expect(
                    layout.scrollWidth,
                    `${locale}: label content ${layout.scrollWidth}px exceeds ${layout.width}px`
                ).toBeLessThanOrEqual(layout.width);
                expect(
                    layout.scrollHeight,
                    `${locale}: label content ${layout.scrollHeight}px exceeds ${layout.height}px`
                ).toBeLessThanOrEqual(layout.height);
                expect(layout.textOverflow).not.toBe('ellipsis');
                for (const name of [localeNotes.view, localeNotes.dismiss]) {
                    const box = (await toast
                        .getByRole('button', { name })
                        .boundingBox())!;
                    expect(box.width).toBeGreaterThanOrEqual(44);
                    expect(box.height).toBeGreaterThanOrEqual(44);
                }
            });
        }

        test('synthetic solved Mystery text wraps without hiding provenance or locked clues at 280px', async ({
            page,
        }) => {
            await page.setViewportSize({ width: 280, height: 844 });
            await seedProgress(page, {
                [STORY_ID]: {
                    sceneId: 'act2',
                    dialogueIndex: 20,
                    visited: ['act1', 'act2'],
                },
            });
            const tablist = await openStandaloneNotes(
                page,
                `?story=${STORY_ID}&tab=mysteries`
            );
            await tablist
                .getByRole('tab', { name: notesT.mysteriesTab })
                .click();
            const tile = page.getByRole('button', {
                name: /The Endless Tunnel/,
            });
            await expect(tile).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });
            await tile.tap();
            const detail = page.getByRole('dialog', { name: TUNNEL_TITLE });
            await expect(detail).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });
            await expect(detail.locator('.clues li.locked')).toHaveCount(1);

            const synthetic = {
                state: 'solved' as const,
                clue: `SYNTHETIC_CLUE_${'c'.repeat(120)}`,
                answer: `SYNTHETIC_ANSWER_${'a'.repeat(120)}`,
                answerAct: 'Act 3',
            };
            const treatment = await page.evaluate(
                ({ state, clue, answer, answerAct }) => {
                    const dialog = document.querySelector('.mobile-dialog');
                    const clueText = dialog?.querySelector(
                        '.clues li:not(.locked) p'
                    );
                    const locked = dialog?.querySelector('.answer-locked');
                    if (!clueText || !locked)
                        throw new Error('Synthetic fixture target missing');
                    const lockedStyle = getComputedStyle(locked);
                    const before = {
                        background: lockedStyle.backgroundColor,
                        border: lockedStyle.borderColor,
                        borderStyle: lockedStyle.borderStyle,
                    };
                    clueText.textContent = clue;
                    locked.classList.replace(
                        'answer-locked',
                        'answer-' + state
                    );
                    locked.replaceChildren();
                    const answerText = clueText.cloneNode(
                        false
                    ) as HTMLParagraphElement;
                    answerText.textContent = answer;
                    const provenance = clueText
                        .closest('li')
                        ?.querySelector('small')
                        ?.cloneNode(false) as HTMLElement | undefined;
                    if (!provenance)
                        throw new Error('Synthetic act label target missing');
                    provenance.textContent = answerAct;
                    locked.append(answerText, provenance);
                    const solvedStyle = getComputedStyle(locked);
                    return {
                        before,
                        solved: {
                            background: solvedStyle.backgroundColor,
                            border: solvedStyle.borderColor,
                            borderStyle: solvedStyle.borderStyle,
                        },
                    };
                },
                {
                    state: synthetic.state,
                    clue: synthetic.clue,
                    answer: synthetic.answer,
                    answerAct: synthetic.answerAct,
                }
            );
            await settleReactiveLayout(page);

            const textGeometry = await detail.evaluate(dialog => {
                const rect = (element: Element) => {
                    const box = element.getBoundingClientRect();
                    return {
                        width: box.width,
                        clientWidth: (element as HTMLElement).clientWidth,
                        scrollWidth: (element as HTMLElement).scrollWidth,
                    };
                };
                const clue = dialog.querySelector('.clues li:not(.locked) p')!;
                const answer = dialog.querySelector('.answer-solved p')!;
                return { clue: rect(clue), answer: rect(answer) };
            });
            const overflowing = Object.entries(textGeometry).filter(
                ([, box]) => box.scrollWidth > box.clientWidth
            );
            expect(
                overflowing,
                `synthetic clue/answer overflow: ${JSON.stringify(textGeometry)}`
            ).toEqual([]);
            await expect(
                detail.getByText(synthetic.clue, { exact: true })
            ).toBeVisible();
            await expect(
                detail.getByText(synthetic.answer, { exact: true })
            ).toBeVisible();
            await expect(detail.getByText(synthetic.answerAct)).toBeVisible();
            await expect(detail.locator('.clues li.locked')).toHaveCount(1);
            expect(treatment.solved.background).not.toBe(
                treatment.before.background
            );
            expect(treatment.solved.border).not.toBe(treatment.before.border);
            expect(treatment.solved.borderStyle).toBe('solid');
            expect(treatment.before.borderStyle).toBe('dashed');
            await expectNoMysteryLeak(detail, UNREACHED_AFTER_TUNNEL, page);
        });

        test('short phone text toast avoids controls and passage in both toolbar states after reflow', async ({
            page,
        }) => {
            await page.setViewportSize({ width: 390, height: 490 });
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: MYSTERY_BOUNDARY });
            await openReader(page, readerUrl(20, 'act2'));
            await awaitNotesSeeded(page);
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            await advancePhoneText(page);

            const toast = page.getByTestId('note-toast');
            await expect(toast).toHaveCount(1);
            await expect(toast).toContainText('2 new notes');
            const passageText = await currentLine(page);
            expect(
                passageText.length,
                'use a real long reader passage'
            ).toBeGreaterThanOrEqual(100);

            const assertClear = async (state: string) => {
                await settleReactiveLayout(page);
                const geometry = await readerToastGeometry(page);
                expect(
                    geometry.toast,
                    `${state}: toast missing`
                ).not.toBeNull();
                expect(
                    geometry.dialogue,
                    `${state}: passage missing`
                ).not.toBeNull();
                if (!geometry.toast || !geometry.dialogue) return;
                const headlineLayout = await toast
                    .locator('.toast-headline')
                    .evaluate(element => ({
                        width: element.clientWidth,
                        height: element.clientHeight,
                        scrollWidth: element.scrollWidth,
                        scrollHeight: element.scrollHeight,
                    }));
                expect(
                    headlineLayout.scrollWidth,
                    `${state}: grouped headline width ${headlineLayout.scrollWidth}px exceeds ${headlineLayout.width}px`
                ).toBeLessThanOrEqual(headlineLayout.width);
                expect(
                    headlineLayout.scrollHeight,
                    `${state}: grouped headline height ${headlineLayout.scrollHeight}px exceeds ${headlineLayout.height}px`
                ).toBeLessThanOrEqual(headlineLayout.height);
                expect(
                    boxesIntersect(geometry.toast, geometry.dialogue),
                    `${state}: toast ${JSON.stringify(geometry.toast)} overlaps passage ${JSON.stringify(geometry.dialogue)}`
                ).toBe(false);
                expect(
                    geometry.previousLine,
                    `${state}: back control missing`
                ).not.toBeNull();
                if (geometry.previousLine) {
                    expect(
                        boxesIntersect(geometry.toast, geometry.previousLine),
                        `${state}: toast ${JSON.stringify(geometry.toast)} overlaps back control ${JSON.stringify(geometry.previousLine)}`
                    ).toBe(false);
                }
                if (geometry.toolbar) {
                    expect(
                        geometry.controls.length,
                        `${state}: no toolbar controls measured`
                    ).toBeGreaterThan(0);
                    for (const control of geometry.controls) {
                        if (!control) continue;
                        expect(
                            boxesIntersect(geometry.toast, control),
                            `${state}: toast ${JSON.stringify(geometry.toast)} overlaps toolbar control ${JSON.stringify(control)}`
                        ).toBe(false);
                    }
                } else if (geometry.menu) {
                    expect(
                        boxesIntersect(geometry.toast, geometry.menu),
                        `${state}: toast ${JSON.stringify(geometry.toast)} overlaps menu ${JSON.stringify(geometry.menu)}`
                    ).toBe(false);
                }
                for (const name of [notesT.view, notesT.dismiss]) {
                    const box = (await toast
                        .getByRole('button', { name })
                        .boundingBox())!;
                    expect(box.width).toBeGreaterThanOrEqual(44);
                    expect(box.height).toBeGreaterThanOrEqual(44);
                }
                return geometry;
            };

            await assertClear('short-height collapsed');
            await page.locator('#mobile-reader-menu-trigger').tap();
            const toolbar = page.locator('#mobile-reader-toolbar');
            await expect(toolbar).toBeVisible();
            const expanded = await assertClear('short-height expanded');
            const previousBottom = expanded?.toolbar
                ? expanded.toolbar.y + expanded.toolbar.height
                : null;
            await page.setViewportSize({ width: 280, height: 490 });
            await expect
                .poll(async () => {
                    const geometry = await readerToastGeometry(page);
                    return geometry.toolbar
                        ? geometry.toolbar.y + geometry.toolbar.height
                        : null;
                })
                .not.toBe(previousBottom);
            await assertClear('short-height expanded after toolbar rewrap');

            await page.setViewportSize({ width: 390, height: 490 });
            await page.addStyleTag({
                content: 'html { font-size: 125% !important; }',
            });
            await assertClear('short-height expanded with enlarged text');

            await page.setViewportSize({ width: 844, height: 390 });
            await expect(toolbar).toBeVisible();
            await assertClear('landscape 844x390 with enlarged text');
        });
    });
});
