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

const STORY_ID = 'train_adventure';
const MIRROR_ID = 'the_seventh_mirror';
const PROGRESS_KEY = 'aquila:storyProgress:v1';
// The pilot's single mystery becomes open (2 clues) at act2 entry 24; before
// it, `long_tunnel` must render as an anonymous undiscovered slot.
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
        await expect(
            panel.getByRole('img', { name: notesT.unknownMystery })
        ).toBeVisible();
        // The undiscovered mystery exposes no spoiler-bearing content.
        await expect(page.getByText(TUNNEL_TITLE)).toHaveCount(0);
        await expect(page.getByText(TUNNEL_QUESTION)).toHaveCount(0);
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
        // Still open, not solved: no solved tag on the row or in the detail.
        await expect(row).not.toContainText(notesT.solved);
        await expect(detail).not.toContainText(notesT.solved);

        // Both clues are reached with their localized act labels; the pilot
        // keeps the answer locked.
        const clues = detail.locator('.clues li:not(.locked)');
        await expect(clues).toHaveCount(2);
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
        await expect(slot).toBeVisible({ timeout: ASYNC_LOAD_TIMEOUT });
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
        const slotBox = await slot.boundingBox();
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
