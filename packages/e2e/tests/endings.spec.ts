import { expect, test, type Page } from '@playwright/test';
import { STORY_CATALOG } from '@aquila/stories/catalog';
import { scene as act48Scene } from '../../stories/src/generated/trainAdventure/scenes/b1a_b2a_b3a_b4a_act48';

const PROGRESS_KEY = 'aquila:storyProgress:v1';
const TRAIN_STORY_ID = 'train_adventure';
const DEMON_STORY_ID = 'demon_lord_is_hiring';
const TRAIN_ACT_48 = 'b1a_b2a_b3a_b4a_act48';
const TRAIN_EPILOGUE = 'b1b_b2c_actEpilogue';
const TRAIN_ACT_30 = 'b1b_b2b_b3a_act30';
const DEMON_ENDINGS = ['b1a_act3', 'b1b_act3', 'b1c_act3'] as const;
const HOUR = 60 * 60 * 1000;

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

function foundCardByName(page: Page, name: string) {
    return page.getByTestId('ending-card-found').filter({
        has: page.getByRole('heading', { name, exact: true }),
    });
}

function isPhone(page: Page): boolean {
    return (page.viewportSize()?.width ?? 1280) < 1024;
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

        const readAgain = act48.getByRole('link', { name: 'Read again' });
        await expect(readAgain).toHaveAttribute(
            'href',
            '/en/reader?story=train_adventure&scene=b1a_b2a_b3a_b4a_act48&dialogue=1'
        );
        await readAgain.click();
        await expect(page).toHaveURL(
            /\/en\/reader\?story=train_adventure&scene=b1a_b2a_b3a_b4a_act48&dialogue=1/
        );
        const ready = page.getByTestId('reader-ready');
        await expect(ready).toBeVisible({ timeout: 30_000 });
        await expect(
            ready
                .locator('.passage-visible')
                .getByText(act48Scene[0].dialogue, { exact: false })
        ).toBeVisible();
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
