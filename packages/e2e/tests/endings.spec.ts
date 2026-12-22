import { expect, test, type Locator, type Page } from '@playwright/test';
import { STORY_CATALOG } from '@aquila/stories/catalog';
import { getTranslations, type Locale } from '@aquila/stories/translations';
import { scene as act48Scene } from '../../stories/src/generated/trainAdventure/scenes/b1a_b2a_b3a_b4a_act48';
import { scene as act30Scene } from '../../stories/src/generated/trainAdventure/scenes/b1b_b2b_b3a_act30';
import { scene as b1aAct4Scene } from '../../stories/src/generated/elevatorGame/scenes/en/b1a_act4';
import {
    composite,
    contrastRatio,
    expectNoHorizontalOverflow,
    readCssColor,
} from './utils';

const PROGRESS_KEY = 'aquila:storyProgress:v1';
const TRAIN_STORY_ID = 'train_adventure';
const DEMON_STORY_ID = 'demon_lord_is_hiring';
const TRAIN_ACT_48 = 'b1a_b2a_b3a_b4a_act48';
const TRAIN_EPILOGUE = 'b1b_b2c_actEpilogue';
const TRAIN_ACT_30 = 'b1b_b2b_b3a_act30';
const DEMON_ENDINGS = ['b1a_act3', 'b1b_act3', 'b1c_act3'] as const;
const HOUR = 60 * 60 * 1000;
const ELEVATOR_STORY_ID = 'elevator_game';
const GROUND_FLOOR_SCENE = 'b1a_act4';
const OTHER_ELEVATOR_ENDING = 'b1b_act4';

// Expected on-screen strings, written out per locale instead of being read
// from the catalog or translation files, so a wrong localized string or a
// changed ending total fails here rather than matching the source under test.
const EXPECTED_ENDING_TEXT: Record<
    Locale,
    {
        title: string;
        kindAct4: string;
        newBadge: string;
        found1Of2: string;
        found2Of2: string;
    }
> = {
    en: {
        title: 'Ground Floor',
        kindAct4: 'Act 4',
        newBadge: 'New',
        found1Of2: 'Ending 1 of 2 found',
        found2Of2: 'Ending 2 of 2 found',
    },
    zh: {
        title: '一樓',
        kindAct4: '第 4 章',
        newBadge: '新',
        found1Of2: '已解鎖 1／2 個結局',
        found2Of2: '已解鎖 2／2 個結局',
    },
    ja: {
        title: '一階',
        kindAct4: '第 4 幕',
        newBadge: '新着',
        found1Of2: 'エンディング 1／2 解放',
        found2Of2: 'エンディング 2／2 解放',
    },
};

const FOUND_BY_STORY: Record<string, readonly string[]> = {
    [TRAIN_STORY_ID]: [TRAIN_ACT_48, TRAIN_EPILOGUE],
    [DEMON_STORY_ID]: DEMON_ENDINGS,
};

function seedProgress(
    page: Page,
    progress: Record<string, unknown>
): Promise<void> {
    return page.addInitScript(
        ({ key, value }) => {
            if (localStorage.getItem(key) !== null) return;
            localStorage.setItem(key, JSON.stringify(value));
        },
        { key: PROGRESS_KEY, value: progress }
    );
}

function seedSignedOutProgress(page: Page) {
    const now = Date.now();
    return seedProgress(page, {
        [TRAIN_STORY_ID]: {
            sceneId: TRAIN_EPILOGUE,
            dialogueIndex: 0,
            updatedAt: now - HOUR,
            finished: true,
            endings: [TRAIN_ACT_48, TRAIN_EPILOGUE, TRAIN_ACT_30],
        },
        [DEMON_STORY_ID]: {
            sceneId: 'b1a_act3',
            dialogueIndex: 0,
            updatedAt: now - 2 * HOUR,
            finished: true,
            endings: [...DEMON_ENDINGS],
        },
    });
}

function seedAct30Only(page: Page) {
    return seedProgress(page, {
        [TRAIN_STORY_ID]: {
            sceneId: TRAIN_ACT_30,
            dialogueIndex: 0,
            updatedAt: Date.now(),
            finished: true,
            endings: [TRAIN_ACT_30],
        },
    });
}

function watchProgressApi(page: Page): string[] {
    const calls: string[] = [];
    page.on('request', request => {
        if (request.url().includes('/api/progress')) {
            calls.push(request.url());
        }
    });
    return calls;
}

/** Makes the island hydrating as a signed-in account whose cloud sync fails,
 *  by rewriting the server-rendered auth props as bookmarks.spec.ts does. */
async function useSignedInSyncFailure(page: Page) {
    await page.route(
        url =>
            url.pathname.endsWith('/endings') &&
            !url.pathname.startsWith('/api/'),
        async route => {
            const response = await route.fetch();
            const html = await response.text();
            await route.fulfill({
                response,
                body: html
                    .replace(
                        /&quot;authState&quot;:\[0,&quot;(?:signed-out|unavailable)&quot;\]/,
                        '&quot;authState&quot;:[0,&quot;signed-in&quot;]'
                    )
                    .replace(
                        /&quot;userId&quot;:\[0,null\]/,
                        '&quot;userId&quot;:[0,&quot;user-1&quot;]'
                    ),
            });
        }
    );
    await page.route('**/api/progress', route =>
        route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: '{"error":"offline"}',
        })
    );
}

async function failEndingAvatars(page: Page) {
    await page.route(
        url => url.pathname.includes('/vn/endings/'),
        route => route.fulfill({ status: 404 })
    );
}

type Box = { x: number; y: number; width: number; height: number };

function overlaps(first: Box, second: Box): boolean {
    return (
        first.x < second.x + second.width &&
        second.x < first.x + first.width &&
        first.y < second.y + second.height &&
        second.y < first.y + first.height
    );
}

async function boxesFor(...locators: Locator[]): Promise<Box[]> {
    return Promise.all(
        locators.map(async locator => {
            const box = await locator.boundingBox();
            if (!box) throw new Error('element has no bounding box');
            return box;
        })
    );
}

async function expectWithinViewport(page: Page, locator: Locator) {
    await expect(locator).toBeVisible();
    const box = await locator.boundingBox();
    const viewport = page.viewportSize();
    if (!box || !viewport) throw new Error('missing box or viewport');
    expect(box.x).toBeGreaterThanOrEqual(-1);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
    expect(box.y).toBeGreaterThanOrEqual(-1);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
}

/** Contrast of gallery text against the lightest sky stop it can sit on. */
async function expectReadable(page: Page, text: Locator) {
    const styles = await text.evaluate(element => {
        const backgrounds: string[] = [];
        let node: Element | null = element;
        while (
            node &&
            node !== document.body &&
            node !== document.documentElement
        ) {
            backgrounds.push(getComputedStyle(node).backgroundColor);
            node = node.parentElement;
        }
        return { color: getComputedStyle(element).color, backgrounds };
    });
    const gradient = await page
        .locator('.bg-linear-to-b')
        .evaluate(element => getComputedStyle(element).backgroundImage);
    const firstStop = gradient.match(
        /(?:oklch|oklab|rgba?|hsla?)\([^)]*\)|#[0-9a-f]{3,8}/i
    )?.[0];
    if (!firstStop)
        throw new Error(`Cannot read gradient stop from ${gradient}`);
    let background = await readCssColor(page, firstStop);
    for (const color of [...styles.backgrounds].reverse()) {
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

function foundCardByName(page: Page, name: string) {
    return page.getByTestId('ending-card-found').filter({
        has: page.getByRole('heading', { name, exact: true }),
    });
}

function isPhone(page: Page): boolean {
    return (page.viewportSize()?.width ?? 1280) < 1024;
}

/** Opens the reader ending dialog for the listed elevator_game ending:
 *  deep-links to the second-to-last line, advances once, then completes.
 *  Callers register failEndingAvatars(page) before this so avatar requests
 *  never leave the test. */
async function openGroundFloorEnding(
    page: Page,
    locale: Locale
): Promise<Locator> {
    const reader = getTranslations(locale).reader;
    const advance = isPhone(page)
        ? page.getByRole('button', {
              name: reader.tapToContinue,
              exact: true,
          })
        : page.getByRole('button', { name: reader.continue, exact: true });
    const complete = page.getByRole('button', {
        name: reader.complete,
        exact: true,
    });
    await page.goto(
        `/${locale}/reader?story=${ELEVATOR_STORY_ID}` +
            `&scene=${GROUND_FLOOR_SCENE}` +
            `&dialogue=${b1aAct4Scene.length - 1}`
    );
    await expect(page.getByTestId('reader-ready')).toBeVisible();
    await advance.click();
    await expect(complete).toBeVisible();
    await complete.click();
    const dialog = page.getByRole('dialog', {
        name: EXPECTED_ENDING_TEXT[locale].title,
        exact: true,
    });
    await expect(dialog).toBeVisible();
    return dialog;
}

function catalogEndingTitles(): string[] {
    return [
        ...new Set(
            STORY_CATALOG.flatMap(entry =>
                entry.endings.flatMap(ending => [
                    ending.title.zh,
                    ending.title.en,
                    ending.title.ja,
                ])
            )
        ),
    ];
}

function lockedEndingTitles(): string[] {
    const titles: string[] = [];
    for (const entry of STORY_CATALOG) {
        const found = new Set(FOUND_BY_STORY[entry.id] ?? []);
        for (const ending of entry.endings) {
            if (found.has(ending.id)) continue;
            titles.push(ending.title.zh, ending.title.en, ending.title.ja);
        }
    }
    return [...new Set(titles)];
}

async function expectNoLockedTitlesInPage(page: Page) {
    const titles = lockedEndingTitles();
    const allTitles = catalogEndingTitles();
    expect(titles.length).toBeGreaterThan(0);
    expect(allTitles.length).toBeGreaterThan(0);

    // A locked card must never name any ending, even a found one, in any
    // language and even in hidden markup that innerText() skips.
    const lockedCards = await page
        .getByTestId('ending-card-locked')
        .evaluateAll(cards => cards.map(card => card.textContent ?? ''));
    expect(lockedCards.length).toBeGreaterThan(0);
    for (const cardText of lockedCards) {
        for (const title of allTitles) {
            expect(
                cardText,
                `ending name leaked into locked card: ${title}`
            ).not.toContain(title);
        }
    }

    // Check the whole page DOM too, excluding script/style/template/noscript
    // (serialized page data and non-rendered metadata).
    const pageText = await page.locator('body').evaluate(body => {
        const clone = body.cloneNode(true) as HTMLElement;
        clone
            .querySelectorAll('script, style, template, noscript')
            .forEach(node => node.remove());
        return clone.textContent ?? '';
    });
    for (const title of titles) {
        expect(
            pageText,
            `locked ending name leaked in page DOM: ${title}`
        ).not.toContain(title);
    }
}

test.describe('Ending gallery signed out', () => {
    test('shows matching counts across story select, My Progress and the gallery', async ({
        page,
    }) => {
        await seedSignedOutProgress(page);
        const apiCalls = watchProgressApi(page);

        await page.goto('/en/stories');
        const platformCard = page
            .getByTestId('sagas')
            .locator('a[data-story-id="train_adventure"]');
        await expect(platformCard).toContainText('Finished · 2 of 26 endings');

        await page.goto('/en/progress');
        await expect(page.getByTestId('count-endings')).toContainText('5 / 39');

        await page.goto('/en/endings?story=train_adventure');
        await expect(page.getByTestId('endings-summary')).toContainText(
            '5 / 39'
        );
        const rail = page.getByTestId('endings-rail');
        const platformRail = rail
            .locator('li')
            .filter({ hasText: 'The Platform at the End of the World' });
        await expect(platformRail).toContainText('2/26');
        await expect(platformRail.getByTestId('complete-badge')).toHaveCount(0);

        await page.goto('/en/endings?story=demon_lord_is_hiring');
        const demonRail = page
            .getByTestId('endings-rail')
            .locator('li')
            .filter({ hasText: 'The Demon Lord Is Hiring' });
        const completeBadge = demonRail.getByTestId('complete-badge');
        await expect(completeBadge).toHaveCount(1);
        if (!isPhone(page)) {
            await expect(completeBadge).toBeVisible();
        }
        await expect(
            page.getByRole('heading', { name: 'The Demon Lord Is Hiring' })
        ).toBeVisible();
        await expect(
            page.getByText('All endings found', { exact: true })
        ).toBeVisible();
        await expect(page.getByTestId('endings-summary')).toContainText(
            '5 / 39'
        );

        expect(apiCalls).toEqual([]);
    });

    test('counts act 30 nowhere when it is the only saved stop', async ({
        page,
    }) => {
        await seedAct30Only(page);

        await page.goto('/en/stories');
        const platformCard = page
            .getByTestId('sagas')
            .locator('a[data-story-id="train_adventure"]');
        await expect(platformCard).toContainText('In progress');
        await expect(platformCard).toContainText('Read again');

        await page.goto('/en/progress');
        const finished = page.getByTestId('count-finished');
        await expect(finished.locator('p').first()).toHaveText('0');
        await expect(finished).toContainText('Finished');
        await expect(page.getByTestId('count-endings')).toContainText('0 / 39');

        await page.goto('/en/endings?story=train_adventure');
        await expect(page.getByTestId('endings-summary')).toContainText(
            '0 / 39'
        );
        await expect(page.getByTestId('ending-card-found')).toHaveCount(0);
        await expect(page.getByTestId('ending-card-locked')).toHaveCount(26);
    });

    test('renders found cards, hides locked names and opens Read again', async ({
        page,
    }) => {
        test.setTimeout(90_000);
        await seedSignedOutProgress(page);
        await failEndingAvatars(page);
        await page.goto('/en/endings?story=train_adventure');
        await expect(page.getByTestId('endings-summary')).toContainText(
            '5 / 39'
        );

        const found = page.getByTestId('ending-card-found');
        await expect(found).toHaveCount(2);
        await expect(page.getByTestId('ending-card-locked')).toHaveCount(24);

        const act48 = foundCardByName(page, 'A New Life Begins');
        await expect(act48).toHaveCount(1);
        await expect(act48).toContainText('Act 48');
        await expect(act48.locator('[data-ending-summary]')).toHaveCount(0);

        const epilogue = foundCardByName(page, 'A New Life');
        await expect(epilogue).toHaveCount(1);
        await expect(epilogue).toContainText('Epilogue');
        await expect(epilogue.locator('[data-ending-summary]')).toHaveCount(0);
        await expect(page.locator('[data-ending-summary]')).toHaveCount(0);

        await expect(page.getByTestId('ending-avatar-img')).toHaveCount(0);
        await expect(page.getByTestId('ending-avatar-fallback')).toHaveCount(2);
        for (const card of await found.all()) {
            await expect(
                card.getByTestId('ending-avatar-fallback')
            ).toHaveCount(1);
        }

        const locked2 = page.getByTestId('ending-card-locked').filter({
            has: page.getByText('Ending 2', { exact: true }),
        });
        await expect(locked2).toHaveCount(1);
        await expect(locked2).toContainText('???');
        await expect(locked2.locator('img')).toHaveCount(0);
        await expect(locked2.getByTestId('ending-avatar-fallback')).toHaveCount(
            0
        );

        await expectNoLockedTitlesInPage(page);

        const readAgain = act48.getByRole('link', {
            name: 'Read again — A New Life Begins',
        });
        await expect(readAgain).toHaveAttribute(
            'href',
            '/en/replay?story=train_adventure&scene=b1a_b2a_b3a_b4a_act48&dialogue=1&replay=1'
        );
        await readAgain.click();
        await expect(page).toHaveURL(
            /\/en\/replay\?story=train_adventure&scene=b1a_b2a_b3a_b4a_act48&dialogue=1&replay=1/
        );
        const ready = page.getByTestId('reader-ready');
        await expect(ready).toBeVisible({ timeout: 30_000 });
        await expect(
            ready
                .locator('.passage-visible')
                .getByText(act48Scene[0].dialogue, { exact: false })
        ).toBeVisible();
        const saved = await page.evaluate(
            key => JSON.parse(localStorage.getItem(key) ?? '{}'),
            PROGRESS_KEY
        );
        expect(saved[TRAIN_STORY_ID]).toMatchObject({
            sceneId: TRAIN_EPILOGUE,
            dialogueIndex: 0,
        });
    });

    test('shows only locked slots and Start reading for a not-started story', async ({
        page,
    }) => {
        await seedSignedOutProgress(page);
        await page.goto('/en/endings?story=elevator_game');

        await expect(
            page.getByRole('heading', { name: 'The Elevator Game' })
        ).toBeVisible();
        await expect(
            page.getByText('0 of 2 endings found · Quick read')
        ).toBeVisible();
        await expect(page.getByTestId('ending-card-found')).toHaveCount(0);
        await expect(page.getByTestId('ending-card-locked')).toHaveCount(2);
        const start = page.getByRole('link', { name: 'Start reading' });
        await expect(start).toBeVisible();
        await expect(start).toHaveAttribute(
            'href',
            '/en/reader?story=elevator_game'
        );
    });

    test('shows the rail on desktop and chips with one grid column on phones', async ({
        page,
    }) => {
        await seedSignedOutProgress(page);
        await page.goto('/en/endings?story=train_adventure');
        await expect(page.getByTestId('endings-summary')).toBeVisible();

        const rail = page.getByTestId('endings-rail');
        const chips = page.getByTestId('endings-chips');
        if (isPhone(page)) {
            await expect(chips).toBeVisible();
            await expect(rail).toBeHidden();
            const cards = page.locator(
                '[data-testid="ending-card-found"], [data-testid="ending-card-locked"]'
            );
            await expect(cards.nth(1)).toBeVisible();
            // SSR paints every slot locked until progress hydrates on mount;
            // the locked→found swap recreates the node, so wait for the found
            // state before measuring boxes.
            await expect(cards.nth(0)).toContainText('A New Life Begins');
            const first = await cards.nth(0).boundingBox();
            const second = await cards.nth(1).boundingBox();
            expect(first).not.toBeNull();
            expect(second).not.toBeNull();
            expect(Math.abs(first!.x - second!.x)).toBeLessThan(1);
            expect(second!.y).toBeGreaterThan(first!.y);
        } else {
            await expect(rail).toBeVisible();
            await expect(chips).toBeHidden();
        }
    });

    test('phone chips show counts and keep the selected later quick read in view', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await seedProgress(page, {
            one_pot_before_dawn: {
                sceneId: 'b1b_act4',
                dialogueIndex: 0,
                updatedAt: Date.now() - 300_000,
                finished: true,
                endings: ['b1b_act4'],
            },
        });
        await page.goto('/en/endings');
        await expect(page.getByTestId('endings-summary')).toContainText(
            '1 / 39'
        );
        const chips = page.getByTestId('endings-chips');
        await expect(chips).toBeVisible();
        const activeChip = chips.locator('[aria-current="true"]');
        await expect(activeChip).toContainText('One Pot Before Dawn');
        await expect(activeChip).toContainText('1/2');
        await expectWithinViewport(page, activeChip);
        expect(
            await chips.evaluate(element => element.scrollLeft)
        ).toBeGreaterThan(0);
        expect(await page.evaluate(() => window.scrollX)).toBe(0);

        const laundromat = chips.getByRole('button', {
            name: /The 3 A.M. Laundromat/,
        });
        await expect(laundromat).toContainText('0/2');
        await laundromat.click();
        await expect(activeChip).toContainText('The 3 A.M. Laundromat');
        await expectWithinViewport(page, activeChip);
        expect(await page.evaluate(() => window.scrollX)).toBe(0);
    });

    test('keeps the selected chip in view after resizing from desktop to phone', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 1280, height: 900 });
        await seedSignedOutProgress(page);
        await page.goto('/en/endings?story=demon_lord_is_hiring');
        await expect(page.getByTestId('endings-summary')).toContainText(
            '5 / 39'
        );
        const rail = page.getByTestId('endings-rail');
        await expect(rail).toBeVisible();
        await rail.getByRole('button', { name: /One Pot Before Dawn/ }).click();
        await expect(
            page.getByRole('heading', { name: 'One Pot Before Dawn' })
        ).toBeVisible();

        await page.setViewportSize({ width: 390, height: 844 });
        const chips = page.getByTestId('endings-chips');
        await expect(chips).toBeVisible();
        const activeChip = chips.locator('[aria-current="true"]');
        await expect(activeChip).toContainText('One Pot Before Dawn');
        await expect
            .poll(async () => {
                const box = await activeChip.boundingBox();
                return box
                    ? box.x >= -1 && box.x + box.width <= 390 + 1
                    : false;
            })
            .toBe(true);
        await expectWithinViewport(page, activeChip);
        expect(await page.evaluate(() => window.scrollX)).toBe(0);
    });

    for (const width of [320, 390]) {
        test(`keeps the failed sync card and long story header readable at ${width}px`, async ({
            page,
        }) => {
            await page.setViewportSize({ width, height: 844 });
            await seedSignedOutProgress(page);
            await useSignedInSyncFailure(page);
            await page.goto('/en/endings?story=train_adventure');

            const saveCard = page.getByTestId('save-card');
            await expect(saveCard).toContainText("Couldn't reach your account");
            const cardTitle = saveCard.getByRole('heading', {
                name: 'Cloud save is on',
            });
            const cardBody = saveCard.getByText(
                /Couldn't reach your account\. Progress is kept/
            );
            const retry = saveCard.getByRole('button', { name: 'Retry' });
            const status = saveCard.getByRole('status');
            await expect(retry).toBeVisible();
            await expect(status).toContainText('Not synced');

            const [titleBox, bodyBox, retryBox, statusBox] = await boxesFor(
                cardTitle,
                cardBody,
                retry,
                status
            );
            expect(overlaps(bodyBox, retryBox)).toBe(false);
            expect(overlaps(bodyBox, statusBox)).toBe(false);
            expect(overlaps(retryBox, statusBox)).toBe(false);
            expect(overlaps(titleBox, bodyBox)).toBe(false);
            expect(bodyBox.width).toBeGreaterThanOrEqual(
                width === 320 ? 180 : 240
            );
            // Phone layout stacks the cloud controls below the message row.
            expect(retryBox.y).toBeGreaterThanOrEqual(
                bodyBox.y + bodyBox.height
            );
            expect(statusBox.y).toBeGreaterThanOrEqual(
                bodyBox.y + bodyBox.height
            );
            for (const box of [titleBox, bodyBox, retryBox, statusBox]) {
                expect(box.x).toBeGreaterThanOrEqual(0);
                expect(box.x + box.width).toBeLessThanOrEqual(width);
            }

            const header = page.getByTestId('ending-header');
            const storyTitle = header.getByRole('heading', {
                name: 'The Platform at the End of the World',
            });
            const storyCount = header.getByText(/2 of 26 endings found/);
            const open = header.getByRole('link', { name: 'Open story' });
            await expect(storyTitle).toBeVisible();
            await expect(storyCount).toBeVisible();
            await expect(open).toBeVisible();
            const [storyTitleBox, storyCountBox, openBox] = await boxesFor(
                storyTitle,
                storyCount,
                open
            );
            expect(overlaps(storyTitleBox, storyCountBox)).toBe(false);
            expect(overlaps(storyTitleBox, openBox)).toBe(false);
            expect(overlaps(storyCountBox, openBox)).toBe(false);
            expect(storyTitleBox.width).toBeGreaterThanOrEqual(
                width === 320 ? 160 : 220
            );
            expect(openBox.y).toBeGreaterThanOrEqual(
                Math.max(
                    storyTitleBox.y + storyTitleBox.height,
                    storyCountBox.y + storyCountBox.height
                )
            );
            for (const box of [storyTitleBox, storyCountBox, openBox]) {
                expect(box.x).toBeGreaterThanOrEqual(0);
                expect(box.x + box.width).toBeLessThanOrEqual(width);
            }
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth)
            ).toBeLessThanOrEqual(width);
        });
    }

    test('renders avatar and lock tiles at 88px desktop and 68px phone', async ({
        page,
    }) => {
        await seedSignedOutProgress(page);
        await failEndingAvatars(page);
        await page.goto('/en/endings?story=train_adventure');
        const expected = isPhone(page) ? 68 : 88;
        const fallback = page.getByTestId('ending-avatar-fallback').first();
        await expect(fallback).toBeVisible();
        const fallbackBox = await fallback.boundingBox();
        expect(fallbackBox).not.toBeNull();
        expect(Math.round(fallbackBox!.width)).toBe(expected);
        expect(Math.round(fallbackBox!.height)).toBe(expected);
        const lockTile = page
            .getByTestId('ending-card-locked')
            .first()
            .locator('[aria-hidden="true"]')
            .first();
        const lockBox = await lockTile.boundingBox();
        expect(lockBox).not.toBeNull();
        expect(Math.round(lockBox!.width)).toBe(expected);
        expect(Math.round(lockBox!.height)).toBe(expected);
    });

    test('wraps long desktop rail titles without truncation', async ({
        page,
    }) => {
        test.skip(isPhone(page), 'desktop rail only');
        await seedSignedOutProgress(page);
        await page.goto('/en/endings?story=train_adventure');
        const titles = page
            .getByTestId('endings-rail')
            .locator('button > span:nth-child(2)');
        await expect(titles).toHaveCount(8);
        const metrics = await titles.evaluateAll(elements =>
            elements.map(element => {
                const style = getComputedStyle(element);
                return {
                    text: element.textContent ?? '',
                    scrollWidth: element.scrollWidth,
                    clientWidth: element.clientWidth,
                    height: element.getBoundingClientRect().height,
                    lineHeight: parseFloat(style.lineHeight),
                };
            })
        );
        for (const metric of metrics) {
            expect(
                metric.scrollWidth,
                `${metric.text} is clipped`
            ).toBeLessThanOrEqual(metric.clientWidth + 1);
            expect(
                metric.height,
                `${metric.text} exceeds two lines`
            ).toBeLessThanOrEqual(metric.lineHeight * 2 + 1);
        }
    });

    test('keeps gallery text at 4.5:1 contrast over the sky gradient', async ({
        page,
    }) => {
        await seedSignedOutProgress(page);
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto('/en/endings?story=train_adventure');
        await expect(page.getByTestId('endings-summary')).toContainText(
            '5 / 39'
        );
        const found = foundCardByName(page, 'A New Life Begins');
        await expectReadable(
            page,
            page.getByTestId('endings-summary').getByText(/Reach an ending/)
        );
        await expectReadable(page, page.getByText('Ending 2', { exact: true }));
        await expectReadable(
            page,
            page.getByText('???', { exact: true }).first()
        );
        await expectReadable(
            page,
            found.getByRole('heading', { name: 'A New Life Begins' })
        );
        await expectReadable(page, found.getByText('Act 48', { exact: true }));
        await expectReadable(
            page,
            found.getByRole('link', { name: /Read again/ })
        );
        await expectReadable(
            page,
            page.getByTestId('ending-header').getByText(/2 of 26 endings found/)
        );
        await expectReadable(
            page,
            page.getByTestId('endings-rail').getByText('Sagas')
        );

        await page.goto('/en/endings?story=demon_lord_is_hiring');
        const banner = page.getByText('All endings found', { exact: true });
        await expect(banner).toBeVisible();
        await expectReadable(page, banner);

        await page.goto('/en/endings?story=dont_save_me_before_midnight');
        const start = page.getByRole('link', { name: 'Start reading' });
        await expect(start).toBeVisible();
        await expectReadable(page, start);

        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto('/en/endings?story=train_adventure');
        const chips = page.getByTestId('endings-chips');
        await expect(chips).toBeVisible();
        await expectReadable(page, chips.getByText('Sagas'));
        await expectReadable(
            page,
            chips.getByRole('button', { name: /One Pot Before Dawn/ })
        );
    });
});

test.describe('Reader ending screen', () => {
    for (const locale of ['en', 'zh', 'ja'] as const) {
        test(`shows NEW and the found count on first and later reaches in ${locale}`, async ({
            page,
        }) => {
            const t = getTranslations(locale);
            const expected = EXPECTED_ENDING_TEXT[locale];
            await failEndingAvatars(page);
            const dialog = await openGroundFloorEnding(page, locale);
            await expect(
                dialog.getByText(expected.kindAct4, { exact: true })
            ).toBeVisible();
            await expect(
                dialog.getByTestId('ending-avatar-fallback')
            ).toBeVisible();
            const badge = dialog.getByTestId('reader-ending-new');
            await expect(badge).toBeVisible();
            await expect(badge).toHaveText(expected.newBadge);
            const count = dialog.getByTestId('reader-ending-count');
            await expect(count).toBeVisible();
            await expect(count).toHaveText(expected.found1Of2);

            // A reload keeps the found count but drops the one-shot NEW badge.
            await page.reload();
            const complete = page.getByRole('button', {
                name: t.reader.complete,
                exact: true,
            });
            await expect(complete).toBeVisible();
            await complete.click();
            await expect(dialog).toBeVisible();
            await expect(
                dialog.getByText(expected.kindAct4, { exact: true })
            ).toBeVisible();
            await expect(count).toBeVisible();
            await expect(count).toHaveText(expected.found1Of2);
            await expect(badge).toHaveCount(0);
        });
    }

    for (const locale of ['en', 'zh', 'ja'] as const) {
        test(`counts an earlier ending toward the found total in ${locale}`, async ({
            page,
        }) => {
            const expected = EXPECTED_ENDING_TEXT[locale];
            await seedProgress(page, {
                [ELEVATOR_STORY_ID]: {
                    sceneId: OTHER_ELEVATOR_ENDING,
                    dialogueIndex: 0,
                    updatedAt: Date.now(),
                    finished: true,
                    endings: [OTHER_ELEVATOR_ENDING],
                },
            });
            await failEndingAvatars(page);
            const dialog = await openGroundFloorEnding(page, locale);
            const badge = dialog.getByTestId('reader-ending-new');
            await expect(badge).toBeVisible();
            await expect(badge).toHaveText(expected.newBadge);
            const count = dialog.getByTestId('reader-ending-count');
            await expect(count).toBeVisible();
            await expect(count).toHaveText(expected.found2Of2);
        });
    }

    test('does not count or save an unsaved shared replay reach', async ({
        page,
    }) => {
        const t = getTranslations('en');
        await failEndingAvatars(page);
        await page.goto(
            `/en/replay?story=${ELEVATOR_STORY_ID}` +
                `&scene=${GROUND_FLOOR_SCENE}` +
                `&dialogue=${b1aAct4Scene.length}&replay=1`
        );
        await expect(page.getByTestId('reader-ready')).toBeVisible({
            timeout: 30_000,
        });
        await page
            .getByRole('button', { name: t.reader.complete, exact: true })
            .click();

        const dialog = page.getByRole('dialog', {
            name: EXPECTED_ENDING_TEXT.en.title,
            exact: true,
        });
        await expect(dialog).toBeVisible();
        await expect(dialog.getByTestId('reader-ending-new')).toHaveCount(0);
        await expect(dialog.getByTestId('reader-ending-count')).toHaveCount(0);
        expect(
            await page.evaluate(key => localStorage.getItem(key), PROGRESS_KEY)
        ).toBeNull();
    });

    for (const locale of ['en', 'zh', 'ja'] as const) {
        test(`links the ending screen to the ${locale} endings gallery`, async ({
            page,
        }) => {
            const t = getTranslations(locale);
            await failEndingAvatars(page);
            const dialog = await openGroundFloorEnding(page, locale);
            const viewAll = dialog.getByRole('link', {
                name: t.reader.viewAllEndings,
            });
            await expect(viewAll).toBeVisible();
            await viewAll.click();
            await expect(page).toHaveURL(
                `/${locale}/endings?story=${ELEVATOR_STORY_ID}`
            );
            const card = foundCardByName(
                page,
                EXPECTED_ENDING_TEXT[locale].title
            );
            await expect(card).toHaveCount(1);
            await expect(card).toBeVisible();
        });
    }

    test('keeps the plain ending dialog for an unlisted terminal scene', async ({
        page,
    }) => {
        const t = getTranslations('en');
        // "Ending Act 30" and "End of story!" are the en literals the dialog
        // renders for a terminal scene missing from the catalog endings list.
        await failEndingAvatars(page);
        await page.goto(
            `/en/reader?story=${TRAIN_STORY_ID}` +
                `&scene=${TRAIN_ACT_30}` +
                `&dialogue=${act30Scene.length}`
        );
        await expect(page.getByTestId('reader-ready')).toBeVisible({
            timeout: 30_000,
        });
        await page
            .getByRole('button', { name: t.reader.complete, exact: true })
            .click();
        const dialog = page.getByRole('dialog', {
            name: 'Ending Act 30',
            exact: true,
        });
        await expect(dialog).toBeVisible();
        await expect(
            dialog.getByText('End of story!', { exact: true })
        ).toBeVisible();
        await expect(
            dialog.getByRole('link', { name: t.reader.viewAllEndings })
        ).toHaveCount(0);
        // No ending card at all: one combined selector so an avatar image
        // erroring into its fallback between two separate checks cannot
        // satisfy the negative assertion.
        await expect(
            dialog.locator(
                '[data-testid="ending-avatar-fallback"], ' +
                    '[data-testid="ending-avatar-img"]'
            )
        ).toHaveCount(0);
        await expect(dialog.getByTestId('reader-ending-new')).toHaveCount(0);
        await expect(dialog.getByTestId('reader-ending-count')).toHaveCount(0);
    });

    test('keeps the ending dialog reachable on phones', async ({ page }) => {
        test.skip(!isPhone(page), 'phone layout only');
        const t = getTranslations('en');
        await failEndingAvatars(page);
        const dialog = await openGroundFloorEnding(page, 'en');
        await expectNoHorizontalOverflow(page);
        // The dialog lives in a fixed scrollable overlay, so also compare the
        // overlay's own scroll and client widths — document-level overflow
        // checks cannot see content spilling inside it.
        const overlay = dialog.locator('xpath=..');
        const { scrollWidth, clientWidth } = await overlay.evaluate(
            element => ({
                scrollWidth: element.scrollWidth,
                clientWidth: element.clientWidth,
            })
        );
        expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
        await overlay.evaluate(element => {
            element.scrollTop = element.scrollHeight;
        });
        const backToStories = dialog.getByRole('link', {
            name: t.reader.backToStories,
        });
        await expectWithinViewport(page, backToStories);
    });

    test('keeps ending dialog controls reachable on a short viewport', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 740, height: 360 });
        const t = getTranslations('en');
        await failEndingAvatars(page);
        const dialog = await openGroundFloorEnding(page, 'en');
        const overlay = dialog.locator('xpath=..');
        const closeButton = dialog.getByRole('button', {
            name: t.reader.closeEnding,
        });
        const storyTitle = dialog.getByText('The Elevator Game', {
            exact: true,
        });
        const backToStories = dialog.getByRole('link', {
            name: t.reader.backToStories,
        });
        await overlay.evaluate(element => {
            element.scrollTop = 0;
        });
        await expectWithinViewport(page, closeButton);
        await expectWithinViewport(page, storyTitle);
        await overlay.evaluate(element => {
            element.scrollTop = element.scrollHeight;
        });
        await expectWithinViewport(page, backToStories);
    });
});

const LOCALE_CASES = [
    {
        locale: 'en',
        heading: 'Endings',
        name: 'A New Life',
        kind: 'Epilogue',
        progressHeading: 'My Progress',
        viewAll: 'View all ›',
    },
    {
        locale: 'zh',
        heading: '結局',
        name: '新的人生',
        kind: '尾聲',
        progressHeading: '我的進度',
        viewAll: '查看全部 ›',
    },
    {
        locale: 'ja',
        heading: 'エンディング',
        name: '新たな人生',
        kind: 'エピローグ',
        progressHeading: 'マイプログレス',
        viewAll: 'すべて見る ›',
    },
] as const;

for (const localeCase of LOCALE_CASES) {
    test(`renders the gallery and My Progress View all link in ${localeCase.locale}`, async ({
        page,
    }) => {
        await seedSignedOutProgress(page);
        await page.goto(`/${localeCase.locale}/endings?story=train_adventure`);

        await expect(
            page.getByRole('heading', {
                name: localeCase.heading,
                level: 1,
            })
        ).toBeVisible();
        const epilogue = foundCardByName(page, localeCase.name);
        await expect(epilogue).toHaveCount(1);
        await expect(epilogue).toBeVisible();
        await expect(epilogue).toContainText(localeCase.kind);
        await expectNoLockedTitlesInPage(page);

        await page.goto(`/${localeCase.locale}/progress`);
        await expect(
            page.getByRole('heading', {
                name: localeCase.progressHeading,
                level: 1,
            })
        ).toBeVisible();
        const viewAll = page
            .locator('a')
            .filter({ has: page.getByTestId('count-endings') });
        await expect(viewAll).toContainText(localeCase.viewAll);
        await expect(viewAll).toHaveAttribute(
            'href',
            `/${localeCase.locale}/endings`
        );
        await viewAll.click();
        await expect(page).toHaveURL(`/${localeCase.locale}/endings`);
        await expect(
            page.getByRole('heading', {
                name: localeCase.heading,
                level: 1,
            })
        ).toBeVisible();
        await expect(page.getByTestId('endings-summary')).toContainText(
            '5 / 39'
        );
    });
}
