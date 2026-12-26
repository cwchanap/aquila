import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { getStoryContent } from '@aquila/stories';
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
    test('a story without wired notes offers no tablist and no Mysteries chip', async ({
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
const SYNTHETIC_CLUE = `SYNTHETIC_CLUE_${'c'.repeat(120)}`;
const SYNTHETIC_ANSWER = `SYNTHETIC_ANSWER_${'a'.repeat(120)}`;
const SYNTHETIC_MYSTERY_MODEL = {
    total: 2,
    mysteries: [
        {
            id: 'synthetic_solved',
            state: 'solved',
            title: 'Synthetic Solved Mystery',
            icon: 'hourglass',
            question: 'Why is this synthetic mystery solved?',
            clues: [{ id: 'long_clue', text: SYNTHETIC_CLUE, act: 'Act 2' }],
            clueCount: 2,
            answer: SYNTHETIC_ANSWER,
            answerAct: 'Act 3',
        },
        {
            id: 'synthetic_open',
            state: 'open',
            title: 'Synthetic Locked Mystery',
            icon: 'moon',
            question: 'What remains unknown?',
            clues: [],
            clueCount: 1,
        },
    ],
};
const E2E_FIXTURE_DIRECTORY = fileURLToPath(
    new URL('../../../.tmp/e2e-story-mysteries/', import.meta.url)
);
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
    mode?: 'visual' | 'text',
    typingSpeed: 'instant' | 'normal' | 'fast' = 'instant'
): Promise<void> {
    // Init scripts are serialized without their closure: the storage keys
    // must be literals inside the callback (the seedInstantTyping pattern
    // in character-notes.spec.ts). A module-scope const reference throws
    // ReferenceError inside the page and the prefs silently never apply.
    await page.addInitScript(
        ({ mode, typingSpeed }) => {
            localStorage.setItem('aquila:reader-typing-speed:v1', typingSpeed);
            if (mode) localStorage.setItem('aquila:reader-mode:v1', mode);
        },
        { mode: mode ?? null, typingSpeed }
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

async function advanceDesktop(page: Page, translations = t): Promise<void> {
    const reader = page.getByTestId('reader-ready');
    const continueButton = reader.getByRole('button', {
        name: translations.reader.continue,
    });
    if (await continueButton.count()) {
        await continueButton.click();
    } else {
        await reader
            .getByRole('button', { name: translations.reader.nextScene })
            .click();
    }
}

async function advancePhoneText(
    page: Page,
    locale: 'en' | 'zh' | 'ja' = 'en'
): Promise<void> {
    // At high zoom the scrollable passage can cover the advance layer; both
    // surfaces advance on the same tap, so hit-test strictness is not part of
    // this helper's contract.
    await page
        .getByRole('button', {
            name: getTranslations(locale).reader.tapToContinue,
        })
        .tap({ force: true });
}

async function openReader(page: Page, url: string): Promise<void> {
    await page.clock.install();
    await page.goto(url);
    await expect(page.getByTestId('reader-ready')).toBeVisible({
        timeout: ASYNC_LOAD_TIMEOUT,
    });
    await page.addStyleTag({
        content: 'astro-dev-toolbar { display: none !important; }',
    });
    // Keep real authentication degradation visible; E2E runs use their own DB.
    await expect(page.locator('#auth-degraded-banner')).toBeHidden();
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

/** Pin the reader element's audio identity attributes (the shell's audio
 *  lifecycle seam): View/Close must neither remount the reader nor rewrite
 *  its audio release identity. */
async function rememberAudioIdentity(page: Page): Promise<void> {
    await page.evaluate(() => {
        const reader = document.querySelector('[data-testid="reader-ready"]');
        const identity = (suffixes: string[]) =>
            reader
                ? suffixes
                      .map(suffix =>
                          reader.getAttribute(`data-audio-${suffix}`)
                      )
                      .join('|')
                : null;
        (
            window as unknown as { __audioIdentity?: string | null }
        ).__audioIdentity = identity([
            'environment',
            'preview-id',
            'release-id',
            'manifest-sha256',
        ]);
    });
}

async function expectSameAudioIdentity(page: Page): Promise<void> {
    const same = await page.evaluate(() => {
        const state = window as unknown as {
            __audioIdentity?: string | null;
        };
        const reader = document.querySelector('[data-testid="reader-ready"]');
        const current = reader
            ? ['environment', 'preview-id', 'release-id', 'manifest-sha256']
                  .map(suffix => reader.getAttribute(`data-audio-${suffix}`))
                  .join('|')
            : null;
        return state.__audioIdentity === current;
    });
    // Seam, not sound: in this resolver-less environment the audio identity
    // attributes can all be legitimately absent (no audible playback exists
    // to test), so a passing comparison pins the shell's attribute contract
    // rather than audible continuity. expectAudioIdentityDetectsMetadataChange
    // proves the comparison is not vacuous.
    expect(same, 'audio identity must survive View/Close unchanged').toBe(true);
}

/** Negative control for the audio identity seam: rewrite the release id and
 *  prove the captured comparison detects that metadata change. This does not
 *  prove same-release player lifecycle continuity; that lifecycle is pinned
 *  by the instrumented ReaderShell unit test. The simulation restores the
 *  original attribute and must leave the reader node and saved progress
 *  untouched. */
async function expectAudioIdentityDetectsMetadataChange(
    page: Page
): Promise<void> {
    const result = await page.evaluate(() => {
        const state = window as unknown as {
            __audioIdentity?: string | null;
        };
        const reader = document.querySelector('[data-testid="reader-ready"]');
        if (!reader)
            return {
                readerMissing: true,
                detected: false,
                restored: false,
                before: null,
                after: null,
            };
        const identityOf = (element: Element) =>
            ['environment', 'preview-id', 'release-id', 'manifest-sha256']
                .map(suffix => element.getAttribute(`data-audio-${suffix}`))
                .join('|');
        const before = identityOf(reader);
        const releaseId = reader.getAttribute('data-audio-release-id');
        reader.setAttribute(
            'data-audio-release-id',
            'simulated-release-change'
        );
        const after = identityOf(reader);
        if (releaseId === null) reader.removeAttribute('data-audio-release-id');
        else reader.setAttribute('data-audio-release-id', releaseId);
        return {
            readerMissing: false,
            detected: state.__audioIdentity !== after,
            restored: identityOf(reader) === before,
            before,
            after,
        };
    });
    expect(
        result.readerMissing,
        'reader element missing for the audio metadata simulation'
    ).toBe(false);
    expect(
        result.detected,
        `the audio identity seam must detect a simulated release-metadata change (captured ${result.before} → simulated ${result.after})`
    ).toBe(true);
    expect(
        result.restored,
        'the metadata simulation must restore the original audio identity'
    ).toBe(true);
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

type MeasuredTarget = {
    x: number;
    y: number;
    width: number;
    height: number;
    visible: { x: number; y: number; width: number; height: number };
    reachable: boolean;
    edgeHits: boolean[];
    label: string;
};

function expectFullyReachableTarget(
    target: MeasuredTarget | null,
    label: string
): void {
    expect(target, `${label}: target missing`).not.toBeNull();
    if (!target) return;
    expect(target.reachable, `${label}: center click is intercepted`).toBe(
        true
    );
    expect(
        target.edgeHits.every(Boolean),
        `${label}: edge hit test was intercepted: ${JSON.stringify(target.edgeHits)}`
    ).toBe(true);
    expect(
        target.visible.width,
        `${label}: clipped visible width`
    ).toBeGreaterThanOrEqual(44);
    expect(
        target.visible.height,
        `${label}: clipped visible height`
    ).toBeGreaterThanOrEqual(44);
    expect(
        Math.abs(target.width - target.visible.width),
        `${label}: clipped horizontally`
    ).toBeLessThanOrEqual(1);
    expect(
        Math.abs(target.height - target.visible.height),
        `${label}: clipped vertically`
    ).toBeLessThanOrEqual(1);
}

/** Keyboard reachability proof for the expanded toolbar: focusing EVERY
 *  rendered control must move document.activeElement to it (focus
 *  identity — a control refusing focus would otherwise pass if already
 *  exposed) and scroll it fully into the toolbar window. A control
 *  taller than the window can never pass — the browser cannot expose
 *  more than clientHeight — which is exactly the failure mode the
 *  window sizing must be measured against. Uses the same visible-button
 *  filter and order as readerToastGeometry so index-based focusing
 *  matches the measured control list. */
async function expectEveryControlFullyReachableByFocus(
    page: Page,
    state: string
): Promise<void> {
    const geometry = await readerToastGeometry(page);
    expect(
        geometry.controls.length,
        `${state}: no toolbar controls measured`
    ).toBeGreaterThan(0);
    for (let index = 0; index < geometry.controls.length; index++) {
        const focusMoved = await page.evaluate(focusIndex => {
            const toolbar = document.getElementById('mobile-reader-toolbar');
            const controls = [
                ...(toolbar?.querySelectorAll('button, a') ?? []),
            ].filter(element => {
                const style = getComputedStyle(element);
                return (
                    style.display !== 'none' && style.visibility !== 'hidden'
                );
            });
            const target = controls[focusIndex] as HTMLElement | undefined;
            target?.focus();
            return document.activeElement === target;
        }, index);
        const label = geometry.controls[index]?.label ?? `control ${index}`;
        expect(
            focusMoved,
            `${state}: .focus() did not move document.activeElement to "${label}"`
        ).toBe(true);
        await expect
            .poll(async () => {
                const focused = await readerToastGeometry(page);
                const target = focused.controls[index] ?? null;
                return target
                    ? Math.abs(target.height - target.visible.height) <= 1 &&
                          Math.abs(target.width - target.visible.width) <= 1
                    : false;
            }, `${state}: focusing "${label}" never fully exposed it in the toolbar window`)
            .toBe(true);
        const focused = await readerToastGeometry(page);
        expectFullyReachableTarget(
            focused.controls[index] ?? null,
            `${state}: focused ${label}`
        );
    }
}

/** Tab-order proof: starting from the PERSISTENT menu trigger — the
 *  tabbable element directly preceding the toolbar — a trusted Tab press
 *  must land INTO the first rendered control and further Tabs visit every
 *  rendered control in DOM order. Starting from the first control itself
 *  would silently pass with a tabindex="-1" on it; this entry Tab is the
 *  actual proof — and each visited control must be fully exposed after
 *  the native focus scroll. The trusted press also fails loudly if any
 *  other focusable stops between the listed controls (the index sequence
 *  would break). */
async function expectTabOrderVisitsEveryControl(
    page: Page,
    state: string
): Promise<void> {
    const geometry = await readerToastGeometry(page);
    expect(
        geometry.controls.length,
        `${state}: no toolbar controls measured`
    ).toBeGreaterThan(0);
    await page.evaluate(() => {
        (
            document.getElementById(
                'mobile-reader-menu-trigger'
            ) as HTMLElement | null
        )?.focus();
    });
    const focusedIndex = () =>
        page.evaluate(() => {
            const toolbar = document.getElementById('mobile-reader-toolbar');
            const controls = [
                ...(toolbar?.querySelectorAll('button, a') ?? []),
            ].filter(element => {
                const style = getComputedStyle(element);
                return (
                    style.display !== 'none' && style.visibility !== 'hidden'
                );
            });
            return controls.indexOf(document.activeElement);
        });
    for (let index = 0; index < geometry.controls.length; index++) {
        await page.keyboard.press('Tab');
        const label = geometry.controls[index]?.label ?? `control ${index}`;
        expect(
            await focusedIndex(),
            `${state}: Tab order broke at control ${index} ("${label}") — a skipped/extra stop means the toolbar is not Tab-provable in DOM order`
        ).toBe(index);
        await expect
            .poll(async () => {
                const focused = await readerToastGeometry(page);
                const target = focused.controls[index] ?? null;
                return target
                    ? Math.abs(target.height - target.visible.height) <= 1 &&
                          Math.abs(target.width - target.visible.width) <= 1
                    : false;
            }, `${state}: Tab-focusing "${label}" never fully exposed it in the toolbar window`)
            .toBe(true);
        const focused = await readerToastGeometry(page);
        expectFullyReachableTarget(
            focused.controls[index] ?? null,
            `${state}: Tab-focused ${label}`
        );
    }
    // One more Tab must leave the rendered controls: the walk covered
    // every one of them, none hidden behind the last stop.
    await page.keyboard.press('Tab');
    expect(
        await focusedIndex(),
        `${state}: a Tab stop remains inside the rendered controls after the last one — the walk did not cover them all`
    ).toBe(-1);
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

/** Real-browser VN readability: at least one ENTIRE rendered passage line
 *  must sit inside the dialogue body's visible scrollport (the same-line
 *  auto-reveal keeps the current line there even on cramped scrollports),
 *  with ≥44px Continue/History controls hittable and the toast/status stack
 *  clear of the dialogue box. Uses actual text, rendered line boxes and hit
 *  probes — not static CSS arithmetic. */
async function assertWholeVnLineReadable(
    page: Page,
    label: string,
    options: { expectToast?: boolean } = {}
): Promise<void> {
    const geometry = await page.evaluate(() => {
        const box = document.querySelector(
            '[data-testid="visual-dialogue-box"]'
        );
        const body = document.querySelector<HTMLElement>(
            '[data-testid="visual-dialogue-body"]'
        );
        const line = document.querySelector('.passage-visible .dialogue-text');
        const continueButton = [
            ...document.querySelectorAll<HTMLButtonElement>('button'),
        ].find(button => button.classList.contains('next-control'));
        const historyButton = document.querySelector<HTMLButtonElement>(
            'button[aria-label="Open history"]'
        );
        if (!box || !body || !line || !continueButton || !historyButton)
            return null;
        const rectOf = (element: Element | null) => {
            if (!element) return null;
            const { x, y, width, height } = element.getBoundingClientRect();
            return { x, y, width, height };
        };
        const intersects = (
            a: { x: number; y: number; width: number; height: number } | null,
            b: { x: number; y: number; width: number; height: number }
        ) =>
            Boolean(a) &&
            a!.x < b.x + b.width &&
            a!.x + a!.width > b.x &&
            a!.y < b.y + b.height &&
            a!.y + a!.height > b.y;
        const bodyRect = body.getBoundingClientRect();
        const boxRect = box.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(line);
        const lineRects = [...range.getClientRects()].filter(
            rect => rect.width > 1 && rect.height > 1
        );
        const whole = lineRects.find(
            rect =>
                rect.top >= bodyRect.top - 0.5 &&
                rect.bottom <= bodyRect.bottom + 0.5
        );
        const toast = document.querySelector('[data-testid="note-toast"]');
        const pill = document.querySelector('[data-testid="visual-status"]');
        const hitTest = (element: Element) => {
            const rect = element.getBoundingClientRect();
            const hit = document.elementFromPoint(
                rect.x + rect.width / 2,
                rect.y + rect.height / 2
            );
            return Boolean(hit && element.contains(hit));
        };
        return {
            bodyClientHeight: body.clientHeight,
            bodyScrollHeight: body.scrollHeight,
            scrollTop: body.scrollTop,
            lineCount: lineRects.length,
            wholeLineHeight: whole ? whole.height : null,
            boxRect: rectOf(box),
            toastRect: rectOf(toast),
            pillRect: rectOf(pill),
            toastClearsBox: !intersects(rectOf(toast), boxRect),
            pillClearsBox: !intersects(rectOf(pill), boxRect),
            continueSize: rectOf(continueButton),
            continueHittable: hitTest(continueButton),
            historySize: rectOf(historyButton),
            historyHittable: hitTest(historyButton),
        };
    });
    expect(geometry, `${label}: VN dialogue geometry missing`).not.toBeNull();
    if (!geometry) return;
    expect(
        geometry.wholeLineHeight,
        `${label}: no whole passage line inside the scrollport (body ${geometry.bodyClientHeight}px client / ${geometry.bodyScrollHeight}px scroll, ${geometry.lineCount} lines, scrollTop ${geometry.scrollTop})`
    ).not.toBeNull();
    expect(
        geometry.wholeLineHeight!,
        `${label}: visible line is not a rendered text line`
    ).toBeGreaterThanOrEqual(10);
    expect(
        geometry.toastClearsBox,
        `${label}: toast intersects the dialogue box`
    ).toBe(true);
    expect(
        geometry.pillClearsBox,
        `${label}: status pill intersects the dialogue box`
    ).toBe(true);
    expect(
        geometry.continueSize!.height,
        `${label}: Continue control below 44px`
    ).toBeGreaterThanOrEqual(44);
    expect(
        geometry.historySize!.height,
        `${label}: History control below 44px`
    ).toBeGreaterThanOrEqual(44);
    expect(
        geometry.continueHittable,
        `${label}: Continue control center is intercepted`
    ).toBe(true);
    expect(
        geometry.historyHittable,
        `${label}: History control center is intercepted`
    ).toBe(true);
    if (options.expectToast ?? true) {
        expect(geometry.toastRect, `${label}: toast missing`).not.toBeNull();
    }
}

/** Text-node visibility evidence for the VN dialogue body: the FIRST text
 *  node of the visible primary passage (never the cursor span) must render
 *  at least one whole line inside the body's scrollport. Returns the check
 *  result for assertion messages. */
async function firstPrimaryLineInViewport(page: Page) {
    return page.evaluate(() => {
        const body = document.querySelector<HTMLElement>(
            '[data-testid="visual-dialogue-body"]'
        );
        const passage = document.querySelector<HTMLElement>(
            '.passage-visible .dialogue-text'
        );
        if (!body || !passage) return null;
        const bodyRect = body.getBoundingClientRect();
        const walker = document.createTreeWalker(passage, NodeFilter.SHOW_TEXT);
        const firstText = walker.nextNode();
        if (!firstText) return null;
        const text = firstText.textContent ?? '';
        const range = document.createRange();
        range.selectNodeContents(firstText);
        const rects = [...range.getClientRects()].filter(
            rect => rect.width > 1 && rect.height > 1
        );
        const first = rects[0] ?? null;
        const visible =
            first &&
            first.top >= bodyRect.top - 1 &&
            first.bottom <= bodyRect.bottom + 1;
        return {
            text: text.slice(0, 60),
            lineCount: rects.length,
            firstTop: first ? first.top : null,
            firstBottom: first ? first.bottom : null,
            bodyTop: bodyRect.top,
            bodyBottom: bodyRect.bottom,
            scrollTop: body.scrollTop,
            visible: Boolean(visible),
        };
    });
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
        const inspectTarget = (element: Element | null) => {
            const box = rect(element);
            if (!element || !box) return null;
            let left = Math.max(0, box.x);
            let top = Math.max(0, box.y);
            let right = Math.min(window.innerWidth, box.x + box.width);
            let bottom = Math.min(window.innerHeight, box.y + box.height);
            for (
                let ancestor = element.parentElement;
                ancestor;
                ancestor = ancestor.parentElement
            ) {
                const style = getComputedStyle(ancestor);
                const bounds = ancestor.getBoundingClientRect();
                if (style.overflowX !== 'visible') {
                    left = Math.max(left, bounds.left + ancestor.clientLeft);
                    right = Math.min(
                        right,
                        bounds.left + ancestor.clientLeft + ancestor.clientWidth
                    );
                }
                if (style.overflowY !== 'visible') {
                    top = Math.max(top, bounds.top + ancestor.clientTop);
                    bottom = Math.min(
                        bottom,
                        bounds.top + ancestor.clientTop + ancestor.clientHeight
                    );
                }
            }
            const visible = {
                x: left,
                y: top,
                width: Math.max(0, right - left),
                height: Math.max(0, bottom - top),
            };
            const hit = document.elementFromPoint(
                box.x + box.width / 2,
                box.y + box.height / 2
            );
            const xInset = Math.min(2, visible.width / 2);
            const yInset = Math.min(2, visible.height / 2);
            const edgeHits = [
                [left + xInset, top + visible.height / 2],
                [right - xInset, top + visible.height / 2],
                [left + visible.width / 2, top + yInset],
                [left + visible.width / 2, bottom - yInset],
            ].map(([x, y]) => {
                const edgeHit = document.elementFromPoint(x, y);
                return Boolean(edgeHit && element.contains(edgeHit));
            });
            return {
                ...box,
                visible,
                reachable: Boolean(hit && element.contains(hit)),
                edgeHits,
                label:
                    element.textContent?.trim() ||
                    element.getAttribute('aria-label') ||
                    '',
            };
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
                  .map(inspectTarget)
            : [];
        const previousButton =
            [...document.querySelectorAll('button[aria-label]')].find(
                element =>
                    element.getAttribute('aria-label') === previousLineLabel
            ) ?? null;
        const dialogue = document.querySelector('.mobile-dialogue-box');
        const passage = document.querySelector<HTMLElement>('.reader-scroll');
        const footer = document.querySelector<HTMLElement>('.dialogue-footer');
        const toast = document.querySelector('[data-testid="note-toast"]');
        return {
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
            toast: rect(toast),
            dialogue: rect(dialogue),
            readerScroll: passage
                ? {
                      ...rect(passage)!,
                      clientHeight: passage.clientHeight,
                      scrollHeight: passage.scrollHeight,
                      overflowY: getComputedStyle(passage).overflowY,
                      scrollTop: passage.scrollTop,
                  }
                : null,
            footer: rect(footer),
            footerClientHeight: footer?.clientHeight ?? 0,
            footerAction: inspectTarget(
                footer?.querySelector('button') ?? null
            ),
            menu: rect(document.querySelector('#mobile-reader-menu-trigger')),
            menuTarget: inspectTarget(
                document.querySelector('#mobile-reader-menu-trigger')
            ),
            previousLine: rect(previousButton),
            previousLineTarget: inspectTarget(previousButton),
            toolbar: rect(toolbar),
            controls,
            toastActions: toast
                ? [...toast.querySelectorAll('button')].map(inspectTarget)
                : [],
        };
    }, t.reader.previousLine);
}

async function toastTextGeometry(headline: Locator) {
    return headline.evaluate(element => {
        const style = getComputedStyle(element);
        const range = document.createRange();
        range.selectNodeContents(element);
        const fragments = [...range.getClientRects()].map(
            ({ left, top, right, bottom }) => ({
                left,
                top,
                right,
                bottom,
                width: right - left,
                height: bottom - top,
            })
        );
        const clips = fragments.map(fragment => {
            let left = Math.max(0, fragment.left);
            let top = Math.max(0, fragment.top);
            let right = Math.min(window.innerWidth, fragment.right);
            let bottom = Math.min(window.innerHeight, fragment.bottom);
            for (
                let ancestor: Element | null = element;
                ancestor;
                ancestor = ancestor.parentElement
            ) {
                const ancestorStyle = getComputedStyle(ancestor);
                const bounds = ancestor.getBoundingClientRect();
                if (ancestorStyle.overflowX !== 'visible') {
                    left = Math.max(left, bounds.left + ancestor.clientLeft);
                    right = Math.min(
                        right,
                        bounds.left + ancestor.clientLeft + ancestor.clientWidth
                    );
                }
                if (ancestorStyle.overflowY !== 'visible') {
                    top = Math.max(top, bounds.top + ancestor.clientTop);
                    bottom = Math.min(
                        bottom,
                        bounds.top + ancestor.clientTop + ancestor.clientHeight
                    );
                }
            }
            return {
                width: Math.max(0, right - left),
                height: Math.max(0, bottom - top),
            };
        });
        return {
            width: element.clientWidth,
            height: element.clientHeight,
            scrollWidth: element.scrollWidth,
            scrollHeight: element.scrollHeight,
            textOverflow: style.textOverflow,
            whiteSpace: style.whiteSpace,
            fragments,
            clips,
        };
    });
}

/** Shared layout contract for toast-active states: the toast and every
 *  visibly-rendered control stay clear of the dialogue/passage, the passage
 *  keeps at least 44px, and toast actions plus (unless the toolbar is in a
 *  deliberately scrolled/capped state where clipped controls are expected)
 *  toolbar controls are fully visible and hit-testable. */
async function assertToastReadable(
    page: Page,
    state: string,
    settingsScrollable = false,
    checkHeadline = true
): Promise<void> {
    await settleReactiveLayout(page);
    const geometry = await readerToastGeometry(page);
    expect(geometry.toast, `${state}: toast missing`).not.toBeNull();
    expect(geometry.dialogue, `${state}: dialogue missing`).not.toBeNull();
    expect(geometry.readerScroll, `${state}: passage missing`).not.toBeNull();
    if (!geometry.toast || !geometry.dialogue || !geometry.readerScroll) return;
    expect(geometry.toast.x).toBeGreaterThanOrEqual(0);
    expect(geometry.toast.x + geometry.toast.width).toBeLessThanOrEqual(
        geometry.viewportWidth
    );
    expect(
        boxesIntersect(geometry.toast, geometry.dialogue),
        `${state}: toast overlaps dialogue ${JSON.stringify(geometry)}`
    ).toBe(false);
    expect(
        boxesIntersect(geometry.toast, geometry.readerScroll),
        `${state}: toast overlaps passage ${JSON.stringify(geometry)}`
    ).toBe(false);
    expect(
        geometry.readerScroll.clientHeight,
        `${state}: reader-scroll ${JSON.stringify(geometry.readerScroll)}`
    ).toBeGreaterThanOrEqual(44);
    expect(geometry.readerScroll.scrollHeight).toBeGreaterThan(
        geometry.readerScroll.clientHeight
    );
    if (checkHeadline) {
        const headline = await toastTextGeometry(
            page.getByTestId('note-toast').locator('.toast-headline')
        );
        expect(headline.scrollWidth).toBeLessThanOrEqual(headline.width);
        expect(headline.scrollHeight).toBeLessThanOrEqual(headline.height);
        expect(headline.fragments.length).toBeGreaterThan(0);
        headline.fragments.forEach((fragment, index) => {
            expect(headline.clips[index]?.width).toBeGreaterThanOrEqual(
                fragment.width - 1
            );
            expect(headline.clips[index]?.height).toBeGreaterThanOrEqual(
                fragment.height - 1
            );
        });
    }
    expectFullyReachableTarget(
        geometry.previousLineTarget,
        `${state}: previous-line control`
    );
    expect(geometry.readerScroll.overflowY).toBe('auto');
    for (const action of geometry.toastActions)
        expectFullyReachableTarget(action, `${state}: toast action`);
    for (const control of geometry.controls) {
        if (
            !control ||
            control.visible.width === 0 ||
            control.visible.height === 0
        )
            continue;
        const visibleControl = control.visible;
        expect(
            boxesIntersect(geometry.toast, visibleControl),
            `${state}: toast overlaps visible toolbar control ${JSON.stringify(control)}`
        ).toBe(false);
        expect(
            boxesIntersect(geometry.dialogue, visibleControl),
            `${state}: dialogue overlaps visible toolbar control ${JSON.stringify(control)}`
        ).toBe(false);
        if (
            !settingsScrollable ||
            (Math.abs(control.width - control.visible.width) <= 1 &&
                Math.abs(control.height - control.visible.height) <= 1)
        ) {
            expectFullyReachableTarget(control, `${state}: toolbar control`);
        }
    }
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

            // The same scene stays put when the notification expires.
            const layer = page.locator('[data-bg-layer="active"]');
            const beforeExpiry = await layer.boundingBox();
            expect(beforeExpiry).not.toBeNull();
            // Visible just under the timeout, gone right after it.
            await page.clock.runFor(3999);
            await expect(toast).toHaveCount(1);
            await page.clock.runFor(1);
            await expect(toast).toHaveCount(0);
            await expect.poll(() => layer.boundingBox()).toEqual(beforeExpiry);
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

        test('desktop VN: toast and status pill stay clear of the dialogue at 568x320/125%', async ({
            page,
        }) => {
            // Physical zoom envelope: the compact toast and the status pill
            // must both stay above the VN dialogue box without covering it.
            await page.setViewportSize({ width: 568, height: 320 });
            await seedReaderPrefs(page, 'visual');
            await seedProgress(page, { [STORY_ID]: NOTE_BOUNDARY });
            await openReader(page, readerUrl(5));
            await page.addStyleTag({
                content: 'html { font-size: 125% !important; }',
            });
            // Resolver-less visual runtime: the pilot's missing release is
            // reported as unavailable, so the status pill is a real state.
            const pill = page.getByTestId('visual-status');
            await expect(pill).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            await advanceDesktop(page);
            const toast = page.getByTestId('note-toast');
            await expect(toast).toHaveCount(1);

            const toastBox = (await toast.boundingBox())!;
            const pillBox = (await pill.boundingBox())!;
            const artwork = page.locator('[data-bg-layer="active"]');
            const frame = (await artwork.boundingBox())!;
            expect(frame.height).toBeGreaterThan(0);
            expect(frame.x + frame.width).toBeLessThanOrEqual(toastBox.x);
            const dialogueBox = (await page
                .locator('.dialogue-box')
                .boundingBox())!;
            expect(
                boxesIntersect(toastBox, dialogueBox),
                `toast ${JSON.stringify(toastBox)} must not intersect the VN dialogue box ${JSON.stringify(dialogueBox)}`
            ).toBe(false);
            expect(
                boxesIntersect(pillBox, dialogueBox),
                `status pill ${JSON.stringify(pillBox)} must not intersect the VN dialogue box ${JSON.stringify(dialogueBox)}`
            ).toBe(false);
            expect(frame.y + frame.height).toBeLessThanOrEqual(dialogueBox.y);

            // The overflowing dialogue can grow when the toast expires, but
            // the same illustration must stay fixed above it.
            await page.clock.runFor(4000);
            await expect(toast).toHaveCount(0);
            await expect(async () => {
                const panel = (await page
                    .locator('.dialogue-box')
                    .boundingBox())!;
                expect(panel.height).toBeGreaterThan(dialogueBox.height);
                expect(await artwork.boundingBox()).toEqual(frame);
                expect(frame.y + frame.height).toBeLessThanOrEqual(panel.y);
            }).toPass({ timeout: 5000 });
        });

        test('desktop VN: a whole passage line stays readable under toast and status at 568x320/125%', async ({
            page,
        }) => {
            // The load-bearing readability check (final visual review R4):
            // clearing the toast/status RECTANGLES is not enough — at this
            // supported zoom envelope the dialogue body once collapsed to a
            // 23px scrollport against 24px lines, i.e. zero readable lines.
            // Assert REAL rendered line boxes with actual passage text.
            await page.setViewportSize({ width: 568, height: 320 });
            await seedReaderPrefs(page, 'visual');
            await seedProgress(page, { [STORY_ID]: NOTE_BOUNDARY });
            await openReader(page, readerUrl(5));
            await page.addStyleTag({
                content: 'html { font-size: 125% !important; }',
            });
            const pill = page.getByTestId('visual-status');
            await expect(pill).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            await advanceDesktop(page);
            const toast = page.getByTestId('note-toast');
            await expect(toast).toHaveCount(1);

            await assertWholeVnLineReadable(
                page,
                '568x320/125% under toast+status'
            );

            // Expiry clears the toast; the passage stays readable and the
            // controls stay reachable for non-blocking reading.
            await page.clock.runFor(4000);
            await expect(toast).toHaveCount(0);
            await assertWholeVnLineReadable(page, '568x320/125% after expiry', {
                expectToast: false,
            });
        });

        test('desktop VN: Hide cannot intercept taps meant for Continue under toast and status at 568x320/125%', async ({
            page,
        }) => {
            // Post-rebase finding: the compact toast + status pill cap the
            // dialogue box at ~123px here, and the top-right Hide row (out of
            // flow, z-index 1) reached ~19px into Continue's rect, stealing
            // taps aimed at Continue's upper-right. Center-only probes pass
            // through that overlap, so assert the whole hit regions: zero
            // rect intersection, every interior probe point resolving to its
            // own control, and a real tap on the previously stolen corner
            // advancing instead of hiding the dialogue.
            await page.setViewportSize({ width: 568, height: 320 });
            await seedReaderPrefs(page, 'visual');
            await seedProgress(page, { [STORY_ID]: NOTE_BOUNDARY });
            await openReader(page, readerUrl(5));
            await page.addStyleTag({
                content: 'html { font-size: 125% !important; }',
            });
            const pill = page.getByTestId('visual-status');
            await expect(pill).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            await advanceDesktop(page);
            const toast = page.getByTestId('note-toast');
            await expect(toast).toHaveCount(1);

            // The short-screen rule now provides compact controls even
            // when the notification leaves enough room above the footer.
            await expect(
                page.getByRole('button', { name: 'Hide dialogue box' })
            ).toHaveCSS('height', '44px');

            const probe = await page.evaluate(() => {
                const rectOf = (element: Element) => {
                    const { x, y, width, height } =
                        element.getBoundingClientRect();
                    return { x, y, width, height };
                };
                const hide = document.querySelector<HTMLButtonElement>(
                    'button[aria-label="Hide dialogue box"]'
                );
                const history = document.querySelector<HTMLButtonElement>(
                    'button[aria-label="Open history"]'
                );
                const continueButton = [
                    ...document.querySelectorAll<HTMLButtonElement>('button'),
                ].find(button => button.classList.contains('next-control'));
                if (!hide || !history || !continueButton) return null;
                const interiorMisses = (element: HTMLElement) => {
                    const rect = rectOf(element);
                    const misses: string[] = [];
                    for (const fx of [0.2, 0.5, 0.8]) {
                        for (const fy of [0.2, 0.5, 0.8]) {
                            const x = rect.x + rect.width * fx;
                            const y = rect.y + rect.height * fy;
                            const hit = document.elementFromPoint(x, y);
                            if (!hit || !element.contains(hit))
                                misses.push(
                                    `${x.toFixed(0)},${y.toFixed(0)}->${
                                        hit
                                            ? `${hit.tagName}${hit.getAttribute('aria-label') ? `[${hit.getAttribute('aria-label')}]` : ''}`
                                            : 'null'
                                    }`
                                );
                        }
                    }
                    return misses;
                };
                return {
                    hide: rectOf(hide),
                    history: rectOf(history),
                    continueRect: rectOf(continueButton),
                    hideInteriorMisses: interiorMisses(hide),
                    historyInteriorMisses: interiorMisses(history),
                    continueInteriorMisses: interiorMisses(continueButton),
                    rowHeights: [rectOf(hide).height, rectOf(history).height],
                };
            });
            expect(
                probe,
                '568x320/125% VN dialogue controls missing'
            ).not.toBeNull();
            if (!probe) return;
            expect(
                boxesIntersect(probe.hide, probe.continueRect),
                `Hide ${JSON.stringify(probe.hide)} must not intersect Continue ${JSON.stringify(probe.continueRect)} under toast+status`
            ).toBe(false);
            expect(
                boxesIntersect(probe.history, probe.continueRect),
                `History ${JSON.stringify(probe.history)} must not intersect Continue ${JSON.stringify(probe.continueRect)} under toast+status`
            ).toBe(false);
            expect(
                probe.continueInteriorMisses,
                `Continue's hit region is intercepted: ${probe.continueInteriorMisses.join('; ')}`
            ).toEqual([]);
            expect(
                probe.hideInteriorMisses,
                `Hide's hit region is intercepted: ${probe.hideInteriorMisses.join('; ')}`
            ).toEqual([]);
            expect(
                probe.historyInteriorMisses,
                `History's hit region is intercepted: ${probe.historyInteriorMisses.join('; ')}`
            ).toEqual([]);
            for (const height of probe.rowHeights) {
                expect(
                    height,
                    'row control below the 44px hit floor'
                ).toBeGreaterThanOrEqual(44);
            }

            // A real tap on the corner Continue shared with Hide in the
            // broken layout must advance the line, not hide the dialogue.
            const lineBefore = await currentLine(page);
            await page.mouse.click(
                probe.continueRect.x + probe.continueRect.width * 0.85,
                probe.continueRect.y + probe.continueRect.height * 0.15
            );
            await expect(page.locator('.dialogue-box')).toBeVisible();
            expect(
                await currentLine(page),
                'the tap on the shared corner must advance, not hide'
            ).not.toBe(lineBefore);
        });

        test('desktop VN: typed text stays readable while typing at 568x320/125% with toast and status', async ({
            page,
        }) => {
            // The bottom-scroll engages whenever speaker+one line cannot fit
            // (this zoom envelope with the toast+status stack). During normal
            // typing the hidden full-passage reserve fixes the scrollHeight
            // while the visible text grows from the top, so a bottom scroll
            // would push the growing primary passage and its cursor out of
            // the short scrollport. The typed line must stay readable while
            // typing (through reserve changes and toast expiry), user
            // scrolling must not be fought, and completion must still end
            // readable. Bilingual mode stacks a second line in the reserve.
            await page.setViewportSize({ width: 568, height: 320 });
            await seedReaderPrefs(page, 'visual', 'normal');
            // Normal typing (30ms/char) — the whole-line acceptance uses
            // instant text, so only this test exercises the typing overlay.
            await page.addInitScript(() => {
                localStorage.setItem('aquila:reader-second-language:v1', 'zh');
            });
            await seedProgress(page, { [STORY_ID]: NOTE_BOUNDARY });
            await openReader(page, readerUrl(5));
            await page.addStyleTag({
                content: 'html { font-size: 125% !important; }',
            });
            const pill = page.getByTestId('visual-status');
            await expect(pill).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });
            await advanceDesktop(page);
            const toast = page.getByTestId('note-toast');
            await expect(toast).toHaveCount(1);

            // Typing starts for the long age-reveal line. Sample the real
            // rendered geometry mid-typing several times (the toast expires
            // partway through, so later samples cover the reserve release).
            const cursor = page.getByTestId('visual-typewriter-cursor').first();
            await expect(cursor).toBeAttached();
            const sample = () =>
                page.evaluate(() => {
                    const body = document.querySelector<HTMLElement>(
                        '[data-testid="visual-dialogue-body"]'
                    );
                    const cursor = document.querySelector<HTMLElement>(
                        '[data-testid="visual-typewriter-cursor"]'
                    );
                    const speaker =
                        document.querySelector<HTMLElement>('.speaker');
                    const typed = document.querySelector<HTMLElement>(
                        '.passage-visible .dialogue-text'
                    );
                    const continueButton = [
                        ...document.querySelectorAll<HTMLButtonElement>(
                            'button'
                        ),
                    ].find(button => button.classList.contains('next-control'));
                    if (!body) return null;
                    const bodyRect = body.getBoundingClientRect();
                    const rectOf = (element: Element | null) => {
                        if (!element) return null;
                        const { x, y, width, height } =
                            element.getBoundingClientRect();
                        return { x, y, width, height };
                    };
                    const within = (
                        inner: ReturnType<typeof rectOf>,
                        tolerance = 2
                    ) =>
                        Boolean(
                            inner &&
                            inner.y >= bodyRect.top - tolerance &&
                            inner.y + inner.height <=
                                bodyRect.bottom + tolerance
                        );
                    // Rendered glyph rects of the typed TEXT inside the
                    // scrollport (a whole 24px+ line must be in view). The
                    // range targets the text node only: the typing cursor
                    // span shares this element and its rect must never
                    // satisfy the visible-glyph assertion.
                    let visibleTypedLine = 0;
                    if (typed?.firstChild) {
                        const range = document.createRange();
                        range.selectNodeContents(typed.firstChild);
                        for (const rect of [...range.getClientRects()].filter(
                            rect => rect.width > 1 && rect.height > 1
                        )) {
                            if (
                                rect.top >= bodyRect.top - 2 &&
                                rect.bottom <= bodyRect.bottom + 2 &&
                                rect.height > visibleTypedLine
                            )
                                visibleTypedLine = rect.height;
                        }
                    }
                    const hitTest = (element: Element | null) => {
                        if (!element) return false;
                        const rect = element.getBoundingClientRect();
                        const hit = document.elementFromPoint(
                            rect.x + rect.width / 2,
                            rect.y + rect.height / 2
                        );
                        return Boolean(hit && element.contains(hit));
                    };
                    return {
                        isTyping: Boolean(cursor),
                        scrollTop: body.scrollTop,
                        scrollHeight: body.scrollHeight,
                        clientHeight: body.clientHeight,
                        cursorInViewport: within(rectOf(cursor)),
                        visibleTypedLine,
                        speakerInViewport: within(rectOf(speaker)),
                        continueHittable: hitTest(continueButton),
                    };
                });
            for (let index = 0; index < 4; index += 1) {
                const geometry = await sample();
                expect(
                    geometry,
                    `mid-typing sample ${index}: dialogue body missing`
                ).not.toBeNull();
                if (!geometry) continue;
                if (index === 0) {
                    expect(
                        geometry.isTyping,
                        'sampling began after typing already completed — the normal-typing envelope was not exercised'
                    ).toBe(true);
                } else if (!geometry.isTyping) {
                    break; // short remainder finished early
                }
                expect(
                    geometry.cursorInViewport,
                    `mid-typing sample ${index}: the typing cursor is outside the scrollport (scrollTop ${geometry.scrollTop} / scroll ${geometry.scrollHeight} / client ${geometry.clientHeight}) — the growing passage is not readable while typing`
                ).toBe(true);
                expect(
                    geometry.visibleTypedLine,
                    `mid-typing sample ${index}: no typed glyph line inside the scrollport`
                ).toBeGreaterThanOrEqual(10);
                expect(
                    geometry.continueHittable,
                    `mid-typing sample ${index}: Reveal control is intercepted`
                ).toBe(true);
                await page.waitForTimeout(400);
            }

            // User scrolling must not be fought: wheel to the speaker and
            // the position must hold while typing continues.
            const cursorDuringUserScroll = page
                .getByTestId('visual-typewriter-cursor')
                .first();
            const stillTyping = await cursorDuringUserScroll
                .isVisible()
                .catch(() => false);
            // Never skip this phase: if the cursor is gone the test failed to
            // establish the mid-typing state it claims to exercise.
            expect(
                stillTyping,
                'manual-scroll phase started after typing already completed'
            ).toBe(true);
            await page.mouse.move(284, 220);
            await page.mouse.wheel(0, -600);
            // The compositor applies the wheel asynchronously — poll
            // until the manual scroll has landed at the speaker.
            await expect
                .poll(() =>
                    sample().then(geometry => geometry?.scrollTop ?? -1)
                )
                .toBe(0);
            await page.waitForTimeout(400);
            const afterDelay = await sample();
            expect(
                afterDelay?.scrollTop,
                'manual scroll during typing was reset by the reader'
            ).toBe(0);
            expect(
                afterDelay?.speakerInViewport,
                `speaker is not reachable by manual scrolling during typing (scrollTop ${afterDelay?.scrollTop})`
            ).toBe(true);

            // Completion through the multi-line passage (the toast may have
            // expired mid-typing — the reserve release is covered above): the
            // settled state keeps a whole line readable and the bilingual
            // second line under it inside the scrollport's reach.
            // The line is ~230 chars at 30ms/char ≈ 7s; the timeout is a
            // deterministic animation bound, not a stall budget.
            await expect(cursor).toHaveCount(0, { timeout: 12_000 });
            // The real-time toast has expired by completion (4s < the ~7s
            // typing run); the settled passage must stay readable without it.
            await assertWholeVnLineReadable(
                page,
                '568x320/125% typed completion under toast+status',
                { expectToast: false }
            );
            // Bilingual mode was live throughout: the hidden full-passage
            // reserve that drove the typing geometry carried the
            // second-language line, and it is present in the settled
            // passage below the primary text (reachable by scrolling in
            // the roomy post-expiry box).
            const bilingual = await page.evaluate(() => ({
                reserveSecond: Boolean(
                    document.querySelector('.passage-reserve .second-text')
                ),
                second: Boolean(
                    document.querySelector('.passage-visible .second-text')
                ),
                secondText: document
                    .querySelector('.passage-visible .second-text')
                    ?.textContent?.slice(0, 12),
            }));
            expect(
                bilingual.second,
                'bilingual second-language line missing from the settled passage'
            ).toBe(true);
            expect(
                bilingual.secondText,
                'second line has no text'
            ).toBeTruthy();
        });

        test('desktop VN: History suppresses the toast stack above the modal and keeps it inoperable', async ({
            page,
        }) => {
            // Final visual review R5: with History open, the fixed toast/
            // status anchor (z-85) floated above the modal (z-50) and a real
            // Dismiss click succeeded while the modal stayed open. The modal
            // must own the top-right chrome: no toast/status rendered above
            // it, no operable controls beneath the modal, and the toast must
            // not be dismissed by a rejected View either.
            await page.setViewportSize({ width: 1440, height: 900 });
            await seedReaderPrefs(page, 'visual');
            await seedProgress(page, { [STORY_ID]: NOTE_BOUNDARY });
            await openReader(page, readerUrl(5));
            const pill = page.getByTestId('visual-status');
            await expect(pill).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            await advanceDesktop(page);
            const toast = page.getByTestId('note-toast');
            await expect(toast).toHaveCount(1);
            const toastBox = (await toast.boundingBox())!;

            await page
                .getByRole('button', { name: t.reader.openHistory })
                .click();
            const history = page.locator('.visual-backlog');
            await expect(history).toBeVisible();

            // Nothing may render above the modal: toast and status are fully
            // suppressed (hidden removes View/Dismiss from pointer and
            // keyboard reach), and the top-right anchor area hit-tests into
            // the modal or the scene beneath — never into a toast control.
            await expect(toast).toBeHidden();
            await expect(pill).toBeHidden();
            const probe = await page.evaluate(
                ({ x, y }) => {
                    const hit = document.elementFromPoint(x, y);
                    return {
                        tag: hit?.tagName ?? null,
                        inToast: Boolean(
                            hit?.closest('[data-testid="note-toast"]')
                        ),
                        inStatus: Boolean(
                            hit?.closest('[data-testid="visual-status"]')
                        ),
                    };
                },
                {
                    x: toastBox.x + toastBox.width / 2,
                    y: toastBox.y + toastBox.height / 2,
                }
            );
            expect(
                probe.inToast,
                `point ${JSON.stringify(probe)}: a toast control is still hit-tested above the open History modal`
            ).toBe(false);
            expect(
                probe.inStatus,
                `point ${JSON.stringify(probe)}: the status pill is still hit-tested above the open History modal`
            ).toBe(false);

            // Keyboard: Tab cycling from inside the modal must stay inside
            // the modal — no toast control may take focus while it is open.
            await page.keyboard.press('Tab');
            await page.keyboard.press('Tab');
            await page.keyboard.press('Tab');
            const keyboardProbe = await page.evaluate(() => ({
                active: document.activeElement?.tagName ?? null,
                inBacklog: Boolean(
                    document.activeElement?.closest('.visual-backlog')
                ),
                inToast: Boolean(
                    document.activeElement?.closest(
                        '[data-testid="note-toast"]'
                    )
                ),
            }));
            expect(
                keyboardProbe.inToast,
                `focus escaped to a toast control while History is open: ${JSON.stringify(keyboardProbe)}`
            ).toBe(false);
            expect(
                keyboardProbe.inBacklog,
                `focus left the History modal while it is open: ${JSON.stringify(keyboardProbe)}`
            ).toBe(true);

            // Holding the modal open must not pause the toast's lifetime:
            // only its visibility is suppressed. Run PAST the original
            // 4000ms deadline while History is open.
            await page.clock.runFor(4200);
            await expect(toast).toBeHidden();

            await page.keyboard.press('Escape');
            await expect(history).toHaveCount(0);

            // The deadline elapsed while suppressed: closing History must
            // NOT resurrect the toast. The status pill and the untouched
            // unread state are restored.
            await expect(toast).toHaveCount(0);
            await expect(pill).toBeVisible();
            await expect(
                page
                    .locator('#reader-notes-trigger')
                    .getByTestId('reader-notes-dot')
            ).toBeVisible();
        });

        test('desktop VN: closing History before the deadline leaves the original toast lifetime', async ({
            page,
        }) => {
            // The suppression hides the stack but must not disturb the
            // toast's identity or its 4000ms deadline: an early close
            // reveals the SAME live region (no re-announce) with the
            // ORIGINAL remaining lifetime, not a restarted one.
            await page.setViewportSize({ width: 1440, height: 900 });
            await seedReaderPrefs(page, 'visual');
            await seedProgress(page, { [STORY_ID]: NOTE_BOUNDARY });
            await openReader(page, readerUrl(5));
            const pill = page.getByTestId('visual-status');
            await expect(pill).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            await advanceDesktop(page);
            const toast = page.getByTestId('note-toast');
            await expect(toast).toHaveCount(1);
            // Pin the exact live-region node: re-showing it must not remount
            // the role="status" element (a remount re-announces).
            await page.evaluate(() => {
                document
                    .querySelector('[data-testid="note-toast"]')
                    ?.setAttribute('data-e2e-toast-node', 'marked');
            });

            await page.clock.runFor(1000);
            await page
                .getByRole('button', { name: t.reader.openHistory })
                .click();
            const history = page.locator('.visual-backlog');
            await expect(history).toBeVisible();
            // 3000ms of the 4000ms lifetime spent while History is open.
            await page.clock.runFor(2000);
            await expect(toast).toBeHidden();

            await page.keyboard.press('Escape');
            await expect(history).toHaveCount(0);

            // Same node — no live-region re-insertion, no re-announce —
            // and the status pill restored beside it.
            expect(await toast.getAttribute('data-e2e-toast-node')).toBe(
                'marked'
            );
            await expect(toast).toBeVisible();
            await expect(pill).toBeVisible();

            // Original deadline: gone at exactly 4000ms after the reveal
            // (1000ms remaining), not 4000ms after the close.
            await page.clock.runFor(999);
            await expect(toast).toBeVisible();
            await page.clock.runFor(1);
            await expect(toast).toBeHidden();
            await expect(
                page
                    .locator('#reader-notes-trigger')
                    .getByTestId('reader-notes-dot')
            ).toBeVisible();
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
            await rememberAudioIdentity(page);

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
            await expectSameAudioIdentity(page);
            // Negative control: a simulated release-metadata change must flip
            // the identity comparison and preserve the reader and position.
            await expectAudioIdentityDetectsMetadataChange(page);
            await expectSameReaderNode(page);
            expect(await savedPosition(page)).toEqual(position);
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

        test('in-session mode change is silent and keeps notifying', async ({
            page,
        }) => {
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: NOTE_BOUNDARY });
            await openReader(page, readerUrl(5));
            await awaitNotesSeeded(page);
            await advanceDesktop(page);
            const toast = page.getByTestId('note-toast');
            await expect(toast).toHaveCount(1);
            await page.clock.runFor(4200);
            await expect(toast).toHaveCount(0);
            const announcedBefore = await announcedKeys(page);

            // From here on nothing may toast: arm the journal only after the
            // legitimate age toast above has expired.
            await armToastJournal(page);

            // Switch to the visual reader through Reading settings: a plain
            // preference change, never a navigation, so nothing may replay
            // or announce.
            await page
                .getByRole('button', { name: t.reader.openSettings })
                .click();
            const settings = page.getByRole('dialog', {
                name: t.reader.settingsTitle,
            });
            await expect(settings).toBeVisible();
            await settings
                .getByRole('button', { name: t.reader.visualNovelMode })
                .click();
            await expect(settings).toHaveCount(0);
            // The resolver-less dev runtime reports its real unavailable
            // state — proof the visual reader itself rendered.
            await expect(page.getByTestId('visual-status')).toBeVisible({
                timeout: ASYNC_LOAD_TIMEOUT,
            });
            await expect(page.getByTestId('note-toast')).toHaveCount(0);
            await expectNoToastEver(page);
            await expectAnnouncedKeys(page, announcedBefore);

            // Ordinary reading continues in the visual reader: the next
            // fresh key (habit fact, act1 entry 6) still notifies.
            await advanceDesktop(page);
            await expect(toast).toHaveCount(1);
            await expect(toast).toContainText('Li Jie');
            await page.clock.runFor(4200);
            await expect(toast).toHaveCount(0);
            const announcedAfterHabit = [
                ...announcedBefore,
                'train_adventure/c/li_jie/fact/habit',
            ];
            await expectAnnouncedKeys(page, announcedAfterHabit);

            // And back to text under the same guarantees: re-arm the journal
            // after the legitimate habit toast above has expired.
            await armToastJournal(page);
            await page
                .getByRole('button', { name: t.reader.openSettings })
                .click();
            const settingsAgain = page.getByRole('dialog', {
                name: t.reader.settingsTitle,
            });
            await expect(settingsAgain).toBeVisible();
            await settingsAgain
                .getByRole('button', { name: t.reader.textMode })
                .click();
            await expect(settingsAgain).toHaveCount(0);
            await expect(page.getByTestId('visual-status')).toHaveCount(0);
            await expect(page.getByTestId('note-toast')).toHaveCount(0);
            await expectNoToastEver(page);
            await expectAnnouncedKeys(page, announcedAfterHabit);
        });

        test('locale change does not replay; the next reveal notifies in the new locale', async ({
            page,
        }) => {
            // Two full document loads (en + zh story modules each compile on
            // first request on a loaded dev host). Per-expect waits keep
            // ASYNC_LOAD_TIMEOUT; the suite's original test timeout applies.
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: NOTE_BOUNDARY });
            await openReader(page, readerUrl(5));
            await awaitNotesSeeded(page);
            await advanceDesktop(page);
            const toast = page.getByTestId('note-toast');
            await expect(toast).toHaveCount(1);
            await page.clock.runFor(4200);
            await expect(toast).toHaveCount(0);
            const announcedEn = await announcedKeys(page);

            // The locale switch is a document navigation to the zh reader:
            // the shared per-device record must silence every announced key
            // and the zh reader must keep notifying with zh labels.
            await openReader(
                page,
                `/zh/reader?story=${STORY_ID}&scene=act1&dialogue=5`
            );
            await awaitNotesSeeded(page);
            await expect(page.getByTestId('note-toast')).toHaveCount(0);
            await expectAnnouncedKeys(page, announcedEn);
            // The deep link restores the same act1 entry 4 the en phase
            // started from.
            await expect
                .poll(
                    async () =>
                        (await savedPosition(page)).record?.dialogueIndex
                )
                .toBe(4);

            // Re-crossing the announced age line (entry 5) stays silent;
            // the genuinely fresh habit fact (entry 6) notifies with the
            // zh label.
            await advanceDesktop(page, getTranslations('zh'));
            await expect(toast).toHaveCount(0);
            await expectAnnouncedKeys(page, announcedEn);

            await advanceDesktop(page, getTranslations('zh'));
            await expect(toast).toHaveCount(1);
            await expect(toast).toContainText('李杰');
            await expectAnnouncedKeys(page, [
                ...announcedEn,
                'train_adventure/c/li_jie/fact/habit',
            ]);
        });

        test('ending replay is silent and never replays announced keys', async ({
            page,
        }) => {
            // The ending dialog opens only on a TERMINAL scene (flow next
            // null), reached here at the end of the b1a→b2a→b3a→b4a chain.
            // act48 is 80 entries long; its own events (entries 3 and 10)
            // are deduped by already-passed ancestors, so seeding the last
            // entry announces everything the replay could ever re-show and
            // the replay itself must stay fully silent. The ordinary
            // reveal-after-a-silent-jump contract is covered by the Story
            // Map and act drawer tests.
            const ACT48_FINAL = 'b1a_b2a_b3a_b4a_act48';
            const ACT48_CHAIN = [
                'act1',
                'act2',
                'act3',
                'b1a_act4',
                'b1a_act5',
                'b1a_act6',
                'b1a_b2a_act7',
                'b1a_b2a_act8',
                'b1a_b2a_b3a_act9',
                'b1a_b2a_b3a_act10',
                'b1a_b2a_b3a_act11',
                'b1a_b2a_b3a_act12',
                'b1a_b2a_b3a_act13',
                'b1a_b2a_b3a_act14',
                'b1a_b2a_b3a_act15',
                'b1a_b2a_b3a_act16',
                'b1a_b2a_b3a_act17',
                'b1a_b2a_b3a_act18',
                'b1a_b2a_b3a_act19',
                'b1a_b2a_b3a_act20',
                'b1a_b2a_b3a_act21',
                'b1a_b2a_b3a_act22',
                'b1a_b2a_b3a_act23',
                'b1a_b2a_b3a_act24',
                'b1a_b2a_b3a_act25',
                'b1a_b2a_b3a_act26',
                'b1a_b2a_b3a_act27',
                'b1a_b2a_b3a_act28',
                'b1a_b2a_b3a_act29',
                'b1a_b2a_b3a_act30',
                'b1a_b2a_b3a_act31',
                'b1a_b2a_b3a_act32',
                'b1a_b2a_b3a_act33',
                'b1a_b2a_b3a_act34',
                'b1a_b2a_b3a_act35',
                'b1a_b2a_b3a_b4a_act36',
                'b1a_b2a_b3a_b4a_act37',
                'b1a_b2a_b3a_b4a_act38',
                'b1a_b2a_b3a_b4a_act39',
                'b1a_b2a_b3a_b4a_act40',
                'b1a_b2a_b3a_b4a_act41',
                'b1a_b2a_b3a_b4a_act42',
                'b1a_b2a_b3a_b4a_act43',
                'b1a_b2a_b3a_b4a_act44',
                'b1a_b2a_b3a_b4a_act45',
                'b1a_b2a_b3a_b4a_act46',
                'b1a_b2a_b3a_b4a_act47',
                ACT48_FINAL,
            ];
            await seedReaderPrefs(page);
            await seedProgress(page, {
                [STORY_ID]: {
                    sceneId: ACT48_FINAL,
                    dialogueIndex: 79,
                    visited: [...ACT48_CHAIN, ACT48_FINAL],
                },
            });
            await openReader(page, readerUrl(80, ACT48_FINAL));
            await awaitNotesSeeded(page);
            await armToastJournal(page);
            const announcedAtEnd = await announcedKeys(page);
            expect(announcedAtEnd).toContain('train_adventure/c/li_jie/name');

            // The terminal scene's last entry has no Continue/Next Scene —
            // the Complete trigger is what opens the ending dialog.
            await page
                .getByTestId('reader-ready')
                .getByRole('button', { name: t.reader.complete })
                .click();
            const ending = page.getByRole('dialog', {
                name: 'A New Life Begins',
            });
            await expect(ending).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });
            await expect(page.getByTestId('note-toast')).toHaveCount(0);

            // "Read this ending again" jumps to the scene start through the
            // silent navigation path: no toast may ever attach, announced
            // keys stay.
            await ending
                .getByRole('button', { name: t.reader.storyMap.jumpToEnding })
                .click();
            await expect(ending).toHaveCount(0);
            await expect(page).toHaveURL(/dialogue=1/);
            await expect(page.getByTestId('note-toast')).toHaveCount(0);
            await expectNoToastEver(page);
            await expectAnnouncedKeys(page, announcedAtEnd);
        });

        test('ordinary choice landing is silent; fresh keys en route still notify', async ({
            page,
        }) => {
            // act3 (47 entries) ends at the act3 choice. Seeding mid-scene
            // leaves genuinely fresh keys ahead (Ito Makoto's hologram fact
            // at entry 13, the deserted_station mystery at entries 30–34),
            // so the walk to the choice proves ordinary notification. Route A
            // then lands on b1a_act4 entry 0 — a non-reading jump across a
            // scene boundary whose landing must stay completely silent.
            // (Exact-key audit v2, 2026-11-29: for every choice × every
            // option route, the destination's landing ENTRY 0 carries only
            // reveal keys already contained in the strict-ancestor trunk the
            // reader must have completed to reach that choice — including
            // mystery open/clue/answer keys and per-key name/fact keys, not
            // just per-character buckets like the earlier audit. No landing
            // entry 0 is genuinely fresh in real content, so a silent
            // landing here is the honest proof for THIS route. Genuinely
            // fresh keys DO exist inside the b6b_act22 landing window after
            // choice_b1b_b2a_b3b_b4a_b5a_act21 (three first-ever name
            // reveals at entries 5–7); that real-content choice case is
            // covered by the dedicated test below. A live browser landing
            // whose ENTRY 0 itself carries a fresh key still cannot be built
            // from real content — that residual acceptance gap stays covered
            // by the component-level choice-landing fixture and the
            // reader-manager unit tests, and is recorded as open.)
            await seedReaderPrefs(page);
            await seedProgress(page, {
                [STORY_ID]: {
                    sceneId: 'act3',
                    dialogueIndex: 12,
                    visited: ['act1', 'act2', 'act3'],
                },
            });
            await openReader(page, readerUrl(13, 'act3'));
            await awaitNotesSeeded(page);
            const announcedBeforeWalk = await announcedKeys(page);

            // Ordinary reading to the choice: the hologram fact (entry 13)
            // still notifies.
            await advanceDesktop(page);
            const toast = page.getByTestId('note-toast');
            await expect(toast).toHaveCount(1);
            await expectAnnouncedKeys(page, [
                ...announcedBeforeWalk,
                'train_adventure/c/ito_makoto/fact/hologram',
            ]);
            await page.clock.runFor(4200);
            await expect(toast).toHaveCount(0);

            // Walk the rest of act3 to its last entry. Toast expiry is
            // deferred to one clock run before the choice — announced keys
            // grow during the walk regardless, so per-step clock runs are
            // unnecessary host-load in the serial run.
            for (let index = 13; index < 46; index += 1) {
                await advanceDesktop(page);
            }
            await page.clock.runFor(10_000);
            await expect(toast).toHaveCount(0);
            const announcedAtChoice = await announcedKeys(page);

            await page
                .getByRole('button', { name: 'Choose', exact: true })
                .click();
            const dialog = page.getByTestId('crossroads-dialog');
            await expect(dialog).toBeVisible();
            await dialog
                .getByTestId('crossroads-route')
                .filter({ hasText: 'Route A' })
                .click();
            await expect(dialog).toHaveCount(0);
            await expect(page).toHaveURL(new RegExp('scene=b1a_act4'));
            await expect(page).toHaveURL(/dialogue=1/);
            await expect(page.getByTestId('note-toast')).toHaveCount(0);
            await expectAnnouncedKeys(page, announcedAtChoice);

            // The next ordinary lines on the new route (b1a_act4 entries
            // 1–4) carry no unannounced keys — every character there was
            // already met in the passed acts — so they stay silent too.
            await advanceDesktop(page);
            await advanceDesktop(page);
            await advanceDesktop(page);
            await expect(page.getByTestId('note-toast')).toHaveCount(0);
            await expectAnnouncedKeys(page, announcedAtChoice);
        });

        test('real choice into a genuinely fresh destination scene notifies on its fresh lines and lands silently', async ({
            page,
        }) => {
            // Real-content browser proof for the fresh-destination choice
            // case: choice_b1b_b2a_b3b_b4a_b5a_act21 option b6b lands on
            // b1b_b2a_b3b_b4a_b5a_b6b_act22, whose entries 5, 6 and 8 hold
            // the three passengers' FIRST-EVER name reveals (exact-key
            // audit v2: Suzuki Asuka, Tanaka Kenta, Takahashi Misaki). The
            // real ReaderManager handleChoice → goToScene route runs
            // end-to-end here, and the history return to the choice
            // position must be silent (no replay).
            //
            // Acceptance boundary, audited (supersedes the flawed v2
            // 0/189 count, which compared landings against the complete
            // terminal route including the landing, counted repeat route
            // visits, and derived keys from raw event kinds instead of the
            // shipped views; v3: verification/logs/polish/
            // choice-entry0-audit.mjs): NO choice destination in production
            // content holds a first-ever VIEW-DERIVED reveal key at its
            // entry 0 — 0 of 58 reachable choice options (deduplicated by
            // choice+option, compared against the preceding scene chain
            // with character met/name/fact and mystery open/clue/answer
            // keys) — so a browser test cannot observe a fresh key ON a
            // choice landing. What is proven here instead: the landing
            // itself (entry 0, trunk keys only) never flashes a toast
            // (journal armed BEFORE the choice), and the first fresh keys
            // arrive as ordinary next-line reveals on the destination
            // scene. What remains browser-unproven: a fresh key at a
            // choice landing AFTER an in-session silent jump — production
            // content offers no such landing (audited). The component
            // coverage addresses the announce path there only as two
            // SEPARATE ingredients — ReaderShell.test.ts proves a fresh
            // ordinary choice landing announcing exactly its destination
            // key ('an ordinary choice landing toasts exactly its
            // destination fresh key and hides the other route'), and an
            // ordinary reveal after a silent jump announcing ('seeds an
            // unannounced silent destination and still toasts the next
            // ordinary reveal') — NOT their exact combination (fresh key
            // at a choice landing after an in-session silent jump). The
            // code path is shared: handleChoice calls goToScene with no
            // options, which never bumps the silent-jump marker
            // (silentPositionSeq), so a landing entry holding a fresh key
            // would run the ordinary announce path — ingredient-covered,
            // combination-unproven; recorded as the remaining acceptance
            // gap rather than claimed here.
            const CHOICE_SCENE = 'b1b_b2a_b3b_b4a_b5a_act21';
            const FRESH_NAMES = [
                'train_adventure/c/suzuki_asuka/name',
                'train_adventure/c/tanaka_kenta/name',
                'train_adventure/c/takahashi_misaki/name',
            ];
            // 87 entries: the seeded index 86 is the terminal choice
            // position; the visited chain is the choice's strict-ancestor
            // trunk (acts 1–21 on the b1b route), so every trunk key is
            // already announced at load.
            await seedReaderPrefs(page);
            await seedProgress(page, {
                [STORY_ID]: {
                    sceneId: CHOICE_SCENE,
                    dialogueIndex: 86,
                    visited: DEEP_CHAIN.slice(
                        0,
                        DEEP_CHAIN.indexOf(CHOICE_SCENE) + 1
                    ),
                },
            });
            await openReader(page, readerUrl(87, CHOICE_SCENE));
            await awaitNotesSeeded(page);
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            const trunkAnnounced = await announcedKeys(page);
            for (const key of FRESH_NAMES) {
                expect(
                    trunkAnnounced,
                    `seed unexpectedly announced ${key}`
                ).not.toContain(key);
            }

            // Journal armed BEFORE the choice: the choice landing must
            // never flash a toast, not even one a later consume dismisses.
            await armToastJournal(page);
            await page
                .getByRole('button', { name: 'Choose', exact: true })
                .click();
            const dialog = page.getByTestId('crossroads-dialog');
            await expect(dialog).toBeVisible();
            await dialog
                .getByTestId('crossroads-route')
                .filter({ hasText: 'Route B' })
                .click();
            await expect(dialog).toHaveCount(0);
            await expect(page).toHaveURL(
                new RegExp('scene=b1b_b2a_b3b_b4a_b5a_b6b_act22')
            );
            await expect(page).toHaveURL(/dialogue=1/);
            // The landing entry carries no unannounced keys: silent.
            await expectNoToastEver(page);
            await expectAnnouncedKeys(page, trunkAnnounced);

            // Walk the destination: entries 1–4 stay silent (trunk keys
            // only); entries 5, 6 and 8 carry the three fresh name reveals
            // (entry 7 itself carries none).
            await advanceDesktop(page);
            await advanceDesktop(page);
            await advanceDesktop(page);
            await advanceDesktop(page);
            await expect(page.getByTestId('note-toast')).toHaveCount(0);
            await advanceDesktop(page);
            const toast = page.getByTestId('note-toast');
            await expect(toast).toHaveCount(1);
            await advanceDesktop(page);
            await advanceDesktop(page);
            await advanceDesktop(page);
            await expectAnnouncedKeys(page, [
                ...trunkAnnounced,
                ...FRESH_NAMES,
            ]);
            await page.clock.runFor(10_000);
            await expect(toast).toHaveCount(0);

            // History Back to the choice position is a silent apply: no
            // toast may attach and the fresh keys stay announced.
            await armToastJournal(page);
            await page.goBack();
            await expect(page).toHaveURL(new RegExp(`scene=${CHOICE_SCENE}`));
            await expectNoToastEver(page);
            await expectAnnouncedKeys(page, [
                ...trunkAnnounced,
                ...FRESH_NAMES,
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
            await rememberAudioIdentity(page);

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

            const tile = page.locator('button[data-id="long_tunnel"]');
            await detail.getByRole('button', { name: notesT.back }).click();
            await expect(detail).not.toBeVisible();
            // Back must restore focus to the selected tile while the outer
            // sheet is still open: the View click bypassed the tile's own
            // click handler, so the restore target is resolved by stable ID
            // at close time.
            await expect(tile).toBeFocused();
            // Reopen via the restored tile — Escape closes the detail and
            // must restore tile focus again, before the outer sheet closes.
            await tile.tap();
            await expect(detail).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });
            await page.keyboard.press('Escape');
            await expect(detail).not.toBeVisible();
            await expect(tile).toBeFocused();
            await page.keyboard.press('Escape');
            await expect(sheet).toHaveCount(0);
            await page.clock.runFor(600);
            expect(await savedPosition(page)).toEqual(position);
            expect(await currentLine(page)).toBe(line);
            await expectSameReaderNode(page);
            await expectSameAudioIdentity(page);
        });

        test('phone VN: grouped toast behaves identically over the visual reader', async ({
            page,
        }) => {
            await seedReaderPrefs(page, 'visual');
            await seedProgress(page, { [STORY_ID]: MYSTERY_BOUNDARY });
            await openReader(page, readerUrl(20, 'act2'));
            await awaitNotesSeeded(page);
            await rememberReaderNode(page);
            await rememberAudioIdentity(page);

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
            const artwork = page.locator('[data-bg-layer="active"]');
            const frameWithToast = await artwork.boundingBox();
            expect(frameWithToast).not.toBeNull();
            const position = await savedPosition(page);
            expect(position.record?.dialogueIndex).toBe(20);
            const line = await currentLine(page);

            await toast.getByRole('button', { name: notesT.view }).click();
            await expect(toast).toHaveCount(0);
            const sheet = page.getByRole('dialog', { name: notesT.title });
            await expect(sheet).toBeVisible();
            const detail = page.getByRole('dialog', { name: TUNNEL_TITLE });
            await expect(detail).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });
            const tile = page.locator('button[data-id="long_tunnel"]');
            await detail.getByRole('button', { name: notesT.back }).click();
            await expect(detail).not.toBeVisible();
            // Back must restore focus to the selected tile while the outer
            // sheet is still open: the View click bypassed the tile's own
            // click handler, so the restore target is resolved by stable ID
            // at close time.
            await expect(tile).toBeFocused();
            // Reopen via the restored tile — Escape closes the detail and
            // must restore tile focus again, before the outer sheet closes.
            await tile.tap();
            await expect(detail).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });
            await page.keyboard.press('Escape');
            await expect(detail).not.toBeVisible();
            await expect(tile).toBeFocused();
            await page.keyboard.press('Escape');
            await expect(sheet).toHaveCount(0);
            await page.clock.runFor(600);
            expect(await artwork.boundingBox()).toEqual(frameWithToast);
            expect(await savedPosition(page)).toEqual(position);
            expect(await currentLine(page)).toBe(line);
            await expectSameReaderNode(page);
            await expectSameAudioIdentity(page);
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
            expect(
                await toolbar.evaluate(element => element.style.maxHeight)
            ).toBe('');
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
            // The toast is re-anchored by a ResizeObserver on the toolbar, which
            // fires a frame after the toolbar has settled: wait on the toast's
            // own gap, not the toolbar's edge, or the read can land on the
            // stale anchor (observed on CI as a -12px gap).
            const toolbarBottomBeforeResize = toolbarBox.y + toolbarBox.height;
            await page.setViewportSize({ width: 280, height: 844 });
            await expect
                .poll(async () => {
                    const bar = await toolbar.boundingBox();
                    return bar ? bar.y + bar.height : null;
                })
                .not.toBe(toolbarBottomBeforeResize);
            await expect
                .poll(async () => {
                    const shifted = await toast.boundingBox();
                    const bar = await toolbar.boundingBox();
                    return shifted && bar
                        ? shifted.y - (bar.y + bar.height)
                        : null;
                })
                .toBeGreaterThanOrEqual(8);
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
                const layout = await toastTextGeometry(headline);
                expect(
                    layout.scrollWidth,
                    `${locale}: label content ${layout.scrollWidth}px exceeds ${layout.width}px`
                ).toBeLessThanOrEqual(layout.width);
                expect(
                    layout.scrollHeight,
                    `${locale}: label content ${layout.scrollHeight}px exceeds ${layout.height}px`
                ).toBeLessThanOrEqual(layout.height);
                expect(layout.textOverflow).not.toBe('ellipsis');
                expect(layout.fragments.length).toBeGreaterThan(0);
                layout.fragments.forEach((fragment, index) => {
                    expect(
                        layout.clips[index]?.width,
                        `${locale}: headline fragment is horizontally clipped`
                    ).toBeGreaterThanOrEqual(fragment.width - 1);
                    expect(
                        layout.clips[index]?.height,
                        `${locale}: headline fragment is vertically clipped`
                    ).toBeGreaterThanOrEqual(fragment.height - 1);
                });
                const geometry = await readerToastGeometry(page);
                expect(geometry.toastActions).toHaveLength(2);
                for (const action of geometry.toastActions)
                    expectFullyReachableTarget(
                        action,
                        `${locale}: toast action`
                    );
            });
        }

        test('single-item reader toast keeps its full label and all controls reachable at 280x490/125%', async ({
            page,
        }) => {
            await page.setViewportSize({ width: 280, height: 490 });
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: NOTE_BOUNDARY });
            await openReader(page, readerUrl(5, 'act1'));
            await page.addStyleTag({
                content: 'html { font-size: 125% !important; }',
            });
            await awaitNotesSeeded(page);
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            await advancePhoneText(page);

            const toast = page.getByTestId('note-toast');
            await expect(toast).toHaveCount(1);
            const headline = toast.locator('.toast-headline');
            await expect(headline).toHaveText('Li Jie');
            const label = await toastTextGeometry(headline);
            expect(label.scrollWidth).toBeLessThanOrEqual(label.width);
            expect(label.scrollHeight).toBeLessThanOrEqual(label.height);
            expect(label.textOverflow).not.toBe('ellipsis');
            expect(label.fragments.length).toBeGreaterThan(0);
            label.fragments.forEach((fragment, index) => {
                expect(label.clips[index]?.width).toBeGreaterThanOrEqual(
                    fragment.width - 1
                );
                expect(label.clips[index]?.height).toBeGreaterThanOrEqual(
                    fragment.height - 1
                );
            });

            await page.locator('#mobile-reader-menu-trigger').tap();
            await expect(page.locator('#mobile-reader-toolbar')).toBeVisible();
            await settleReactiveLayout(page);
            const geometry = await readerToastGeometry(page);
            expect(geometry.toast).not.toBeNull();
            expect(geometry.dialogue).not.toBeNull();
            expect(geometry.toolbar).not.toBeNull();
            expect(geometry.previousLine).not.toBeNull();
            if (
                !geometry.toast ||
                !geometry.dialogue ||
                !geometry.toolbar ||
                !geometry.previousLine
            )
                return;
            expect(boxesIntersect(geometry.toast, geometry.dialogue)).toBe(
                false
            );
            expect(boxesIntersect(geometry.toast, geometry.toolbar)).toBe(
                false
            );
            expect(boxesIntersect(geometry.toast, geometry.previousLine)).toBe(
                false
            );
            expect(geometry.controls.length).toBeGreaterThanOrEqual(7);
            const rows = new Set(
                geometry.controls
                    .filter(
                        (control): control is MeasuredTarget => control !== null
                    )
                    .map(control => Math.round(control.y))
            );
            expect(rows.size).toBeGreaterThanOrEqual(3);
            for (const control of geometry.controls)
                expectFullyReachableTarget(
                    control,
                    'single toast toolbar control'
                );
            for (const action of geometry.toastActions)
                expectFullyReachableTarget(action, 'single toast action');
            expectFullyReachableTarget(
                geometry.previousLineTarget,
                'single toast previous-line control'
            );

            const passage = await page
                .locator('.reader-scroll')
                .evaluate(element => ({
                    height: element.clientHeight,
                    scrollHeight: element.scrollHeight,
                    overflowY: getComputedStyle(element).overflowY,
                    text: element.textContent?.trim() ?? '',
                }));
            expect(passage.text.length).toBeGreaterThanOrEqual(100);
            expect(passage.height).toBeGreaterThanOrEqual(44);
            expect(passage.overflowY).toBe('auto');
            expect(passage.scrollHeight).toBeGreaterThan(passage.height);
        });

        test('real Svelte solved Mystery model wraps unbroken clue and answer with provenance at 280px', async ({
            page,
        }) => {
            // Limitation (documented for the final review): this fixture is
            // written into the gitignored root .tmp directory and imported
            // through the Vite dev server's on-demand compilation, so it can
            // only run against a writable checkout served by `bun dev` —
            // never against a deployed BASE_URL, where the prebuilt bundle
            // cannot compile a newly written module. The real model
            // rendering is additionally covered by the committed Mysteries
            // component tests, which run in any environment.
            const baseURL = test.info().project.use.baseURL;
            const hostname =
                typeof baseURL === 'string' ? new URL(baseURL).hostname : '';
            const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(
                hostname
            );
            test.skip(
                !loopback,
                'requires the writable local Vite dev server; deployed/prebuilt servers cannot compile the synthetic fixture'
            );
            const probe = await page.request.get(
                '/src/components/Mysteries.svelte'
            );
            const viteCompilesSource =
                probe.ok() &&
                (probe.headers()['content-type'] ?? '').includes('javascript');
            test.skip(
                !viteCompilesSource,
                'requires the writable local Vite dev server; deployed/prebuilt servers cannot compile the synthetic fixture'
            );

            const fixtureName = `task6-synthetic-mysteries-${process.pid}-${Date.now()}`;
            await mkdir(E2E_FIXTURE_DIRECTORY, { recursive: true });
            const fixturePath = resolve(
                E2E_FIXTURE_DIRECTORY,
                `${fixtureName}.ts`
            );
            const fixtureSource = `import { mount } from 'svelte';\nimport Mysteries from '/src/components/Mysteries.svelte';\nimport type { MysteryNotesView } from '/src/lib/mystery-notes';\nconst model = ${JSON.stringify(SYNTHETIC_MYSTERY_MODEL)} as MysteryNotesView;\nconst target = document.getElementById('task6-synthetic-root');\nif (!target) throw new Error('Synthetic Mysteries target missing');\nmount(Mysteries, { target, props: { model, locale: 'en' } });\n`;
            await writeFile(fixturePath, fixtureSource, { flag: 'wx' });
            try {
                await page.setViewportSize({ width: 280, height: 844 });
                await page.goto('/en/');
                await expect(
                    page.locator('#auth-degraded-banner')
                ).toBeHidden();
                await page.evaluate(async moduleUrl => {
                    const root = document.createElement('main');
                    root.id = 'task6-synthetic-root';
                    Object.assign(root.style, {
                        position: 'fixed',
                        inset: '0',
                        zIndex: '99999',
                        background: '#19243a',
                    });
                    document.body.append(root);
                    await import(moduleUrl);
                }, `/@fs${fixturePath}`);
                const solvedTile = page.getByRole('button', {
                    name: /Synthetic Solved Mystery/,
                });
                await expect(solvedTile).toBeVisible({
                    timeout: ASYNC_LOAD_TIMEOUT,
                });
                await solvedTile.click();
                const solved = page.getByRole('dialog', {
                    name: 'Synthetic Solved Mystery',
                });
                await expect(solved).toBeVisible();
                await expect(solved.locator('.answer-solved p')).toHaveText(
                    SYNTHETIC_ANSWER
                );
                await expect(solved.locator('.answer-solved small')).toHaveText(
                    'Act 3'
                );
                await expect(
                    solved.locator('.clues li:not(.locked) p')
                ).toHaveText(SYNTHETIC_CLUE);
                await expect(
                    solved.locator('.clues li:not(.locked) small')
                ).toHaveText('Act 2');
                await expect(solved.locator('.clues li.locked')).toHaveCount(1);

                const textGeometry = await solved.evaluate(dialog =>
                    ['.clues li:not(.locked) p', '.answer-solved p'].map(
                        selector => {
                            const element = dialog.querySelector(
                                selector
                            ) as HTMLElement;
                            return {
                                selector,
                                width: element.clientWidth,
                                height: element.clientHeight,
                                scrollWidth: element.scrollWidth,
                                scrollHeight: element.scrollHeight,
                            };
                        }
                    )
                );
                expect(
                    textGeometry.filter(box => box.scrollWidth > box.width),
                    `synthetic text overflows horizontally: ${JSON.stringify(textGeometry)}`
                ).toEqual([]);
                expect(
                    textGeometry.filter(box => box.scrollHeight > box.height),
                    `synthetic text is clipped vertically: ${JSON.stringify(textGeometry)}`
                ).toEqual([]);
                await expectNoMysteryLeak(
                    solved,
                    ['SYNTHETIC_UNREACHED_SECRET'],
                    page
                );
                await expectNoHorizontalOverflow(page);

                const solvedTreatment = await solved
                    .locator('.answer-solved')
                    .evaluate(element => {
                        const style = getComputedStyle(element);
                        return {
                            background: style.backgroundColor,
                            border: style.borderColor,
                            borderStyle: style.borderStyle,
                        };
                    });
                expect(solvedTreatment.borderStyle).toBe('solid');

                await solved.getByRole('button', { name: 'Back' }).click();
                const openTile = page.getByRole('button', {
                    name: /Synthetic Locked Mystery/,
                });
                await openTile.click();
                const locked = page.getByRole('dialog', {
                    name: 'Synthetic Locked Mystery',
                });
                await expect(locked.locator('.answer-locked')).toBeVisible();
                await expect(locked.locator('.clues li.locked')).toHaveCount(1);
                const lockedTreatment = await locked
                    .locator('.answer-locked')
                    .evaluate(element => {
                        const style = getComputedStyle(element);
                        return {
                            background: style.backgroundColor,
                            border: style.borderColor,
                            borderStyle: style.borderStyle,
                        };
                    });
                expect(lockedTreatment.background).not.toBe(
                    solvedTreatment.background
                );
                expect(lockedTreatment.border).not.toBe(solvedTreatment.border);
                expect(lockedTreatment.borderStyle).toBe('dashed');
            } finally {
                await rm(fixturePath, { force: true });
            }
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
                const headlineLayout = await toastTextGeometry(
                    toast.locator('.toast-headline')
                );
                expect(
                    headlineLayout.scrollWidth,
                    `${state}: grouped headline width ${headlineLayout.scrollWidth}px exceeds ${headlineLayout.width}px`
                ).toBeLessThanOrEqual(headlineLayout.width);
                expect(
                    headlineLayout.scrollHeight,
                    `${state}: grouped headline height ${headlineLayout.scrollHeight}px exceeds ${headlineLayout.height}px`
                ).toBeLessThanOrEqual(headlineLayout.height);
                expect(headlineLayout.fragments.length).toBeGreaterThan(0);
                headlineLayout.fragments.forEach((fragment, index) => {
                    expect(
                        headlineLayout.clips[index]?.width,
                        `${state}: headline fragment is horizontally clipped`
                    ).toBeGreaterThanOrEqual(fragment.width - 1);
                    expect(
                        headlineLayout.clips[index]?.height,
                        `${state}: headline fragment is vertically clipped`
                    ).toBeGreaterThanOrEqual(fragment.height - 1);
                });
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
                expectFullyReachableTarget(
                    geometry.previousLineTarget,
                    `${state}: previous-line control`
                );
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
                        expectFullyReachableTarget(
                            control,
                            `${state}: toolbar control`
                        );
                    }
                } else if (geometry.menu) {
                    expect(
                        boxesIntersect(geometry.toast, geometry.menu),
                        `${state}: toast ${JSON.stringify(geometry.toast)} overlaps menu ${JSON.stringify(geometry.menu)}`
                    ).toBe(false);
                    expectFullyReachableTarget(
                        geometry.menuTarget,
                        `${state}: collapsed menu`
                    );
                }
                expect(geometry.toastActions).toHaveLength(2);
                for (const action of geometry.toastActions)
                    expectFullyReachableTarget(
                        action,
                        `${state}: toast action`
                    );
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

            await page.addStyleTag({
                content: 'html { font-size: 125% !important; }',
            });
            const narrowEnlarged = await assertClear(
                'short-height 280x490 expanded with enlarged text'
            );
            const toolbarRows = new Set(
                narrowEnlarged?.controls
                    .filter(
                        (control): control is MeasuredTarget => control !== null
                    )
                    .map(control => Math.round(control.y)) ?? []
            );
            expect(
                toolbarRows.size,
                'the enlarged toolbar must reflow to three rows'
            ).toBeGreaterThanOrEqual(3);
            const readable = await page
                .locator('.reader-scroll')
                .evaluate(element => ({
                    height: element.clientHeight,
                    scrollHeight: element.scrollHeight,
                    overflowY: getComputedStyle(element).overflowY,
                }));
            expect(
                readable.height,
                'short passage must remain readable'
            ).toBeGreaterThanOrEqual(44);
            expect(readable.overflowY).toBe('auto');
            expect(readable.scrollHeight).toBeGreaterThan(readable.height);

            await page.setViewportSize({ width: 390, height: 490 });
            await assertClear(
                'short-height expanded at 390x490 with enlarged text'
            );

            await page.setViewportSize({ width: 844, height: 390 });
            await expect(toolbar).toBeVisible();
            await assertClear('landscape 844x390 with enlarged text');
        });

        test('grouped toast fallback keeps a readable passage at 280x403/125% and clears on expiry', async ({
            page,
        }) => {
            await page.setViewportSize({ width: 280, height: 403 });
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: MYSTERY_BOUNDARY });
            await openReader(page, readerUrl(20, 'act2'));
            await page.addStyleTag({
                content: 'html { font-size: 125% !important; }',
            });
            await awaitNotesSeeded(page);
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            await advancePhoneText(page);

            const toast = page.getByTestId('note-toast');
            await expect(toast).toContainText('2 new notes');
            const assertReadable = async (
                state: string,
                shouldScroll = true
            ) => {
                await settleReactiveLayout(page);
                const geometry = await readerToastGeometry(page);
                expect(
                    geometry.toast,
                    `${state}: toast missing`
                ).not.toBeNull();
                expect(
                    geometry.dialogue,
                    `${state}: dialogue missing`
                ).not.toBeNull();
                expect(
                    geometry.readerScroll,
                    `${state}: passage missing`
                ).not.toBeNull();
                if (
                    !geometry.toast ||
                    !geometry.dialogue ||
                    !geometry.readerScroll
                )
                    return;
                if (state.startsWith('280x403')) {
                    expect(geometry.toast.x).toBeGreaterThanOrEqual(0);
                    expect(
                        geometry.toast.x + geometry.toast.width
                    ).toBeLessThanOrEqual(280);
                }
                expect(
                    boxesIntersect(geometry.toast, geometry.dialogue),
                    `${state}: toast overlaps dialogue ${JSON.stringify(geometry)}`
                ).toBe(false);
                expect(
                    boxesIntersect(geometry.toast, geometry.readerScroll),
                    `${state}: toast overlaps passage ${JSON.stringify(geometry)}`
                ).toBe(false);
                const headline = await toastTextGeometry(
                    page.getByTestId('note-toast').locator('.toast-headline')
                );
                expect(headline.scrollWidth).toBeLessThanOrEqual(
                    headline.width
                );
                expect(headline.scrollHeight).toBeLessThanOrEqual(
                    headline.height
                );
                expect(headline.fragments.length).toBeGreaterThan(0);
                headline.fragments.forEach((fragment, index) => {
                    expect(headline.clips[index]?.width).toBeGreaterThanOrEqual(
                        fragment.width - 1
                    );
                    expect(
                        headline.clips[index]?.height
                    ).toBeGreaterThanOrEqual(fragment.height - 1);
                });
                expect(
                    geometry.readerScroll.clientHeight,
                    `${state}: reader-scroll ${JSON.stringify(geometry.readerScroll)}`
                ).toBeGreaterThanOrEqual(44);
                expect(geometry.readerScroll.overflowY).toBe('auto');
                if (shouldScroll) {
                    expect(geometry.readerScroll.scrollHeight).toBeGreaterThan(
                        geometry.readerScroll.clientHeight
                    );
                }
                for (const action of geometry.toastActions)
                    expectFullyReachableTarget(
                        action,
                        `${state}: toast action`
                    );
                expectFullyReachableTarget(
                    geometry.previousLineTarget,
                    `${state}: previous-line control`
                );
                if (geometry.toolbar) {
                    for (const control of geometry.controls) {
                        if (!control) continue;
                        expect(
                            boxesIntersect(geometry.toast, control),
                            `${state}: toast overlaps toolbar control ${JSON.stringify(control)}`
                        ).toBe(false);
                        expectFullyReachableTarget(
                            control,
                            `${state}: toolbar control`
                        );
                    }
                } else {
                    expect(
                        boxesIntersect(geometry.toast, geometry.menu),
                        `${state}: toast overlaps collapsed menu`
                    ).toBe(false);
                    expectFullyReachableTarget(
                        geometry.menuTarget,
                        `${state}: menu trigger`
                    );
                }
                return geometry;
            };

            await assertReadable('280x403 collapsed');
            await page.locator('#mobile-reader-menu-trigger').tap();
            await expect(page.locator('#mobile-reader-toolbar')).toBeVisible();
            await assertReadable('280x403 expanded');

            await page.setViewportSize({ width: 390, height: 844 });
            await assertReadable('390x844 after resize', false);
            await page.locator('#mobile-reader-menu-trigger').tap();
            await expect(page.locator('#mobile-reader-toolbar')).toHaveCount(0);
            await assertReadable('390x844 after toolbar collapse', false);

            await page.clock.runFor(4000);
            await expect(toast).toHaveCount(0);
            await expect(page.locator('.mobile-dialogue-box')).not.toHaveClass(
                /toast-clearance/
            );
            expect(
                await page
                    .locator('.reader-scroll')
                    .evaluate(element => element.clientHeight)
            ).toBeGreaterThanOrEqual(44);
        });

        test('phone landscape keeps the previous-line control onscreen after the toast expires', async ({
            page,
        }) => {
            await page.setViewportSize({ width: 640, height: 320 });
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: MYSTERY_BOUNDARY });
            await openReader(page, readerUrl(20, 'act2'));
            await page.addStyleTag({
                content: 'html { font-size: 150% !important; }',
            });
            await awaitNotesSeeded(page);
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            await advancePhoneText(page);
            const toast = page.getByTestId('note-toast');
            await expect(toast).toContainText('2 new notes');

            await page.clock.runFor(4000);
            await expect(toast).toHaveCount(0);
            await expect(page.locator('.mobile-dialogue-box')).not.toHaveClass(
                /toast-clearance/
            );

            const geometry = await readerToastGeometry(page);
            const previousLine = geometry.previousLine;
            const dialogue = geometry.dialogue;
            expect(previousLine).not.toBeNull();
            expect(dialogue).not.toBeNull();
            if (!previousLine || !dialogue) return;
            expect(previousLine.x).toBeGreaterThanOrEqual(0);
            expect(previousLine.y).toBeGreaterThanOrEqual(0);
            expect(previousLine.x + previousLine.width).toBeLessThanOrEqual(
                geometry.viewportWidth
            );
            expect(previousLine.y + previousLine.height).toBeLessThanOrEqual(
                geometry.viewportHeight
            );
            expect(
                boxesIntersect(previousLine, dialogue),
                `landscape previous-line control overlaps the dialogue after toast expiry: ${JSON.stringify(geometry)}`
            ).toBe(false);
            expect(geometry.menu).not.toBeNull();
            if (geometry.menu) {
                expect(
                    boxesIntersect(previousLine, geometry.menu),
                    `landscape previous-line control is covered by the menu after toast expiry: ${JSON.stringify(geometry)}`
                ).toBe(false);
            }
            const centerHitLabel = await page.evaluate(
                ({ x, y }) =>
                    document
                        .elementFromPoint(x, y)
                        ?.closest('button')
                        ?.getAttribute('aria-label') ?? null,
                {
                    x: previousLine.x + previousLine.width / 2,
                    y: previousLine.y + previousLine.height / 2,
                }
            );
            expect(centerHitLabel).toBe(t.reader.previousLine);
        });

        test('phone grouped toast at 390x844/150% keeps the previous-line control unobscured while collapsed', async ({
            page,
        }) => {
            await page.setViewportSize({ width: 390, height: 844 });
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: MYSTERY_BOUNDARY });
            await openReader(page, readerUrl(20, 'act2'));
            await page.addStyleTag({
                content: 'html { font-size: 150% !important; }',
            });
            await awaitNotesSeeded(page);
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            // At 150% the passage text covers the tap overlay's center; tapping
            // the text itself is the designed advance path (its onclick
            // forwards to advance()).
            await page.locator('.reader-scroll').tap();

            const toast = page.getByTestId('note-toast');
            await expect(toast).toContainText('2 new notes');
            await settleReactiveLayout(page);
            const geometry = await readerToastGeometry(page);
            expect(geometry.toast).not.toBeNull();
            expect(geometry.previousLine).not.toBeNull();
            // Plan: keep controls unobscured — physical non-overlap, not just
            // a hit-test pass through the toast's rounded corner.
            expect(
                boxesIntersect(geometry.toast!, geometry.previousLine!),
                `toast obscures the previous-line control: ${JSON.stringify(geometry)}`
            ).toBe(false);
            expect(
                boxesIntersect(geometry.toast!, geometry.dialogue!),
                `toast overlaps the dialogue box: ${JSON.stringify(geometry)}`
            ).toBe(false);
        });

        test('phone grouped toast at 390x844/150% stays clear of the dialogue when the toolbar expands', async ({
            page,
        }) => {
            await page.setViewportSize({ width: 390, height: 844 });
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: MYSTERY_BOUNDARY });
            await openReader(page, readerUrl(20, 'act2'));
            await page.addStyleTag({
                content: 'html { font-size: 150% !important; }',
            });
            await awaitNotesSeeded(page);
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            // At 150% the passage text covers the tap overlay's center; tapping
            // the text itself is the designed advance path (its onclick
            // forwards to advance()).
            await page.locator('.reader-scroll').tap();

            const toast = page.getByTestId('note-toast');
            await expect(toast).toContainText('2 new notes');
            await page.locator('#mobile-reader-menu-trigger').tap();
            await expect(page.locator('#mobile-reader-toolbar')).toBeVisible();
            await settleReactiveLayout(page);
            const geometry = await readerToastGeometry(page);
            expect(geometry.toast).not.toBeNull();
            expect(geometry.dialogue).not.toBeNull();
            expect(geometry.readerScroll).not.toBeNull();
            expect(geometry.toolbar).not.toBeNull();
            // The toast must re-seat below the expanded toolbar AND the
            // dialogue box must re-cap for the toast's new position at every
            // phone height — not only the <=520px short-height media query.
            expect(
                boxesIntersect(geometry.toast!, geometry.dialogue!),
                `toast overlaps dialogue after toolbar expand: ${JSON.stringify(geometry)}`
            ).toBe(false);
            expect(
                boxesIntersect(geometry.toast!, geometry.readerScroll!),
                `toast overlaps passage after toolbar expand: ${JSON.stringify(geometry)}`
            ).toBe(false);
            for (const control of geometry.controls) {
                if (!control) continue;
                expect(
                    boxesIntersect(geometry.toast!, control),
                    `toast overlaps expanded toolbar control: ${JSON.stringify({ toast: geometry.toast, control })}`
                ).toBe(false);
                expectFullyReachableTarget(control, 'expanded toolbar control');
            }
            expect(
                geometry.readerScroll!.clientHeight,
                `passage below 44px floor: ${JSON.stringify(geometry.readerScroll)}`
            ).toBeGreaterThanOrEqual(44);
        });

        test('phone grouped toast at 390x600/150% stays clear in both toolbar states across the tall-height boundary', async ({
            page,
        }) => {
            // The tall-height clearance block (min-height: 520.5px) caps
            // the dialogue box by the measured toast clearance. The box's
            // own min-h-52 utility (13rem = 312px at 150% root font) must
            // not defeat that max-height where the clearance binds tighter:
            // an overriding min-height keeps the box tall and pushes the
            // previous-line control up into the toast. 521 pins the integer
            // side of the shared 520.5px boundary where the tall block
            // starts applying (strictly below 520.5 only the short block
            // applies, strictly above only the tall block — at exactly
            // 520.5 both inclusive ranges match, min-height is >= and
            // max-height is <=); 520 hands back to the
            // short-height block with the same physical contract.
            await page.setViewportSize({ width: 390, height: 600 });
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: MYSTERY_BOUNDARY });
            await openReader(page, readerUrl(20, 'act2'));
            await page.addStyleTag({
                content: 'html { font-size: 150% !important; }',
            });
            await awaitNotesSeeded(page);
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            // At 150% the passage text covers the tap overlay's center;
            // tapping the text itself is the designed advance path.
            await page.locator('.reader-scroll').tap();
            const toast = page.getByTestId('note-toast');
            await expect(toast).toContainText('2 new notes');

            const assertClearGeometry = async (
                height: number,
                state: string,
                rowYieldLimit = 0
            ) => {
                const geometry = await readerToastGeometry(page);
                expect(geometry.toast).not.toBeNull();
                expect(geometry.previousLine).not.toBeNull();
                expect(geometry.dialogue).not.toBeNull();
                expect(geometry.readerScroll).not.toBeNull();
                // The persistent menu toggle is z-30 chrome above the tap
                // layer: the z-85 toast must never paint over it, and its
                // full hit target must stay interactive, in every toolbar
                // state at every height.
                expect(
                    boxesIntersect(geometry.toast!, geometry.menu!),
                    `${state} toast paints over the persistent menu at ${height}: ${JSON.stringify({ toast: geometry.toast, menu: geometry.menu })}`
                ).toBe(false);
                expectFullyReachableTarget(
                    geometry.menuTarget,
                    `${state} persistent menu toggle at ${height}`
                );
                expect(
                    boxesIntersect(geometry.toast!, geometry.dialogue!),
                    `${state} toast overlaps the dialogue box at ${height}: ${JSON.stringify(geometry)}`
                ).toBe(false);
                expect(
                    boxesIntersect(geometry.toast!, geometry.readerScroll!),
                    `${state} toast overlaps the passage at ${height}: ${JSON.stringify(geometry)}`
                ).toBe(false);
                expect(
                    geometry.readerScroll!.clientHeight,
                    `passage below 44px floor at ${height}/${state}: ${JSON.stringify(geometry.readerScroll)}`
                ).toBeGreaterThanOrEqual(44);
                // Strict toast→8px gap→row→12px margin→box(242px passage
                // floor) needs 535px below the viewport bottom padding, i.e.
                // a ≥559px viewport at 150% once the toast sits on the menu
                // line. Below that, the row must yield into the toast band
                // by the shortfall while its own hit target stays fully
                // reachable (the toast card is pointer-transparent over it).
                // rowYieldLimit documents the measured minimum yield per
                // envelope; 0 keeps the strict non-intersection contract
                // where the chain does fit.
                const rowOverlapHeight =
                    geometry.toast!.y +
                    geometry.toast!.height -
                    geometry.previousLine!.y;
                if (rowOverlapHeight > 0) {
                    expect(
                        rowOverlapHeight,
                        `${state} toast covers more than the documented row yield at ${height}: ${rowOverlapHeight}px of ${JSON.stringify({ toast: geometry.toast, previousLine: geometry.previousLine })}`
                    ).toBeLessThanOrEqual(rowYieldLimit);
                } else {
                    expect(
                        boxesIntersect(geometry.toast!, geometry.previousLine!),
                        `${state} toast obscures the previous-line control at ${height}: ${JSON.stringify(geometry)}`
                    ).toBe(false);
                }
                expectFullyReachableTarget(
                    geometry.previousLineTarget,
                    `${state} previous-line control at ${height}`
                );
                // Controls behind the budget cap stay reachable through the
                // existing scroll container (the same contract the toolbar
                // budget test asserts at 550): a clipped control's unscrolled
                // rect can extend below the capped window into the toast band
                // without any rendered pixel being covered, so the no-overlap
                // check applies to each control's on-screen rect.
                for (const control of geometry.controls) {
                    if (!control) continue;
                    // A control fully scrolled out of the capped window has
                    // an empty on-screen rect: nothing renders, so there is
                    // nothing the toast could cover (reachability is owned
                    // by the scrollable-window assert below).
                    if (
                        control.visible.width <= 0 ||
                        control.visible.height <= 0
                    )
                        continue;
                    expect(
                        boxesIntersect(geometry.toast!, control.visible),
                        `${state} toast covers a visible toolbar control at ${height}: ${JSON.stringify({ toast: geometry.toast, control })}`
                    ).toBe(false);
                }
                const clippedControl = geometry.controls.some(
                    control =>
                        control !== null &&
                        (Math.abs(control.width - control.visible.width) > 1 ||
                            Math.abs(control.height - control.visible.height) >
                                1)
                );
                if (clippedControl) {
                    const toolbarWindow = await page
                        .locator('#mobile-reader-toolbar')
                        .evaluate(element => ({
                            clientHeight: element.clientHeight,
                            scrollHeight: element.scrollHeight,
                        }));
                    expect(
                        toolbarWindow.clientHeight,
                        `${state} capped toolbar window below the 44px control floor at ${height}`
                    ).toBeGreaterThanOrEqual(44);
                    expect(
                        toolbarWindow.scrollHeight,
                        `${state} clipped toolbar controls are not scroll-reachable at ${height}`
                    ).toBeGreaterThan(toolbarWindow.clientHeight);
                }
            };

            await settleReactiveLayout(page);
            await assertClearGeometry(600, 'collapsed');
            await page.locator('#mobile-reader-menu-trigger').tap();
            await expect(page.locator('#mobile-reader-toolbar')).toBeVisible();
            await settleReactiveLayout(page);
            await assertClearGeometry(600, 'expanded');

            // Open Reading settings: the focus walk below must cover the
            // panel's controls too, and the panel stays open across the
            // boundary resizes so the capped-window contract holds with the
            // taller scrollHeight as well.
            const settings = page.getByRole('button', {
                name: t.reader.readingSettings,
            });
            await settings.click();
            await expect(settings).toBeFocused();
            await expect(
                page.getByRole('group', { name: t.reader.typingSpeed })
            ).toBeVisible();
            // Every rendered toolbar control must be fully reachable by
            // native focus in each state below: focusing scrolls a control
            // into the (possibly capped) window, and a control taller than
            // the window can never pass — exactly the failure mode the
            // window sizing must be measured against.
            await expectEveryControlFullyReachableByFocus(
                page,
                'expanded at 600'
            );

            // Exactly at the tall/short media boundary and just below it,
            // the same live toast must stay clear (no reload, no new state).
            // At 521 expanded the tall block's 242px passage floor cannot fit
            // below the clamped toast band (toast 123 + 8 gap + row 78 + box
            // 242 = 451px needed below the menu line, 413 exist): the row
            // yields its measured 30px minimum, fully reachable, with the
            // passage floor intact. At 520 the short block's tighter box
            // chrome shrinks the minimum, so the strict row clearance holds.
            await page.setViewportSize({ width: 390, height: 521 });
            await settleReactiveLayout(page);
            await assertClearGeometry(521, 'expanded boundary', 30);
            await expectEveryControlFullyReachableByFocus(
                page,
                'expanded boundary at 521'
            );
            // The Tab pass at the tightest boundary: trusted Tab presses
            // must visit every rendered control in DOM order, each fully
            // exposed after the native focus scroll — the .focus() walk
            // alone cannot prove keyboard reachability (a tabindex="-1"
            // control passes it while being skipped by Tab).
            await expectTabOrderVisitsEveryControl(
                page,
                'expanded boundary at 521'
            );

            // The collapsed state must hold at the boundary too, not only
            // at 600: the same clamp pins the toast to the menu line while
            // the box keeps its floor.
            await page.locator('#mobile-reader-menu-trigger').tap();
            await expect(page.locator('#mobile-reader-toolbar')).toHaveCount(0);
            await settleReactiveLayout(page);
            await assertClearGeometry(521, 'collapsed boundary', 30);

            await page.locator('#mobile-reader-menu-trigger').tap();
            await expect(page.locator('#mobile-reader-toolbar')).toBeVisible();
            await page.setViewportSize({ width: 390, height: 520 });
            await settleReactiveLayout(page);
            await assertClearGeometry(520, 'expanded short side');
            await expectEveryControlFullyReachableByFocus(
                page,
                'expanded short side at 520'
            );

            await page.locator('#mobile-reader-menu-trigger').tap();
            await expect(page.locator('#mobile-reader-toolbar')).toHaveCount(0);
            await settleReactiveLayout(page);
            await assertClearGeometry(520, 'collapsed short side');

            // The shared 520.5px threshold closes the fractional gap:
            // before it, a fractional height between 520 and 521 hit
            // NEITHER media block and the dialogue box kept its unclamped
            // viewport cap, so the clearance contract silently vanished.
            // The browser harness cannot render fractional viewports
            // (setViewportSize and CDP device metrics both require
            // integers), so the closure is proven against the browser's
            // own compiled CSSOM: the tall block's min-height threshold and
            // the short block's max-height threshold must both be 520.5px.
            // (At exactly 520.5 both inclusive ranges match — min-height is
            // >= and max-height is <= — so 520.5 itself is covered by both
            // blocks; the pair still closes the formerly open gap.)
            // Match the dialogue selectors and their clearance declarations
            // directly: page-wide media-query counts would fail on unrelated
            // page CSS and could not prove which rule carries the threshold.
            const dialogueRules = await page.evaluate(() => {
                const found: {
                    kind: 'min' | 'max';
                    threshold: number;
                    landscape: boolean;
                    toastClearance: boolean;
                    plainBox: boolean;
                    declarations: string;
                }[] = [];
                const scan = (rules: CSSRuleList) => {
                    for (const rule of rules) {
                        if (rule instanceof CSSMediaRule) {
                            const text = rule.conditionText ?? '';
                            const min = /min-height:\s*([0-9.]+)px/.exec(
                                text
                            )?.[1];
                            const max = /max-height:\s*([0-9.]+)px/.exec(
                                text
                            )?.[1];
                            if (min !== undefined || max !== undefined) {
                                for (const inner of rule.cssRules) {
                                    if (!(inner instanceof CSSStyleRule))
                                        continue;
                                    // Compiled selectors carry Svelte scope
                                    // classes (.mobile-dialogue-box.svelte-xxx);
                                    // strip them before matching the authored
                                    // selectors.
                                    const selectors = (inner.selectorText ?? '')
                                        .split(',')
                                        .map(part =>
                                            part
                                                .replace(
                                                    /\.svelte-[a-zA-Z0-9]+/g,
                                                    ''
                                                )
                                                .trim()
                                        );
                                    const toastClearance = selectors.includes(
                                        '.mobile-dialogue-box.toast-clearance'
                                    );
                                    const plainBox = selectors.includes(
                                        '.mobile-dialogue-box'
                                    );
                                    if (!toastClearance && !plainBox) continue;
                                    found.push({
                                        kind: min !== undefined ? 'min' : 'max',
                                        threshold: Number(
                                            (min ?? max) as string
                                        ),
                                        landscape:
                                            /orientation:\s*landscape/.test(
                                                text
                                            ),
                                        toastClearance,
                                        plainBox,
                                        declarations:
                                            inner.style.cssText.replace(
                                                /\s+/g,
                                                ''
                                            ),
                                    });
                                }
                                continue;
                            }
                        }
                        const nested = (rule as CSSGroupingRule).cssRules;
                        if (nested) scan(nested);
                    }
                };
                for (const sheet of document.styleSheets) {
                    try {
                        scan(sheet.cssRules);
                    } catch {
                        // cross-origin sheet: not ours, skip
                    }
                }
                return found;
            });
            // The tall clearance rule: exactly one, at min-height 520.5px,
            // carrying BOTH the measured max-height cap and the min-height
            // yield bound to the toast clearance variable.
            const tallClearance = dialogueRules.filter(
                rule =>
                    rule.kind === 'min' &&
                    rule.threshold === 520.5 &&
                    rule.toastClearance
            );
            expect(
                tallClearance,
                `expected exactly one tall .mobile-dialogue-box.toast-clearance rule at min-height 520.5px, got ${JSON.stringify(dialogueRules)}`
            ).toHaveLength(1);
            expect(tallClearance[0].declarations).toContain('max-height:min(');
            expect(tallClearance[0].declarations).toContain(
                'min-height:min(var(--dialogue-clearance-min-height),var(--toast-clearance-height))'
            );
            // The measured cap must actually BIND the clearance variable —
            // a literal px max-height would compile but never track the
            // measured toast position.
            expect(
                tallClearance[0].declarations.match(
                    /max-height:min\(calc\(100dvh-8rem[^,]*,var\(--toast-clearance-height\)\)/
                ),
                `tall max-height does not bind --toast-clearance-height: ${tallClearance[0].declarations}`
            ).not.toBeNull();
            // The short block: exactly one non-landscape rule at max-height
            // 520.5px, and it applies only while the measured toast clearance
            // class is present. No plain `.mobile-dialogue-box` rule may carry
            // that cap: without a toast the ordinary 8rem viewport deduction
            // and passage space stay intact.
            const shortClearance = dialogueRules.filter(
                rule =>
                    rule.kind === 'max' &&
                    rule.threshold === 520.5 &&
                    !rule.landscape &&
                    rule.toastClearance
            );
            expect(
                shortClearance,
                `expected exactly one short .mobile-dialogue-box.toast-clearance rule at max-height 520.5px, got ${JSON.stringify(dialogueRules)}`
            ).toHaveLength(1);
            expect(shortClearance[0].declarations).toContain(
                'min-height:min(var(--dialogue-clearance-min-height),var(--toast-clearance-height))'
            );
            expect(shortClearance[0].declarations).toContain(
                'max-height:var(--toast-clearance-height)'
            );
            expect(shortClearance[0].declarations).toContain('padding:0');
            expect(
                dialogueRules.filter(
                    rule =>
                        rule.kind === 'max' &&
                        rule.threshold === 520.5 &&
                        rule.plainBox &&
                        rule.declarations.includes(
                            'max-height:var(--toast-clearance-height)'
                        )
                ),
                `plain no-toast dialogue box is still capped in short viewports: ${JSON.stringify(dialogueRules)}`
            ).toEqual([]);
        });

        test('phone grouped toast at 390x550/150% expanded keeps the previous-line control reachable within the toolbar budget', async ({
            page,
        }) => {
            // The expanded-toolbar cap budget omits the previous-line control
            // row that the clearance cap reserves. At heights where the
            // uncapped expanded toolbar and the toast leave only the 44px
            // passage floor below the toast line, the control row above the
            // box is forced into the toast, although a budget-capped
            // (scrollable) toolbar would leave room for both. With the toast
            // additionally clamped below the persistent menu toggle, the
            // strict toast→gap→row→box(242px passage floor) chain needs 451px
            // below the menu line but only 442 exist here: the row yields
            // its measured 1px minimum into the toast band while its full
            // 66x66 hit target stays reachable (the toast card is
            // pointer-transparent over it) and the passage floor holds.
            await page.setViewportSize({ width: 390, height: 550 });
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: MYSTERY_BOUNDARY });
            await openReader(page, readerUrl(20, 'act2'));
            await page.addStyleTag({
                content: 'html { font-size: 150% !important; }',
            });
            await awaitNotesSeeded(page);
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            await page.locator('.reader-scroll').tap();
            const toast = page.getByTestId('note-toast');
            await expect(toast).toContainText('2 new notes');
            await page.locator('#mobile-reader-menu-trigger').tap();
            await expect(page.locator('#mobile-reader-toolbar')).toBeVisible();
            await settleReactiveLayout(page);

            const geometry = await readerToastGeometry(page);
            expect(geometry.toast).not.toBeNull();
            expect(geometry.previousLine).not.toBeNull();
            expect(geometry.dialogue).not.toBeNull();
            expect(geometry.readerScroll).not.toBeNull();
            // Menu clearance: the toast never paints the persistent toggle.
            expect(
                boxesIntersect(geometry.toast!, geometry.menu!),
                `expanded toast paints over the persistent menu at 550: ${JSON.stringify({ toast: geometry.toast, menu: geometry.menu })}`
            ).toBe(false);
            expectFullyReachableTarget(
                geometry.menuTarget,
                'persistent menu toggle at 550 expanded'
            );
            // The row may sit at most the documented 2px into the toast band
            // (measured minimum 1px at this envelope) and must stay fully
            // interactive.
            const rowOverlapHeight =
                geometry.toast!.y +
                geometry.toast!.height -
                geometry.previousLine!.y;
            if (rowOverlapHeight > 0) {
                expect(
                    rowOverlapHeight,
                    `expanded toast covers more than the documented row yield at 550: ${rowOverlapHeight}px of ${JSON.stringify({ toast: geometry.toast, previousLine: geometry.previousLine })}`
                ).toBeLessThanOrEqual(2);
            }
            expectFullyReachableTarget(
                geometry.previousLineTarget,
                'previous-line control at 550 expanded'
            );
            expect(
                boxesIntersect(geometry.toast!, geometry.dialogue!),
                `expanded toast overlaps the dialogue box at 550: ${JSON.stringify(geometry)}`
            ).toBe(false);
            expect(
                boxesIntersect(geometry.toast!, geometry.readerScroll!),
                `expanded toast overlaps the passage at 550: ${JSON.stringify(geometry)}`
            ).toBe(false);
            expect(
                geometry.readerScroll!.clientHeight,
                `passage below 44px floor at 550: ${JSON.stringify(geometry.readerScroll)}`
            ).toBeGreaterThanOrEqual(44);
            // Controls behind the budget cap stay reachable through the
            // existing scroll container: every fully visible control is
            // hit-testable, and native Tab focus brings a clipped one fully
            // into the capped window.
            const settings = page.getByRole('button', {
                name: t.reader.readingSettings,
            });
            // Open the Reading settings panel first: the instant-speed
            // choice lives in the expandable section below the leading
            // control row, so with the panel closed the Tab walk never
            // reaches it.
            await settings.click();
            await expect(settings).toBeFocused();
            for (let index = 0; index < 3; index++)
                await page.keyboard.press('Tab');
            const instant = page.getByRole('button', {
                name: t.reader.typingSpeedInstant,
                exact: true,
            });
            await expect(instant).toBeFocused();
            const focusedGeometry = await readerToastGeometry(page);
            const instantTarget =
                focusedGeometry.controls.find(
                    control => control?.label === t.reader.typingSpeedInstant
                ) ?? null;
            expectFullyReachableTarget(
                instantTarget,
                'focused Reading settings choice inside the budget-capped toolbar at 550'
            );
            for (const control of focusedGeometry.controls) {
                if (!control) continue;
                const fullyVisible =
                    Math.abs(control.width - control.visible.width) <= 1 &&
                    Math.abs(control.height - control.visible.height) <= 1;
                if (!fullyVisible) continue;
                expect(
                    boxesIntersect(geometry.toast!, control),
                    `fully visible toolbar control under the toast at 550: ${JSON.stringify({ toast: geometry.toast, control })}`
                ).toBe(false);
            }
        });

        test('phone VN: manual wheel scroll during typing holds until the next line', async ({
            page,
        }) => {
            // The roomy-overflow envelope: a phone VN box with a long
            // bilingual line overflows the dialogue body while speaker + one
            // line still fit, so the per-glyph readability effect used to
            // reset scrollTop to 0 on every glyph tick — undoing the user's
            // manual wheel scroll mid-typing. Suspension must hold the
            // manual position until the next line starts. Fast typing
            // (10ms/glyph) exercises the identical suspension mechanics at
            // a tighter tick rate while keeping the original 30s budget
            // room for the typing-completion assertions below.
            await page.setViewportSize({ width: 360, height: 640 });
            await seedReaderPrefs(page, 'visual', 'fast');
            await page.addInitScript(() => {
                localStorage.setItem('aquila:reader-second-language:v1', 'zh');
            });
            // Act 1 entry 31 is one of the story's longest lines (349
            // chars); entry 30 is an ordinary already-announced line. The
            // reader URL dialogue param is 1-based, so readerUrl(31) opens
            // at index 30 and the tap advances to index 31.
            await seedProgress(page, {
                [STORY_ID]: {
                    sceneId: 'act1',
                    dialogueIndex: 30,
                    visited: ['act1'],
                },
            });
            await openReader(page, readerUrl(31));
            // One neutral touchscreen tap (scene area, no control under
            // it) — exactly one advance to the long line. Mouse clicks are
            // deliberately avoided: on the touch-emulated phone context the
            // mouse path synthesizes extra pointer pairs, and the landing
            // assertion below fails loudly if more than one advance lands.
            await page.evaluate(() => {
                const win = window as unknown as { __scrollSamples: unknown[] };
                win.__scrollSamples = [];
                const body = document.querySelector<HTMLElement>(
                    '[data-testid="visual-dialogue-body"]'
                );
                if (!body) return;
                const started = performance.now();
                const tick = () => {
                    win.__scrollSamples.push({
                        t: Math.round(performance.now() - started),
                        scrollTop: body.scrollTop,
                        isTyping: Boolean(
                            document.querySelector(
                                '[data-testid="visual-typewriter-cursor"]'
                            )
                        ),
                    });
                    if (performance.now() - started < 2500)
                        requestAnimationFrame(tick);
                };
                requestAnimationFrame(tick);
            });
            await page.touchscreen.tap(180, 160);
            const cursor = page.getByTestId('visual-typewriter-cursor').first();
            await expect(cursor).toBeAttached();
            // Defensive landing check: the long line must be the one typing.
            await expect(
                page.locator('.passage-visible .dialogue-text')
            ).toContainText("The man's smile", { timeout: 5_000 });
            const body = page.getByTestId('visual-dialogue-body');
            expect(
                await body.evaluate(el => el.scrollHeight - el.clientHeight),
                'the bilingual passage must overflow before the wheel event'
            ).toBeGreaterThan(0);
            const bodyBox = (await body.boundingBox())!;
            await page.mouse.move(
                bodyBox.x + bodyBox.width / 2,
                bodyBox.y + bodyBox.height / 2
            );
            await page.mouse.wheel(0, 600);
            await page.waitForTimeout(2600);

            const samples = await page.evaluate(
                () =>
                    (
                        window as unknown as {
                            __scrollSamples?: Array<{
                                t: number;
                                scrollTop: number;
                                isTyping: boolean;
                            }>;
                        }
                    ).__scrollSamples ?? []
            );
            expect(
                samples.length,
                'sampler produced no frames'
            ).toBeGreaterThan(10);
            expect(
                samples.some(sample => sample.isTyping),
                'the manual-scroll window finished typing — the typing envelope was not exercised'
            ).toBe(true);
            const firstScrolled = samples.findIndex(
                sample => sample.scrollTop > 0
            );
            expect(
                firstScrolled,
                'the manual wheel scroll never moved the dialogue body'
            ).toBeGreaterThanOrEqual(0);
            const reset = samples.findIndex(
                (sample, index) =>
                    index > firstScrolled &&
                    sample.isTyping &&
                    sample.scrollTop === 0
            );
            expect(
                reset,
                `manual scroll during typing was reset by the reader (sample ${reset} of ${JSON.stringify(samples.slice(firstScrolled, reset + 1))})`
            ).toBe(-1);

            // Typing completes on the SAME line: the held manual offset must
            // survive completion — the follower only re-engages when the
            // NEXT line starts typing, so a completion-time reset to top
            // would silently undo the user's scroll the moment the glyph
            // loop ends (a regression the sampler above cannot see, since
            // it only checks resets while isTyping is true).
            await expect
                .poll(
                    () =>
                        page.evaluate(
                            () =>
                                !document.querySelector(
                                    '[data-testid="visual-typewriter-cursor"]'
                                )
                        ),
                    { timeout: 15_000 }
                )
                .toBe(true);
            const heldOffset = await page.evaluate(() => {
                const body = document.querySelector<HTMLElement>(
                    '[data-testid="visual-dialogue-body"]'
                );
                return body ? body.scrollTop : -1;
            });
            expect(
                heldOffset,
                `the manual scroll offset did not survive typing completion: scrollTop ${heldOffset}`
            ).toBeGreaterThan(0);
            // The translated second-language line of the SAME entry must
            // actually render once typing completes (it mounts only after
            // typing) — text and a real laid-out box, not merely a set
            // preference and an overflowing body.
            const secondLine = page.getByTestId('second-line');
            await expect(secondLine).toContainText('膽小眼鏡男的笑容逐漸凝固');
            const secondRect = (await secondLine.boundingBox())!;
            expect(
                secondRect.width,
                `second-language line rendered without layout: ${JSON.stringify(secondRect)}`
            ).toBeGreaterThan(0);
            expect(secondRect.height).toBeGreaterThan(0);

            // The suspension is per line: the next line start must re-engage
            // the follower (top-first readability), not inherit the stale
            // manual position forever. Typing already completed above, so
            // one neutral tap advances straight to entry 32.
            await page.touchscreen.tap(180, 160); // advance to entry 32
            await expect(cursor).toBeAttached();
            await expect(
                page.locator('.passage-visible .dialogue-text')
            ).toContainText('Must be nice', { timeout: 5_000 });
            const resumed = await page.evaluate(() => {
                const body = document.querySelector<HTMLElement>(
                    '[data-testid="visual-dialogue-body"]'
                );
                const cursor = document.querySelector(
                    '[data-testid="visual-typewriter-cursor"]'
                );
                if (!body || !cursor) return null;
                const bodyRect = body.getBoundingClientRect();
                const cursorRect = cursor.getBoundingClientRect();
                return {
                    scrollTop: body.scrollTop,
                    cursorInViewport:
                        cursorRect.top >= bodyRect.top - 2 &&
                        cursorRect.bottom <= bodyRect.bottom + 2,
                };
            });
            expect(resumed, 'next line missing after advance').not.toBeNull();
            expect(resumed!.cursorInViewport).toBe(true);
        });

        test('phone VN: manual scroll does not stick into the next line after a same-scene history snap', async ({
            page,
        }) => {
            // A user-scrolled overflowing bilingual entry followed by an
            // accepted same-scene history snap must land the new passage at
            // its first visible primary line — proven with text-node rects
            // (never the cursor span) that must be VISIBLE, not merely
            // present. Every accepted history snap applies a NEW dialogue
            // array through the real ReaderManager popstate path, which
            // retypes the landing entry; there is no reachable non-typing
            // snap in the browser (same-scene index changes come only from
            // self-advance, which retypes by definition, or the popstate
            // apply, which always rebuilds the array). With instant typing
            // that retype completes without an animated cursor pass — the
            // non-animated/instant landing — so exactly this is proven: the
            // instant-typing snap, its settled state, and bilingual
            // overflow with the reveal toast live. Instant typing and one
            // wheel scroll replace the old test's two normal-speed
            // typewriter runs and 2.6s real-time sampler, so the original
            // 30s budget holds.
            // The larger phone now fits this whole bilingual passage.
            // Keep an overflowing viewport for the scroll restoration check.
            await page.setViewportSize({ width: 320, height: 568 });
            await seedReaderPrefs(page, 'visual');
            await page.addInitScript(() => {
                localStorage.setItem('aquila:reader-second-language:v1', 'zh');
            });
            await seedProgress(page, {
                [STORY_ID]: {
                    sceneId: 'act2',
                    dialogueIndex: 19,
                    visited: ['act1', 'act2'],
                },
            });
            await openReader(page, readerUrl(20, 'act2'));
            // Act 2 entry 20 is a 207-char line (zh mirror 76 chars), so the
            // bilingual body overflows while the toast from its tunnel-clue
            // reveal is live. Instant typing completes the line without a
            // cursor pass.
            await page.locator('.next-control').tap();
            const toast = page.getByTestId('note-toast');
            await expect(toast).toBeVisible();

            const body = page.locator('[data-testid="visual-dialogue-body"]');
            expect(
                await body.evaluate(
                    element => element.scrollHeight > element.clientHeight
                ),
                'entry 20 must overflow so the manual scroll is exercisable'
            ).toBe(true);
            const bodyBox = (await body.boundingBox())!;
            await page.mouse.move(
                bodyBox.x + bodyBox.width / 2,
                bodyBox.y + bodyBox.height / 2
            );
            await page.mouse.wheel(0, 400);
            await expect
                .poll(() => body.evaluate(element => element.scrollTop))
                .toBeGreaterThan(0);

            // Text-node rect proof: the FIRST rendered primary text line of
            // the landing entry must sit fully inside the scrollport, the
            // passage must be the EXPECTED one (a wrong-entry landing must
            // not pass by visibility alone), and the user scroll offset must
            // not have stuck.
            const expectTopFirst = async (
                label: string,
                expectedFragment: string
            ) => {
                await expect
                    .poll(
                        async () =>
                            (await firstPrimaryLineInViewport(page))?.visible ??
                            null,
                        { timeout: ASYNC_LOAD_TIMEOUT }
                    )
                    .toBe(true);
                const check = await firstPrimaryLineInViewport(page);
                expect(
                    check!.text.includes(expectedFragment),
                    `${label}: the visible first primary line is not the expected passage: ${JSON.stringify(check)}`
                ).toBe(true);
                expect(
                    check!.scrollTop,
                    `${label}: the landing entry did not start at its beginning: ${JSON.stringify(check)}`
                ).toBe(0);
            };

            // Accepted same-scene history snaps: Back restores the current
            // entry (its offset must reset to top-first), Forward lands on
            // another overflowing entry whose beginning must be visible.
            // The scroll above ran with the reveal toast live (bilingual +
            // toast active); a silent navigation seeds the destination view
            // and clears its stale toast by design, so Back must dismiss it.
            // The line-advance replaceState must already have landed before
            // the push, so the Back target is the CURRENT entry.
            await expect(page).toHaveURL(/dialogue=21/);
            await expect(toast).toBeVisible();
            await page.evaluate(() => {
                const destination = new URL(location.href);
                destination.searchParams.set('dialogue', '25');
                history.pushState(history.state, '', destination.toString());
            });
            await page.goBack();
            await expect(page).toHaveURL(/scene=act2/);
            await expect(page).toHaveURL(/dialogue=21/);
            // The silent navigation dismisses the stale toast.
            await expect(toast).toHaveCount(0);
            await expectTopFirst('after Back to entry 20', 'The screen lit up');

            await page.goForward();
            await expect(page).toHaveURL(/dialogue=25/);
            await expectTopFirst(
                'after Forward to entry 24',
                'seriously? My phone'
            );

            // The toast is already gone (dismissed by the first snap); the
            // snaps themselves are silent navigations: with the journal
            // armed, a full Back+Forward round may never attach a toast.
            await armToastJournal(page);
            await page.evaluate(() => {
                const destination = new URL(location.href);
                destination.searchParams.set('dialogue', '21');
                history.pushState(history.state, '', destination.toString());
            });
            await page.goBack();
            await expect(page).toHaveURL(/dialogue=25/);
            await page.goForward();
            await expect(page).toHaveURL(/dialogue=21/);
            await expectNoToastEver(page);
            await expect(page.getByTestId('note-toast')).toHaveCount(0);
        });

        test('phone text: History and Acts sheets suppress the live toast stack', async ({
            page,
        }) => {
            // Only the VN leaf reported overlay state, so a phone text
            // History/Acts sheet left the z-85 toast visible and operable
            // above the z-40/50 scrim/dialog. The sheets must suppress the
            // stack (same mechanism as the VN leaf: visibility-hidden while
            // mounted, original deadline running) and keep it inoperable.
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: NOTE_BOUNDARY });
            await openReader(page, readerUrl(5));
            await awaitNotesSeeded(page);
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            await advancePhoneText(page);
            const toast = page.getByTestId('note-toast');
            await expect(toast).toHaveCount(1);
            // Pin the exact live-region node: re-showing after an early
            // close must not remount (a remount would re-announce).
            await toast.evaluate(element => {
                element.setAttribute('data-e2e-toast-node', 'marked');
            });
            const toastBox = (await toast.boundingBox())!;

            const openSheet = async (
                buttonName: string,
                dialogName: string
            ) => {
                await page.locator('#mobile-reader-menu-trigger').tap();
                await expect(
                    page.locator('#mobile-reader-toolbar')
                ).toBeVisible();
                await page.getByRole('button', { name: buttonName }).tap();
                const dialog = page.getByRole('dialog', { name: dialogName });
                await expect(dialog).toBeVisible();
                return dialog;
            };
            const assertSuppressed = async (sheet: string) => {
                // Nothing may render or hit-test above the sheet.
                await expect(toast).toBeHidden();
                const probe = await page.evaluate(
                    ({ x, y }) => {
                        const hit = document.elementFromPoint(x, y);
                        return {
                            inToast: Boolean(
                                hit?.closest('[data-testid="note-toast"]')
                            ),
                        };
                    },
                    {
                        x: toastBox.x + toastBox.width / 2,
                        y: toastBox.y + toastBox.height / 2,
                    }
                );
                expect(
                    probe.inToast,
                    `${sheet}: a toast control is still hit-tested above the open sheet`
                ).toBe(false);
                // Keyboard: Tab cycling from inside the sheet stays inside.
                await page.keyboard.press('Tab');
                await page.keyboard.press('Tab');
                const keyboardProbe = await page.evaluate(() => ({
                    inToast: Boolean(
                        document.activeElement?.closest(
                            '[data-testid="note-toast"]'
                        )
                    ),
                    inDialog: Boolean(
                        document.activeElement?.closest('[role="dialog"]')
                    ),
                }));
                expect(
                    keyboardProbe.inToast,
                    `${sheet}: focus escaped to a toast control`
                ).toBe(false);
                expect(
                    keyboardProbe.inDialog,
                    `${sheet}: focus left the open sheet`
                ).toBe(true);
            };

            const history = await openSheet(
                t.reader.openHistory,
                t.reader.historyTitle
            );
            await assertSuppressed('History');
            await page.keyboard.press('Escape');
            await expect(history).toHaveCount(0);
            // Early close restores the SAME live node (no re-announce).
            await expect(toast).toBeVisible();
            await expect(toast).toHaveAttribute(
                'data-e2e-toast-node',
                'marked'
            );

            const acts = await openSheet(
                t.reader.openActsPanel,
                t.reader.actPanel
            );
            await assertSuppressed('Acts');
            await page.keyboard.press('Escape');
            await expect(acts).toHaveCount(0);
            await expect(toast).toBeVisible();

            // The original deadline ran through both suppression windows:
            // 3999ms past the reveal it is still live, 1ms later it is not.
            await page.clock.runFor(3999);
            await expect(toast).toBeVisible();
            await page.clock.runFor(1);
            await expect(toast).toHaveCount(0);
            await expect(
                page
                    .locator('#mobile-reader-menu-trigger')
                    .locator('[data-testid="mobile-notes-dot"]')
            ).toBeVisible();
        });

        test('phone text: crossing to desktop with a sheet open unsticks the suppressed toast', async ({
            page,
        }) => {
            // Only the mobile leaf reports leaf-overlay state, and before
            // this wave it never reported overlay=false on unmount: opening
            // a History/Acts sheet and then crossing the 1023px breakpoint
            // unmounted the sheet with the leaf but left the shell's overlay
            // state stuck — the toast stayed visibility-hidden and the
            // desktop Notes/Settings triggers stayed disabled. The teardown
            // must reset the overlay state, and the toast's original
            // deadline must survive the leaf swap unchanged.
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: NOTE_BOUNDARY });
            await openReader(page, readerUrl(5));
            await awaitNotesSeeded(page);
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            await advancePhoneText(page);
            const toast = page.getByTestId('note-toast');
            await expect(toast).toHaveCount(1);
            await toast.evaluate(element => {
                element.setAttribute('data-e2e-toast-node', 'marked');
            });

            await page.locator('#mobile-reader-menu-trigger').tap();
            await expect(page.locator('#mobile-reader-toolbar')).toBeVisible();
            await page
                .getByRole('button', { name: t.reader.openHistory })
                .tap();
            const dialog = page.getByRole('dialog', {
                name: t.reader.historyTitle,
            });
            await expect(dialog).toBeVisible();
            await expect(toast).toBeHidden();

            // Cross the breakpoint: the mobile leaf (and its sheet) unmount.
            await page.setViewportSize({ width: 1280, height: 800 });
            await expect(dialog).toHaveCount(0);
            await expect(toast).toBeVisible();
            await expect(toast).toHaveAttribute(
                'data-e2e-toast-node',
                'marked'
            );
            const notes = page.locator('#reader-notes-trigger');
            const settings = page.locator('#reader-settings-trigger');
            await expect(notes).toBeEnabled();
            await expect(settings).toBeEnabled();
            await notes.focus();
            await expect(notes).toBeFocused();
            // The toast stack is pointer-events-none by design except its
            // action buttons ("pointer interaction is scoped to View/close;
            // reading remains nonblocking"), so the hit-test targets the
            // View button, not the card body.
            const hit = await page.evaluate(() => {
                const view = [
                    ...document.querySelectorAll(
                        '[data-testid="note-toast"] button'
                    ),
                ].find(button => button.textContent?.trim() === 'View');
                if (!view) return false;
                const rect = view.getBoundingClientRect();
                const at = document.elementFromPoint(
                    rect.x + rect.width / 2,
                    rect.y + rect.height / 2
                );
                return Boolean(at && view.contains(at));
            });
            expect(hit, 'restored toast View action is not hit-testable').toBe(
                true
            );

            // The original deadline ran unchanged across the leaf swap.
            await page.clock.runFor(3999);
            await expect(toast).toBeVisible();
            await page.clock.runFor(1);
            await expect(toast).toHaveCount(0);
            await expect(
                page
                    .locator('#reader-notes-trigger')
                    .locator('[data-testid="reader-notes-dot"]')
            ).toBeVisible();
        });

        test('phone text: the 4s deadline runs while History and Acts sheets are actually open', async ({
            page,
        }) => {
            // Coverage hardening for the sheet-suppression contract: the
            // committed test above closes both sheets BEFORE advancing the
            // clock, so a paused or restarted timer would pass it. This test
            // advances real portions of the lifetime while each sheet is
            // actually open, crosses the 3999/4000ms boundary under the
            // Acts sheet, and proves no resurrection after closing.
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: NOTE_BOUNDARY });
            await openReader(page, readerUrl(5));
            await awaitNotesSeeded(page);
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            await advancePhoneText(page);
            const toast = page.getByTestId('note-toast');
            await expect(toast).toHaveCount(1);
            await toast.evaluate(element => {
                element.setAttribute('data-e2e-toast-node', 'marked');
            });

            const openSheet = async (
                buttonName: string,
                dialogName: string
            ) => {
                await page.locator('#mobile-reader-menu-trigger').tap();
                await expect(
                    page.locator('#mobile-reader-toolbar')
                ).toBeVisible();
                await page.getByRole('button', { name: buttonName }).tap();
                const dialog = page.getByRole('dialog', { name: dialogName });
                await expect(dialog).toBeVisible();
                return dialog;
            };
            const assertSheetOwnsScreen = async () => {
                await expect(toast).toBeHidden();
                const probe = await page.evaluate(() => {
                    const toastElement = document.querySelector(
                        '[data-testid="note-toast"]'
                    );
                    if (!toastElement)
                        return {
                            mounted: false,
                            isMarked: false,
                            viewPresent: false,
                            dismissPresent: false,
                            inToast: false,
                        };
                    // Hit-test the toast's OWN action buttons: only they are
                    // pointer-events-auto (the card is transparent to
                    // pointers), so their centers are the only points where
                    // a real interception could happen — a card-center probe
                    // reports the element underneath either way. BOTH
                    // actions must exist on the MARKED toast node: a
                    // replacement toast or a half-rendered card must not
                    // satisfy the probe.
                    const hitAt = (action: Element) => {
                        const rect = action.getBoundingClientRect();
                        const hit = document.elementFromPoint(
                            rect.x + rect.width / 2,
                            rect.y + rect.height / 2
                        );
                        return Boolean(hit && toastElement.contains(hit));
                    };
                    const view = toastElement.querySelector('.toast-view');
                    const dismiss =
                        toastElement.querySelector('.toast-dismiss');
                    return {
                        mounted: true,
                        isMarked:
                            toastElement.getAttribute('data-e2e-toast-node') ===
                            'marked',
                        viewPresent: view !== null,
                        dismissPresent: dismiss !== null,
                        inToast: Boolean(
                            (view && hitAt(view)) || (dismiss && hitAt(dismiss))
                        ),
                    };
                });
                expect(
                    probe.mounted,
                    'the toast must stay mounted under the sheet: its original deadline keeps running there'
                ).toBe(true);
                expect(
                    probe.isMarked,
                    'the mounted toast is not the marked node — a replacement toast must not satisfy the probe'
                ).toBe(true);
                expect(
                    probe.viewPresent && probe.dismissPresent,
                    'both .toast-view and .toast-dismiss must exist on the marked toast for the pointer probe to mean anything'
                ).toBe(true);
                expect(
                    probe.inToast,
                    'a toast control is still hit-tested above the open sheet'
                ).toBe(false);
                await page.keyboard.press('Tab');
                const keyboardProbe = await page.evaluate(() => ({
                    inToast: Boolean(
                        document.activeElement?.closest(
                            '[data-testid="note-toast"]'
                        )
                    ),
                    inDialog: Boolean(
                        document.activeElement?.closest('[role="dialog"]')
                    ),
                }));
                expect(
                    keyboardProbe.inToast,
                    'focus escaped to a toast control'
                ).toBe(false);
                expect(
                    keyboardProbe.inDialog,
                    'focus left the open sheet'
                ).toBe(true);
            };

            const history = await openSheet(
                t.reader.openHistory,
                t.reader.historyTitle
            );
            await assertSheetOwnsScreen();
            // Consume half the lifetime while History is actually open.
            await page.clock.runFor(2_000);
            await page.keyboard.press('Escape');
            await expect(history).toHaveCount(0);
            await expect(toast).toBeVisible();
            await expect(toast).toHaveAttribute(
                'data-e2e-toast-node',
                'marked'
            );

            const acts = await openSheet(
                t.reader.openActsPanel,
                t.reader.actPanel
            );
            await assertSheetOwnsScreen();
            // 2000 + 1999 = 3999ms: still live, still hidden-but-mounted.
            await page.clock.runFor(1_999);
            await expect(toast).toHaveCount(1);
            await expect(toast).toBeHidden();
            // The deadline crosses while the Acts sheet is open: the node
            // unmounts under the sheet and must never resurrect after it
            // closes.
            await page.clock.runFor(1);
            await expect(toast).toHaveCount(0);
            await page.keyboard.press('Escape');
            await expect(acts).toHaveCount(0);
            await expect(toast).toHaveCount(0);
            await expect(
                page
                    .locator('#mobile-reader-menu-trigger')
                    .locator('[data-testid="mobile-notes-dot"]')
            ).toBeVisible();
        });

        test('expanded grouped toast fallback stays clear at 568x320/125% through replacement', async ({
            page,
        }) => {
            await page.setViewportSize({ width: 568, height: 320 });
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: MYSTERY_BOUNDARY });
            await openReader(page, readerUrl(20, 'act2'));
            await page.addStyleTag({
                content: 'html { font-size: 125% !important; }',
            });
            await awaitNotesSeeded(page);
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            await advancePhoneText(page);
            await expect(page.getByTestId('note-toast')).toContainText(
                '2 new notes'
            );
            await page.getByTestId('note-toast').evaluate(element => {
                element.setAttribute('data-round3-initial-toast', 'true');
            });
            await page.locator('#mobile-reader-menu-trigger').tap();
            const toolbar = page.locator('#mobile-reader-toolbar');
            await expect(toolbar).toBeVisible();

            await assertToastReadable(page, '568x320 expanded initial toast');
            const settings = page.getByRole('button', {
                name: t.reader.readingSettings,
            });
            const positionBeforeSettings = await savedPosition(page);
            await settings.tap();
            await expect(settings).toHaveAttribute('aria-expanded', 'true');
            await expect(
                page.getByRole('group', { name: t.reader.typingSpeed })
            ).toBeVisible();
            await expect(
                page.getByRole('group', { name: t.reader.secondLanguage })
            ).toBeVisible();
            await assertToastReadable(
                page,
                '568x320 expanded toast with Reading settings'
            );

            // Wheel-scroll the toolbar and KEEP it scrolled: the cap and the
            // layout contract must not depend on the scroll offset being 0.
            const toolbarBox = (await toolbar.boundingBox())!;
            await page.mouse.move(
                toolbarBox.x + toolbarBox.width - 24,
                toolbarBox.y + toolbarBox.height - 4
            );
            await page.mouse.wheel(0, 120);
            await expect
                .poll(() => toolbar.evaluate(element => element.scrollTop))
                .toBeGreaterThan(0);
            await assertToastReadable(
                page,
                '568x320 expanded toast with scrolled toolbar',
                true
            );

            const passage = page.locator('.reader-scroll');
            await passage.evaluate(element => {
                element.scrollTop = 0;
            });
            const passageBox = (await passage.boundingBox())!;
            await page.mouse.move(
                passageBox.x + passageBox.width / 2,
                passageBox.y + passageBox.height / 2
            );
            await page.mouse.wheel(0, 120);
            await expect
                .poll(() => passage.evaluate(element => element.scrollTop))
                .toBeGreaterThan(0);

            // Native keyboard focus (real Tab keys, no scrollIntoView) is what
            // scrolls the capped toolbar; measure whatever the browser
            // actually exposes after the native focus scroll.
            await settings.focus();
            for (let index = 0; index < 3; index++)
                await page.keyboard.press('Tab');
            const instant = page.getByRole('button', {
                name: t.reader.typingSpeedInstant,
                exact: true,
            });
            await expect(instant).toBeFocused();
            const firstSettingsScrollTop = await toolbar.evaluate(
                element => element.scrollTop
            );
            expect(firstSettingsScrollTop).toBeGreaterThan(0);
            let settingsGeometry = await readerToastGeometry(page);
            const instantTarget =
                settingsGeometry.controls.find(
                    control => control?.label === t.reader.typingSpeedInstant
                ) ?? null;
            expectFullyReachableTarget(
                instantTarget,
                'first Reading settings choice'
            );
            expect(settingsGeometry.menuTarget).not.toBeNull();
            if (instantTarget && settingsGeometry.menuTarget) {
                expect(
                    boxesIntersect(
                        settingsGeometry.menuTarget.visible,
                        instantTarget.visible
                    )
                ).toBe(false);
            }

            const japanese = page.getByRole('button', {
                name: t.languages.japanese,
                exact: true,
            });
            for (let index = 0; index < 5; index++)
                await page.keyboard.press('Tab');
            await expect(japanese).toBeFocused();
            const lastSettingsScrollTop = await toolbar.evaluate(
                element => element.scrollTop
            );
            expect(lastSettingsScrollTop).toBeGreaterThan(
                firstSettingsScrollTop
            );
            settingsGeometry = await readerToastGeometry(page);
            const japaneseTarget =
                settingsGeometry.controls.find(
                    control => control?.label === t.languages.japanese
                ) ?? null;
            expectFullyReachableTarget(
                japaneseTarget,
                'last Reading settings choice'
            );
            if (japaneseTarget && settingsGeometry.menuTarget) {
                expect(
                    boxesIntersect(
                        settingsGeometry.menuTarget.visible,
                        japaneseTarget.visible
                    )
                ).toBe(false);
            }
            await expect(settings).toHaveAttribute('aria-expanded', 'true');
            expect(await savedPosition(page)).toEqual(positionBeforeSettings);

            // Resize/reflow while the toolbar stays scrolled (native keyboard
            // focus scrolling put it at lastSettingsScrollTop > 0): the cap
            // must be measured in unscrolled coordinates so it stays stable,
            // nonnegative, and the focused target keeps its bounds.
            await page.setViewportSize({ width: 568, height: 336 });
            await expect(japanese).toBeFocused();
            await expect(toolbar).toBeVisible();
            await expect(settings).toHaveAttribute('aria-expanded', 'true');
            const maxHeightAfterResize = await toolbar.evaluate(element => {
                const match = element
                    .getAttribute('style')
                    ?.match(/max-height:\s*(-?[\d.]+)px/);
                return match ? Number.parseFloat(match[1]) : null;
            });
            expect(
                maxHeightAfterResize,
                `resize while scrolled must keep a valid nonnegative cap (got ${String(maxHeightAfterResize)})`
            ).not.toBeNull();
            expect(maxHeightAfterResize!).toBeGreaterThanOrEqual(0);
            const toolbarHeightAfterResize = await toolbar.evaluate(
                element => element.getBoundingClientRect().height
            );
            expect(
                toolbarHeightAfterResize,
                `toolbar re-expanded after scrolled resize (${toolbarHeightAfterResize}px)`
            ).toBeLessThanOrEqual(58);
            // The scrolled state itself must survive the resize: a corrupted
            // cap invalidates max-height, re-expands the toolbar, and clamps
            // the scroll offset away.
            await expect
                .poll(() => toolbar.evaluate(element => element.scrollTop))
                .toBeGreaterThan(0);
            settingsGeometry = await readerToastGeometry(page);
            const japaneseAfterResize =
                settingsGeometry.controls.find(
                    control => control?.label === t.languages.japanese
                ) ?? null;
            expectFullyReachableTarget(
                japaneseAfterResize,
                'last Reading settings choice after scrolled resize'
            );
            await assertToastReadable(
                page,
                '568x336 scrolled settings after resize',
                true
            );
            // Native keyboard focus scrolling must still work in the
            // post-resize scrolled toolbar: Shift+Tab back one control, and
            // the browser itself brings it fully into view.
            await page.keyboard.press('Shift+Tab');
            const refocusedLabel = await page.evaluate(() => {
                const active = document.activeElement as HTMLElement | null;
                return (
                    active?.getAttribute('aria-label') ??
                    active?.textContent?.trim() ??
                    ''
                );
            });
            expect(refocusedLabel).not.toBe('');
            settingsGeometry = await readerToastGeometry(page);
            const refocusedTarget =
                settingsGeometry.controls.find(
                    control => control?.label === refocusedLabel
                ) ?? null;
            expectFullyReachableTarget(
                refocusedTarget,
                'shift-tab refocused settings choice after scrolled resize'
            );
            await page.setViewportSize({ width: 568, height: 320 });
            await assertToastReadable(
                page,
                '568x320 scrolled settings after resize back',
                true
            );
            expect(
                await toolbar.evaluate(
                    element => element.getBoundingClientRect().height
                )
            ).toBeLessThanOrEqual(58);

            // Closing Reading settings must recalculate the cap immediately
            // (toast still active): the stale max-height would keep clipping
            // the progress strip even though the toolbar now fits.
            await settings.tap();
            await expect(settings).toHaveAttribute('aria-expanded', 'false');
            const styleAfterClose = (await toolbar.getAttribute('style')) ?? '';
            expect(
                styleAfterClose,
                `closing settings must release the stale cap (style: ${String(styleAfterClose)})`
            ).not.toContain('max-height');
            await expect
                .poll(() =>
                    toolbar.evaluate(
                        element => element.scrollHeight - element.clientHeight
                    )
                )
                .toBeLessThanOrEqual(1);
            expect(
                await toolbar.evaluate(element => {
                    const strip = element.lastElementChild;
                    if (!strip) return false;
                    return (
                        strip.getBoundingClientRect().bottom <=
                        element.getBoundingClientRect().bottom + 0.5
                    );
                }),
                'progress strip must be fully visible after the cap releases'
            ).toBe(true);
            await assertToastReadable(
                page,
                '568x320 expanded toast after closing Reading settings (toast active)'
            );
            expect(await savedPosition(page)).toEqual(positionBeforeSettings);

            // Re-expand Reading settings while the same toast is still
            // active: the cap must re-engage immediately, not wait for
            // expiry, and release again cleanly.
            await settings.tap();
            await expect(settings).toHaveAttribute('aria-expanded', 'true');
            await expect
                .poll(() =>
                    toolbar.evaluate(
                        element => element.getAttribute('style') ?? ''
                    )
                )
                .toContain('max-height');
            await assertToastReadable(
                page,
                '568x320 settings re-expanded with toast active',
                true
            );

            // Replacement: a tap-advance inherently closes the toolbar (tap
            // with chrome visible dismisses chrome by design), so assert that
            // inherent path, then reopen the menu — the Reading settings
            // state survives the replacement (same-scene advances), and the
            // toolbar stays mounted across the replacement toast and its
            // expiry where the user can do so. With the toolbar, toast and
            // 44px passage floor all mounted, the passage text covers the
            // tap overlay's center; tapping the text itself is the designed
            // advance path (its onclick forwards to advance()).
            await page.locator('.reader-scroll').tap();
            await expect(toolbar).toHaveCount(0);
            for (let index = 0; index < 50; index++) {
                const isInitialToast = await page
                    .getByTestId('note-toast')
                    .getAttribute('data-round3-initial-toast');
                if (isInitialToast !== 'true') break;
                await advancePhoneText(page);
            }
            await expect(page.getByTestId('note-toast')).not.toHaveAttribute(
                'data-round3-initial-toast',
                'true'
            );
            await expect(page.getByTestId('note-toast')).not.toContainText(
                '2 new notes'
            );
            await page.locator('#mobile-reader-menu-trigger').tap();
            await expect(toolbar).toBeVisible();
            await expect(settings).toHaveAttribute('aria-expanded', 'true');
            await assertToastReadable(
                page,
                '568x320 expanded replacement toast with Reading settings',
                true
            );

            // Toast expiry with the toolbar and settings still mounted: the
            // cap must release and the uncapped toolbar return naturally.
            await page.clock.runFor(4000);
            await expect(page.getByTestId('note-toast')).toHaveCount(0);
            await expect(toolbar).toHaveCount(1);
            await expect(settings).toHaveAttribute('aria-expanded', 'true');
            expect((await toolbar.getAttribute('style')) ?? '').not.toContain(
                'max-height'
            );
            await expect(page.locator('.mobile-dialogue-box')).not.toHaveClass(
                /toast-clearance/
            );
            await expect
                .poll(() =>
                    page
                        .locator('.reader-scroll')
                        .evaluate(element => element.clientHeight)
                )
                .toBeGreaterThanOrEqual(44);

            await page.locator('#mobile-reader-menu-trigger').tap();
            await expect(toolbar).toHaveCount(0);
            expect(
                await page
                    .locator('.reader-scroll')
                    .evaluate(element => element.clientHeight)
            ).toBeGreaterThanOrEqual(44);
        });

        test('wrapped toolbar row at 430x320/150% respects the measured toast budget', async ({
            page,
        }) => {
            await page.setViewportSize({ width: 430, height: 320 });
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: MYSTERY_BOUNDARY });
            await openReader(page, readerUrl(20, 'act2'));
            await page.addStyleTag({
                content: 'html { font-size: 150% !important; }',
            });
            await awaitNotesSeeded(page);
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            await advancePhoneText(page);
            await expect(page.getByTestId('note-toast')).toContainText(
                '2 new notes'
            );
            await page.locator('#mobile-reader-menu-trigger').tap();
            const toolbar = page.locator('#mobile-reader-toolbar');
            await expect(toolbar).toBeVisible();

            // Prove the wrapped-row state: at 430px width and the 4rem
            // leading inset, seven 44px controls cannot fit on one line.
            const rowHeight = await toolbar.evaluate(
                element =>
                    element.firstElementChild?.getBoundingClientRect().height ??
                    0
            );
            expect(
                rowHeight,
                `expected a wrapped toolbar row at 430x320/150%, got ${rowHeight}px`
            ).toBeGreaterThan(60);

            const settings = page.getByRole('button', {
                name: t.reader.readingSettings,
            });
            const positionBeforeSettings = await savedPosition(page);
            await settings.tap();
            await expect(settings).toHaveAttribute('aria-expanded', 'true');
            await expect(
                page.getByRole('group', { name: t.reader.typingSpeed })
            ).toBeVisible();

            // The cap must respect the measured budget: capping at the
            // wrapped row height (taller than the budget) squeezes the
            // passage below 44px.
            const toolbarHeight = await toolbar.evaluate(
                element => element.getBoundingClientRect().height
            );
            expect(
                toolbarHeight,
                `cap must be bounded by the budget, not the wrapped row (${toolbarHeight}px >= row ${rowHeight}px)`
            ).toBeLessThan(rowHeight);
            // The headline now wraps instead of ellipsizing (plan: no
            // clipped text), so the full readability contract — including
            // the headline — is asserted at this envelope too.
            await assertToastReadable(
                page,
                '430x320/150% settings open with wrapped capped toolbar',
                true
            );

            // Controls stay reachable through the existing scroll container:
            // native Tab focus and wheel scrolling must each bring a full
            // 44px target into the budget-sized window.
            await settings.focus();
            for (let index = 0; index < 3; index++)
                await page.keyboard.press('Tab');
            const instant = page.getByRole('button', {
                name: t.reader.typingSpeedInstant,
                exact: true,
            });
            await expect(instant).toBeFocused();
            // Pin the exact DOM node: a locator's toBeFocused re-resolves
            // each time, so only a node marker proves the SAME control
            // stays focused through scroll→resize→expiry.
            await page.evaluate(() => {
                document.activeElement?.setAttribute(
                    'data-e2e-focus-node',
                    'instant-control'
                );
            });
            const focusedNodeIsSame = () =>
                page.evaluate(
                    () =>
                        document.activeElement?.getAttribute(
                            'data-e2e-focus-node'
                        ) === 'instant-control'
                );
            const geometryAfterTab = await readerToastGeometry(page);
            const instantTarget =
                geometryAfterTab.controls.find(
                    control => control?.label === t.reader.typingSpeedInstant
                ) ?? null;
            expectFullyReachableTarget(
                instantTarget,
                'first Reading settings choice inside budget-capped toolbar'
            );
            const toolbarBox = (await toolbar.boundingBox())!;
            await page.mouse.move(
                toolbarBox.x + toolbarBox.width - 24,
                toolbarBox.y + toolbarBox.height - 4
            );
            await page.mouse.wheel(0, 1000);
            await expect
                .poll(() => toolbar.evaluate(element => element.scrollTop))
                .toBeGreaterThan(0);
            const scrolledGeometry = await readerToastGeometry(page);
            // The budget-sized window must still expose at least one full
            // 44px target, and every fully visible control must be
            // hit-testable through the existing scroll container.
            expect(
                await toolbar.evaluate(element => element.clientHeight)
            ).toBeGreaterThanOrEqual(44);
            const fullyVisible = scrolledGeometry.controls.filter(
                (control): control is NonNullable<typeof control> =>
                    Boolean(control) &&
                    Math.abs(control!.width - control!.visible.width) <= 1 &&
                    Math.abs(control!.height - control!.visible.height) <= 1
            );
            expect(
                fullyVisible.length,
                'budget-capped window must expose at least one full target after scrolling'
            ).toBeGreaterThan(0);
            for (const control of fullyVisible)
                expectFullyReachableTarget(
                    control,
                    `scrolled fully-visible control ${control.label}`
                );
            expect(await savedPosition(page)).toEqual(positionBeforeSettings);

            // One continuously mounted toolbar: a within-breakpoint resize
            // while scrolled and capped must re-measure the budget, keep at
            // least one full 44px window target and keep the focused
            // control reachable — only then may the toast expire.
            await page.setViewportSize({ width: 500, height: 320 });
            await expect
                .poll(() =>
                    toolbar.evaluate(
                        element => element.getBoundingClientRect().height
                    )
                )
                .toBeGreaterThan(44);
            await expect(page.locator('#mobile-reader-toolbar')).toBeVisible();
            // The SAME native-focused control (not merely another target)
            // must survive the within-breakpoint resize and stay fully
            // reachable through the re-measured budget window. The budget
            // converges through a few observer hops after the resize, so
            // settle the reactive layout before judging reachability.
            await settleReactiveLayout(page);
            await expect(instant, 'focus survives the resize').toBeFocused();
            expect(
                await focusedNodeIsSame(),
                'the resize moved focus to a DIFFERENT control (node identity lost)'
            ).toBe(true);
            const resizedGeometry = await readerToastGeometry(page);
            const resizedInstant =
                resizedGeometry.controls.find(
                    control => control?.label === t.reader.typingSpeedInstant
                ) ?? null;
            expectFullyReachableTarget(
                resizedInstant,
                'same focused control after resize'
            );
            const resizedFullyVisible = resizedGeometry.controls.filter(
                (control): control is NonNullable<typeof control> =>
                    Boolean(control) &&
                    Math.abs(control!.width - control!.visible.width) <= 1 &&
                    Math.abs(control!.height - control!.visible.height) <= 1
            );
            expect(
                resizedFullyVisible.length,
                'resized budget window must still expose a full target'
            ).toBeGreaterThan(0);
            for (const control of resizedFullyVisible)
                expectFullyReachableTarget(
                    control,
                    `resized fully-visible control ${control.label}`
                );

            // Cap lifecycle: expiry with the toolbar still mounted releases
            // the cap and restores the uncapped layout.
            await page.clock.runFor(4000);
            await expect(page.getByTestId('note-toast')).toHaveCount(0);
            await expect(toolbar).toHaveCount(1);
            expect((await toolbar.getAttribute('style')) ?? '').not.toContain(
                'max-height'
            );
            await expect(page.locator('.mobile-dialogue-box')).not.toHaveClass(
                /toast-clearance/
            );
            // The scrolled focused control must still be the focused one and
            // fully reachable after the toast expiry releases the cap (the
            // uncapped relayout also converges through observer hops).
            await settleReactiveLayout(page);
            await expect(
                instant,
                'focus survives the toast expiry'
            ).toBeFocused();
            expect(
                await focusedNodeIsSame(),
                'the toast expiry moved focus to a DIFFERENT control (node identity lost)'
            ).toBe(true);
            // The manually scrolled control window must not reset to the
            // top when the expiry releases the cap (normal typing cannot
            // reach here: a tap-advance closes the toolbar by design).
            await expect
                .poll(() => toolbar.evaluate(element => element.scrollTop))
                .toBeGreaterThan(0);
            const expiryGeometry = await readerToastGeometry(page);
            const expiryInstant =
                expiryGeometry.controls.find(
                    control => control?.label === t.reader.typingSpeedInstant
                ) ?? null;
            expectFullyReachableTarget(
                expiryInstant,
                'same focused control after expiry'
            );
            await expect
                .poll(() =>
                    page
                        .locator('.reader-scroll')
                        .evaluate(element => element.clientHeight)
                )
                .toBeGreaterThanOrEqual(44);
        });

        test('430x270/150% keeps the 44px passage floor and reachable controls while the toast yields', async ({
            page,
        }) => {
            // Physically unsupported envelope (measured in a real browser
            // 2026-11-27): expanded toolbar (44px window) + toast (87px) +
            // minimum dialogue (44px passage + chrome) exceed the 270px
            // viewport, so the toast rides 5px into the dialogue box's top
            // padding while reading and controls stay intact. The menu
            // trigger remains the escape route to collapse the chrome.
            await page.setViewportSize({ width: 430, height: 270 });
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: MYSTERY_BOUNDARY });
            await openReader(page, readerUrl(20, 'act2'));
            await page.addStyleTag({
                content: 'html { font-size: 150% !important; }',
            });
            await awaitNotesSeeded(page);
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            await advancePhoneText(page);
            const toast = page.getByTestId('note-toast');
            await expect(toast).toHaveCount(1);
            await expect(toast).toContainText('2 new notes');
            await page.locator('#mobile-reader-menu-trigger').tap();
            const toolbar = page.locator('#mobile-reader-toolbar');
            await expect(toolbar).toBeVisible();

            // The measured clearance converges through a few observer hops;
            // poll for the settled reading surface instead of one-shot reads.
            await expect
                .poll(
                    () =>
                        page
                            .locator('.reader-scroll')
                            .evaluate(element => element.clientHeight),
                    { timeout: 5_000 }
                )
                .toBeGreaterThanOrEqual(44);

            // The reading surface keeps its 44px window; the toolbar stays a
            // 44px scrollable control window even though the raw budget is
            // smaller, and the trigger is never covered.
            const geometry = await readerToastGeometry(page);
            expect(
                geometry.readerScroll.clientHeight,
                `passage window ${JSON.stringify(geometry.readerScroll)}`
            ).toBeGreaterThanOrEqual(44);
            expect(
                await toolbar.evaluate(
                    element => element.getBoundingClientRect().height
                )
            ).toBeGreaterThanOrEqual(44);
            const toastBox = (await toast.boundingBox())!;
            const triggerBox = (await page
                .locator('#mobile-reader-menu-trigger')
                .boundingBox())!;
            expect(
                boxesIntersect(toastBox, triggerBox),
                'toast must not cover the menu trigger'
            ).toBe(false);
            for (const action of geometry.toastActions)
                expectFullyReachableTarget(action, '430x270 toast action');
            // Expanded: the toast may overlap only the box's top chrome,
            // never the passage window itself. (Collapsed, the fixed-anchor
            // toast unavoidably rides a few px onto the 44px window at this
            // envelope — the documented physically-unsupported tradeoff.)
            expect(toastBox.y + toastBox.height).toBeLessThanOrEqual(
                geometry.readerScroll.y + 2
            );

            // Collapse escape: with the menu collapsed the toast-active
            // clearance keeps the 44px window. After expiry the clearance
            // releases and the passage returns to the toast-less baseline
            // layout — itself squeezed at this extreme envelope (rem-scaled
            // caps exceed the 270px viewport), which predates the toast
            // feature and is out of scope here.
            await page.locator('#mobile-reader-menu-trigger').tap();
            await expect(toolbar).toHaveCount(0);
            await expect
                .poll(() =>
                    page
                        .locator('.reader-scroll')
                        .evaluate(element => element.clientHeight)
                )
                .toBeGreaterThanOrEqual(44);
            await page.clock.runFor(4000);
            await expect(toast).toHaveCount(0);
        });

        test('landscape toast beside the menu keeps the anchored toolbar cap across the 640x320→640x266 resize', async ({
            page,
        }) => {
            // ReaderShell clamps the toast to the persistent menu line ONLY
            // when the toast's horizontal span reaches the trigger
            // (toastRect.left < menuRect.right). On a wide landscape
            // viewport the right-aligned toast sits BESIDE the menu yet
            // numerically AT the menu line (anchored at toolbar.bottom + 8
            // = 72 with the compact single-row toolbar, menu bottom 84 at
            // 150% root font) — exactly the state the toolbar-window
            // growth detector must NOT treat as a menu clamp: growing the
            // window to the toast line retains a 64px toolbar where the
            // anchored budget caps at 44px, pushing the toast ~20px
            // farther into the reading area (probe-measured
            // 2026-11-27, verification/logs/landscape/). The growth must
            // key off the same horizontal-overlap condition and rounded
            // menu line as ReaderShell's clamp, not the toast's measured
            // top. At this squeezed height the fixed state is the
            // documented physically-unsupported fallback family
            // (430x270-style): the passage keeps its 44px floor, the box
            // keeps its minimum, and the toast yields into the reading
            // chrome — the window just must not grow on a toast
            // ReaderShell never clamped.
            await page.setViewportSize({ width: 640, height: 320 });
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: MYSTERY_BOUNDARY });
            await openReader(page, readerUrl(20, 'act2'));
            await page.addStyleTag({
                content: 'html { font-size: 150% !important; }',
            });
            await awaitNotesSeeded(page);
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            await page.locator('.reader-scroll').tap();
            const toast = page.getByTestId('note-toast');
            await expect(toast).toContainText('2 new notes');
            await page.locator('#mobile-reader-menu-trigger').tap();
            const toolbar = page.locator('#mobile-reader-toolbar');
            await expect(toolbar).toBeVisible();
            await settleReactiveLayout(page);

            const toolbarWindow = () =>
                toolbar.evaluate(element => ({
                    clientHeight: element.clientHeight,
                    scrollHeight: element.scrollHeight,
                    bottom: element.getBoundingClientRect().bottom,
                }));

            // Landscape start state: the compact single-row toolbar keeps
            // its natural (uncapped) window and the toast anchors below it.
            expect(
                (await toolbarWindow()).clientHeight,
                'expected the natural single-row window at 640x320/150%'
            ).toBeGreaterThan(44);

            await page.setViewportSize({ width: 640, height: 266 });
            await settleReactiveLayout(page);
            const geometry = await readerToastGeometry(page);
            expect(geometry.toast).not.toBeNull();
            expect(geometry.menu).not.toBeNull();
            expect(geometry.readerScroll).not.toBeNull();
            expect(geometry.dialogue).not.toBeNull();

            // Non-vacuous: the toast must sit BESIDE the menu (no
            // horizontal overlap) — the branch under test, where
            // ReaderShell never clamps regardless of where the toast's
            // top lands numerically.
            expect(
                geometry.toast!.x,
                `expected the toast beside the menu, got ${JSON.stringify({ toast: geometry.toast, menu: geometry.menu })}`
            ).toBeGreaterThanOrEqual(
                geometry.menu!.x + geometry.menu!.width - 1
            );

            // The anchored budget caps the window at its 44px floor: the
            // growth-to-toast-line branch must stay OFF for a toast
            // ReaderShell never clamped (it measured 64px while the
            // detector misfired on the numerically at-menu-line toast).
            const window1 = await toolbarWindow();
            expect(
                window1.clientHeight,
                `toolbar window kept the toast-line growth on a beside-menu toast: ${JSON.stringify(window1)}`
            ).toBeLessThanOrEqual(45);
            // The toast anchors 8px below the capped window (its absolute
            // top must stay near the floor line, not ride to the menu line
            // at 72) and never covers the menu trigger.
            expect(
                geometry.toast!.y,
                `toast rode toward the menu line instead of anchoring below the capped toolbar: ${JSON.stringify({ toast: geometry.toast, toolbar: geometry.toolbar })}`
            ).toBeLessThanOrEqual(54);
            expect(
                Math.abs(geometry.toast!.y - (window1.bottom + 8)),
                `toast is not anchored 8px below the toolbar window: ${JSON.stringify({ toast: geometry.toast, toolbar: window1 })}`
            ).toBeLessThanOrEqual(1);
            expect(
                boxesIntersect(geometry.toast!, geometry.menu!),
                `toast covers the menu: ${JSON.stringify({ toast: geometry.toast, menu: geometry.menu })}`
            ).toBe(false);

            // Reading-surface fallbacks at this squeezed height: the
            // passage keeps its 44px floor and the box its minimum.
            expect(
                geometry.readerScroll!.clientHeight,
                `passage below 44px floor: ${JSON.stringify(geometry.readerScroll)}`
            ).toBeGreaterThanOrEqual(44);
            expect(
                geometry.dialogue!.height,
                `dialogue box lost its minimum height: ${JSON.stringify(geometry.dialogue)}`
            ).toBeGreaterThanOrEqual(129);

            // No oscillation: the settled state must hold unchanged across
            // a further settle window.
            await settleReactiveLayout(page);
            const geometry2 = await readerToastGeometry(page);
            const window2 = await toolbarWindow();
            expect(JSON.stringify(geometry2.toast)).toBe(
                JSON.stringify(geometry.toast)
            );
            expect(window2.clientHeight).toBe(window1.clientHeight);
            expect(window2.bottom).toBe(window1.bottom);
        });

        test('focused control stays fully exposed when the toolbar cap shrinks at 640x320→640x266/150%', async ({
            page,
        }) => {
            // measure() used to scroll the focused control in the same
            // synchronous pass that wrote the new cap — while the OLD
            // max-height was still on the element — and gated on capChanged,
            // so a cap SHRINK without a row-height change clipped an
            // already-focused control and the next measurement saw an
            // unchanged cap and skipped the scroll. Focus Home at
            // 640x320/150%, then shrink to 640x266 (cap 64→44, identical
            // row metrics): the focused control must sit fully inside the
            // toolbar window after the new cap reaches the DOM.
            await page.setViewportSize({ width: 640, height: 320 });
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: MYSTERY_BOUNDARY });
            await openReader(page, readerUrl(20, 'act2'));
            await page.addStyleTag({
                content: 'html { font-size: 150% !important; }',
            });
            await awaitNotesSeeded(page);
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            await page.locator('.reader-scroll').tap();
            const toast = page.getByTestId('note-toast');
            await expect(toast).toContainText('2 new notes');
            await page.locator('#mobile-reader-menu-trigger').tap();
            const toolbar = page.locator('#mobile-reader-toolbar');
            await expect(toolbar).toBeVisible();
            await settleReactiveLayout(page);

            // "Home" is the toolbar's first control (the Back-to-Home
            // link). Mark it so the post-resize assertion can prove the
            // SAME element is still focused, not merely some toolbar
            // descendant.
            const focusHome = () =>
                page.evaluate(() => {
                    const toolbarEl = document.getElementById(
                        'mobile-reader-toolbar'
                    );
                    const controls = [
                        ...(toolbarEl?.querySelectorAll('button, a') ?? []),
                    ].filter(element => {
                        const style = getComputedStyle(element);
                        return (
                            style.display !== 'none' &&
                            style.visibility !== 'hidden'
                        );
                    });
                    const home = controls[0] as HTMLElement | undefined;
                    home?.setAttribute('data-focus-identity', 'home');
                    home?.focus();
                    return document.activeElement === home;
                });
            expect(
                await focusHome(),
                'Home did not take focus at 640x320/150%'
            ).toBe(true);

            const windowState = () =>
                toolbar.evaluate(element => ({
                    clientHeight: element.clientHeight,
                    top: element.getBoundingClientRect().top,
                }));
            const naturalWindow = await windowState();
            expect(
                naturalWindow.clientHeight,
                'expected the natural single-row window at 640x320/150%'
            ).toBeGreaterThan(44);

            await page.setViewportSize({ width: 640, height: 266 });
            await settleReactiveLayout(page);

            // Non-vacuous: the cap must actually have shrunk (64→44).
            const cappedWindow = await windowState();
            expect(
                cappedWindow.clientHeight,
                `toolbar window did not shrink: ${JSON.stringify({ naturalWindow, cappedWindow })}`
            ).toBeLessThanOrEqual(45);
            expect(cappedWindow.clientHeight).toBeLessThan(
                naturalWindow.clientHeight
            );

            // Focus identity: the resize must not have dropped focus.
            const focusState = await page.evaluate(() => {
                const toolbarEl = document.getElementById(
                    'mobile-reader-toolbar'
                );
                const focused = document.activeElement;
                if (
                    !toolbarEl ||
                    !(focused instanceof HTMLElement) ||
                    !toolbarEl.contains(focused)
                )
                    return null;
                const box = focused.getBoundingClientRect();
                return {
                    isHome:
                        focused ===
                        toolbarEl.querySelector('[data-focus-identity="home"]'),
                    toolbarTop: toolbarEl.getBoundingClientRect().top,
                    clientHeight: toolbarEl.clientHeight,
                    control: {
                        x: box.x,
                        y: box.y,
                        width: box.width,
                        height: box.height,
                    },
                };
            });
            expect(
                focusState,
                'focus left the toolbar across the resize'
            ).not.toBeNull();
            // Home itself, not merely some toolbar descendant.
            expect(
                focusState!.isHome,
                'focus moved off Home across the resize'
            ).toBe(true);
            // The focused control's rect must sit fully inside the toolbar's
            // visible scroll window after the shrunk cap is applied.
            expect(
                focusState!.control.y,
                `focused control above the window top: ${JSON.stringify(focusState)}`
            ).toBeGreaterThanOrEqual(focusState!.toolbarTop - 1);
            expect(
                focusState!.control.y + focusState!.control.height,
                `focused control clipped below the shrunk window: ${JSON.stringify(focusState)}`
            ).toBeLessThanOrEqual(
                focusState!.toolbarTop + focusState!.clientHeight + 1
            );
        });

        test('focused control stays fully exposed when the toolbar row wraps under an unchanged 44px cap at 640x266→480x266/150%', async ({
            page,
        }) => {
            // Same-cap wrap: the keep-in-view effect reads the measured row
            // height, so it must re-run when the row reflows — not only when
            // the cap changes. The width-only shrink 640→480 at a fixed
            // 266px height leaves the toast budget (height-derived) and the
            // cap at its 44px floor untouched, but wraps Bookmark — the last
            // of the eight 44px controls, single-row at 640 — onto the
            // second row (content y≈58), outside the 44px window. Probed
            // 2026-12-01: cap 44px→44px, row extent 58→106, scrollTop 10
            // held across the resize.
            await page.setViewportSize({ width: 640, height: 266 });
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: MYSTERY_BOUNDARY });
            await openReader(page, readerUrl(20, 'act2'));
            await page.addStyleTag({
                content: 'html { font-size: 150% !important; }',
            });
            await awaitNotesSeeded(page);
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            await page.locator('.reader-scroll').tap();
            const toast = page.getByTestId('note-toast');
            await expect(toast).toContainText('2 new notes');
            await page.locator('#mobile-reader-menu-trigger').tap();
            const toolbar = page.locator('#mobile-reader-toolbar');
            await expect(toolbar).toBeVisible();
            await settleReactiveLayout(page);

            const toolbarState = () =>
                toolbar.evaluate(element => {
                    const row = element.firstElementChild as HTMLElement | null;
                    const focused = document.activeElement;
                    const focusedBox =
                        focused instanceof HTMLElement
                            ? focused.getBoundingClientRect()
                            : null;
                    return {
                        clientHeight: element.clientHeight,
                        scrollHeight: element.scrollHeight,
                        styleMaxHeight: element.style.maxHeight || null,
                        rowExtent: row
                            ? row.offsetTop + row.offsetHeight
                            : null,
                        scrollTop: element.scrollTop,
                        focusedLabel:
                            focused instanceof HTMLElement
                                ? focused.getAttribute('aria-label')
                                : null,
                        toolbarTop: element.getBoundingClientRect().top,
                        focused: focusedBox
                            ? {
                                  y: focusedBox.y,
                                  height: focusedBox.height,
                              }
                            : null,
                    };
                });

            // Focus Bookmark (the control that will wrap) on the single-row
            // toolbar; native focus scrolling exposes it fully.
            await toolbar
                .getByRole('button', { name: t.reader.bookmark })
                .focus();
            await settleReactiveLayout(page);

            const before = await toolbarState();
            expect(
                before.focusedLabel,
                `Bookmark did not take focus at 640x266/150%: ${JSON.stringify(before)}`
            ).toBe(t.reader.bookmark);
            // Non-vacuous: the cap is applied and the row is single-line.
            expect(
                before.styleMaxHeight,
                `expected the 44px cap at 640x266/150%: ${JSON.stringify(before)}`
            ).toBe('44px');
            expect(
                before.rowExtent!,
                `expected a single-line row at 640x266/150%: ${JSON.stringify(before)}`
            ).toBeLessThanOrEqual(60);
            expect(
                before.focused!.y,
                `focused control above the window top: ${JSON.stringify(before)}`
            ).toBeGreaterThanOrEqual(before.toolbarTop - 1);
            expect(
                before.focused!.y + before.focused!.height,
                `focused control not fully exposed before the wrap: ${JSON.stringify(before)}`
            ).toBeLessThanOrEqual(before.toolbarTop + before.clientHeight + 1);

            await page.setViewportSize({ width: 480, height: 266 });
            await settleReactiveLayout(page);

            const after = await toolbarState();
            // Non-vacuous: the row actually wrapped while the cap did NOT
            // change — the correction must have re-run on the row height
            // alone.
            expect(
                after.rowExtent!,
                `row did not wrap at 480x266/150%: ${JSON.stringify(after)}`
            ).toBeGreaterThan(100);
            expect(
                after.styleMaxHeight,
                `cap changed across the width-only resize: ${JSON.stringify({ before, after })}`
            ).toBe('44px');
            expect(
                after.clientHeight,
                `window height changed across the width-only resize: ${JSON.stringify({ before, after })}`
            ).toBe(before.clientHeight);
            expect(
                after.focusedLabel,
                `focus left Bookmark across the resize: ${JSON.stringify(after)}`
            ).toBe(t.reader.bookmark);
            // The wrapped focused control must sit fully inside the
            // toolbar's visible scroll window after the keep-in-view
            // correction.
            expect(
                after.focused!.y,
                `focused control above the window top: ${JSON.stringify(after)}`
            ).toBeGreaterThanOrEqual(after.toolbarTop - 1);
            expect(
                after.focused!.y + after.focused!.height,
                `focused control clipped below the window after the same-cap wrap: ${JSON.stringify(after)}`
            ).toBeLessThanOrEqual(after.toolbarTop + after.clientHeight + 1);
        });

        test('150% text keeps the terminal action below the scrollable passage without a toast', async ({
            page,
        }) => {
            const lastAct2Index =
                getStoryContent(STORY_ID, 'en').dialogue.act2.length - 1;
            await page.setViewportSize({ width: 568, height: 320 });
            await page.addInitScript(() => {
                if (!localStorage.getItem('aquila:reader-typing-speed:v1')) {
                    localStorage.setItem(
                        'aquila:reader-typing-speed:v1',
                        'normal'
                    );
                }
            });
            await seedProgress(page, {
                [STORY_ID]: {
                    sceneId: 'act2',
                    dialogueIndex: lastAct2Index,
                    visited: ['act1', 'act2'],
                },
            });
            await page.clock.install();
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            await page.goto(readerUrl(lastAct2Index + 1, 'act2'));
            await expect(page.getByTestId('reader-ready')).toBeVisible({
                timeout: ASYNC_LOAD_TIMEOUT,
            });
            await page.addStyleTag({
                content:
                    'html { font-size: 150% !important; } astro-dev-toolbar { display: none !important; }',
            });
            await expect(page.locator('#auth-degraded-banner')).toBeHidden();
            await awaitNotesSeeded(page);
            await expect(page.getByTestId('note-toast')).toHaveCount(0);

            const action = page.locator('.dialogue-footer button');
            const assertFooterAction = async (state: string) => {
                const geometry = await readerToastGeometry(page);
                expect(geometry.toast, `${state}: unexpected toast`).toBeNull();
                expect(
                    geometry.readerScroll,
                    `${state}: passage missing`
                ).not.toBeNull();
                expect(
                    geometry.footer,
                    `${state}: footer missing`
                ).not.toBeNull();
                expect(
                    geometry.footerAction,
                    `${state}: action missing`
                ).not.toBeNull();
                if (
                    !geometry.readerScroll ||
                    !geometry.footer ||
                    !geometry.footerAction
                )
                    return;
                expect(
                    geometry.readerScroll.clientHeight
                ).toBeGreaterThanOrEqual(44);
                expect(geometry.readerScroll.overflowY).toBe('auto');
                expect(geometry.readerScroll.scrollHeight).toBeGreaterThan(
                    geometry.readerScroll.clientHeight
                );
                expect(
                    geometry.footer.height,
                    `${state}: footer ${geometry.footer.height}px shorter than action ${geometry.footerAction.height}px`
                ).toBeGreaterThanOrEqual(geometry.footerAction.height);
                expect(
                    boxesIntersect(
                        geometry.readerScroll,
                        geometry.footerAction
                    ),
                    `${state}: action overlaps passage ${JSON.stringify(geometry)}`
                ).toBe(false);
                expectFullyReachableTarget(
                    geometry.footerAction,
                    `${state}: footer action`
                );
            };

            await expect(action).toHaveText(t.reader.nextScene);
            await assertFooterAction('terminal action at 150%');
            await page.evaluate(() => {
                localStorage.setItem(
                    'aquila:reader-typing-speed:v1',
                    'instant'
                );
            });
            await page.reload();
            await expect(page.getByTestId('reader-ready')).toBeVisible({
                timeout: ASYNC_LOAD_TIMEOUT,
            });
            await page.addStyleTag({
                content:
                    'html { font-size: 150% !important; } astro-dev-toolbar { display: none !important; }',
            });
            await expect(page.locator('#auth-degraded-banner')).toBeHidden();
            await awaitNotesSeeded(page);
            await expect(page.getByTestId('note-toast')).toHaveCount(0);
            await expect(action).toHaveText(t.reader.nextScene);
            await assertFooterAction('terminal action at 150% after reload');
        });

        test('150% active Reveal Text action stays below the scrollable passage', async ({
            page,
        }) => {
            await page.setViewportSize({ width: 568, height: 320 });
            await page.addInitScript(() => {
                localStorage.setItem('aquila:reader-typing-speed:v1', 'normal');
            });
            await seedProgress(page, {
                [STORY_ID]: {
                    sceneId: 'act2',
                    dialogueIndex: 0,
                    visited: ['act1', 'act2'],
                },
            });
            await page.clock.install();
            await page.clock.pauseAt(new Date(Date.now() + 60_000));
            await page.goto(readerUrl(1, 'act2'));
            await expect(page.getByTestId('reader-ready')).toBeVisible({
                timeout: ASYNC_LOAD_TIMEOUT,
            });
            await page.addStyleTag({
                content:
                    'html { font-size: 150% !important; } astro-dev-toolbar { display: none !important; }',
            });
            await expect(page.locator('#auth-degraded-banner')).toBeHidden();
            await awaitNotesSeeded(page);
            await expect(page.getByTestId('note-toast')).toHaveCount(0);

            const action = page.locator('.dialogue-footer button');
            await expect(action).toHaveText(t.reader.revealText);
            const geometry = await readerToastGeometry(page);
            expect(
                geometry.readerScroll?.clientHeight ?? 0
            ).toBeGreaterThanOrEqual(44);
            expect(geometry.readerScroll?.overflowY).toBe('auto');
            expect(geometry.footer).not.toBeNull();
            expect(geometry.footerAction).not.toBeNull();
            if (
                geometry.readerScroll &&
                geometry.footer &&
                geometry.footerAction
            ) {
                expect(geometry.footer.height).toBeGreaterThanOrEqual(
                    geometry.footerAction.height
                );
                expect(
                    boxesIntersect(geometry.readerScroll, geometry.footerAction)
                ).toBe(false);
            }
            expectFullyReachableTarget(
                geometry.footerAction,
                'active Reveal Text at 150%'
            );
        });

        test('150% menu toggle and Home use separate hit targets', async ({
            page,
        }) => {
            await page.setViewportSize({ width: 568, height: 320 });
            await seedReaderPrefs(page);
            await seedProgress(page, { [STORY_ID]: MYSTERY_BOUNDARY });
            await openReader(page, readerUrl(20, 'act2'));
            await page.addStyleTag({
                content: 'html { font-size: 150% !important; }',
            });
            await awaitNotesSeeded(page);
            await expect(page.getByTestId('note-toast')).toHaveCount(0);

            const menu = page.locator('#mobile-reader-menu-trigger');
            await menu.click();
            await expect(menu).toHaveAttribute('aria-expanded', 'true');
            const oldOverlapHit = await page.evaluate(
                () => document.elementFromPoint(74, 36)?.id ?? null
            );
            expect(oldOverlapHit).toBe('mobile-reader-menu-trigger');
            await page.mouse.click(74, 36);
            await expect(menu).toHaveAttribute('aria-expanded', 'false');

            await menu.click();
            await expect(menu).toHaveAttribute('aria-expanded', 'true');
            const geometry = await readerToastGeometry(page);
            const home = geometry.controls.find(
                control => control?.label === t.common.backToHomeLabel
            );
            expect(home).not.toBeNull();
            expect(geometry.menu).not.toBeNull();
            if (!home || !geometry.menuTarget) return;
            expect(
                boxesIntersect(geometry.menu, home),
                `150% menu/Home overlap: ${JSON.stringify({ menu: geometry.menu, home })}`
            ).toBe(false);
            expect(
                boxesIntersect(geometry.menuTarget.visible, home.visible)
            ).toBe(false);
            expectFullyReachableTarget(
                geometry.menuTarget,
                '150% menu trigger'
            );
            expectFullyReachableTarget(home, '150% Home link');

            const homeLink = page.getByRole('link', {
                name: t.common.backToHomeLabel,
            });
            const homeHref = await homeLink.getAttribute('href');
            await page.mouse.click(
                home.visible.x + 2,
                home.visible.y + home.visible.height / 2
            );
            expect(homeHref).not.toBeNull();
            await page.waitForURL(
                url => url.pathname === new URL(homeHref!, page.url()).pathname
            );
            await expect(menu).toHaveCount(0);
        });

        test('short landscape without a toast keeps a readable scrollable passage at 568x320/125%', async ({
            page,
        }) => {
            await page.setViewportSize({ width: 568, height: 320 });
            await seedReaderPrefs(page);
            await seedProgress(page, {
                [STORY_ID]: {
                    sceneId: 'act2',
                    dialogueIndex: 20,
                    visited: ['act1', 'act2'],
                },
            });
            await openReader(page, readerUrl(21, 'act2'));
            await page.addStyleTag({
                content: 'html { font-size: 125% !important; }',
            });
            await awaitNotesSeeded(page);
            await expect(page.getByTestId('note-toast')).toHaveCount(0);
            await expect(
                page.locator('#mobile-reader-menu-trigger')
            ).toHaveAttribute('aria-expanded', 'false');

            const passage = page.locator('.reader-scroll');
            const line = await passage.innerText();
            expect(line.trim().length).toBeGreaterThanOrEqual(100);
            const geometry = await passage.evaluate(element => {
                const box = element.getBoundingClientRect();
                return {
                    x: box.x,
                    y: box.y,
                    width: box.width,
                    height: box.height,
                    clientHeight: element.clientHeight,
                    scrollHeight: element.scrollHeight,
                    overflowY: getComputedStyle(element).overflowY,
                    text: element.textContent?.trim() ?? '',
                };
            });
            expect(
                geometry.height,
                'no-toast passage must retain readable height'
            ).toBeGreaterThanOrEqual(44);
            expect(geometry.clientHeight).toBeGreaterThanOrEqual(44);
            expect(geometry.overflowY).toBe('auto');
            expect(geometry.scrollHeight).toBeGreaterThan(
                geometry.clientHeight
            );
            const finalScroll = await passage.evaluate(element => {
                element.scrollTop = element.scrollHeight;
                return element.scrollTop;
            });
            expect(
                finalScroll,
                'long passage must remain vertically reachable'
            ).toBeGreaterThan(0);
            expect(geometry.text).toBe(line.trim());
        });
    });
});
