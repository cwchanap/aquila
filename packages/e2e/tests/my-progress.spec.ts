import { expect, test, type Page } from '@playwright/test';
import { STORY_CATALOG } from '@aquila/stories/catalog';
import { trainAdventureFlow } from '../../stories/src/generated/trainAdventure/flow';
import { scene as branch8aAct71 } from '../../stories/src/generated/trainAdventure/scenes/b1b_b2a_b3b_b4a_b5a_b6b_b7a_b8a_act71';
import { scene as branch8aAct72 } from '../../stories/src/generated/trainAdventure/scenes/b1b_b2a_b3b_b4a_b5a_b6b_b7a_b8a_act72';
import { scene as branch8aAct76 } from '../../stories/src/generated/trainAdventure/scenes/b1b_b2a_b3b_b4a_b5a_b6b_b7a_b8a_act76';
import { scene as branch8aEpilogue } from '../../stories/src/generated/trainAdventure/scenes/b1b_b2a_b3b_b4a_b5a_b6b_b7a_b8a_actEpilogue';

const PROGRESS_KEY = 'aquila:storyProgress:v1';
const TRAIN_STORY_ID = 'train_adventure';
const BRANCH_8A_ACT71 = 'b1b_b2a_b3b_b4a_b5a_b6b_b7a_b8a_act71';
const BRANCH_8A_ACT72 = 'b1b_b2a_b3b_b4a_b5a_b6b_b7a_b8a_act72';
const BRANCH_8A_ACT76 = 'b1b_b2a_b3b_b4a_b5a_b6b_b7a_b8a_act76';
const BRANCH_8A_EPILOGUE = 'b1b_b2a_b3b_b4a_b5a_b6b_b7a_b8a_actEpilogue';
const BRANCH_8A_SEQUENCE = [
    BRANCH_8A_ACT71,
    BRANCH_8A_ACT72,
    'b1b_b2a_b3b_b4a_b5a_b6b_b7a_b8a_act73',
    'b1b_b2a_b3b_b4a_b5a_b6b_b7a_b8a_act74',
    'b1b_b2a_b3b_b4a_b5a_b6b_b7a_b8a_act75',
    BRANCH_8A_ACT76,
    BRANCH_8A_EPILOGUE,
] as const;

const sceneUrl = (sceneId: string) => new RegExp(`[?&]scene=${sceneId}(?:&|$)`);
const dialogueUrl = (line: number) => new RegExp(`[?&]dialogue=${line}(?:&|$)`);

function flowSceneNode(sceneId: string) {
    const node = trainAdventureFlow.nodes.find(
        entry => entry.kind === 'scene' && entry.sceneId === sceneId
    );
    expect(node, `missing compiled scene ${sceneId}`).toBeDefined();
    return node;
}

function expectBranch8aCompiledPath() {
    for (const [index, sceneId] of BRANCH_8A_SEQUENCE.entries()) {
        const next = BRANCH_8A_SEQUENCE[index + 1] ?? null;
        expect(flowSceneNode(sceneId)?.next ?? null).toBe(next);
    }
    expect(
        BRANCH_8A_SEQUENCE.filter(
            sceneId => (flowSceneNode(sceneId)?.next ?? null) === null
        )
    ).toEqual([BRANCH_8A_EPILOGUE]);

    const trainEntry = STORY_CATALOG.find(entry => entry.id === TRAIN_STORY_ID);
    expect(trainEntry?.stats.terminalSceneIds).toContain(BRANCH_8A_EPILOGUE);
    expect(trainEntry?.stats.terminalSceneIds).not.toContain(BRANCH_8A_ACT71);
}

function seedStaleBranch8aEnding(page: Page) {
    return page.addInitScript(
        ({ key, sceneId, dialogueIndex }) => {
            localStorage.setItem('aquila:reader-typing-speed:v1', 'instant');
            if (localStorage.getItem(key) !== null) return;
            localStorage.setItem(
                key,
                JSON.stringify({
                    train_adventure: {
                        sceneId,
                        dialogueIndex,
                        updatedAt: Date.now(),
                        finished: true,
                        endings: [sceneId],
                        visited: [sceneId],
                    },
                })
            );
        },
        {
            key: PROGRESS_KEY,
            sceneId: BRANCH_8A_ACT71,
            dialogueIndex: branch8aAct71.length - 1,
        }
    );
}

async function expectVisibleLine(page: Page, text: string) {
    await expect(
        page
            .getByTestId('reader-ready')
            .locator('.passage-visible')
            .getByText(text, { exact: false })
    ).toBeVisible({ timeout: 15_000 });
}

async function advanceToNextScene(page: Page, nextSceneId: string) {
    const next = page.getByRole('button', {
        name: 'Next Scene',
        exact: true,
    });
    await expect(next).toBeVisible();
    await next.click();
    await expect(page).toHaveURL(sceneUrl(nextSceneId));
    await expect(page).toHaveURL(dialogueUrl(1));
}

function seedSignedOutProgress(page: Page) {
    return page.addInitScript(key => {
        if (localStorage.getItem(key) !== null) return;
        const now = Date.now();
        localStorage.setItem(
            key,
            JSON.stringify({
                the_seventh_mirror: {
                    sceneId: 'ch2_act1',
                    dialogueIndex: 9,
                    updatedAt: now - 2 * 60 * 60 * 1000,
                    finished: false,
                    endings: [],
                },
                elevator_game: {
                    sceneId: 'b1a_act4',
                    dialogueIndex: 9,
                    updatedAt: now - 24 * 60 * 60 * 1000,
                    finished: true,
                    endings: ['b1a_act4'],
                },
            })
        );
    }, PROGRESS_KEY);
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

test.describe('My Progress signed out', () => {
    test('shows the empty local view with a sign-in tip and no cloud calls', async ({
        page,
    }) => {
        const apiCalls = watchProgressApi(page);
        await page.goto('/en/progress');

        await expect(
            page.getByRole('heading', { name: 'My Progress' })
        ).toBeVisible();
        const saveCard = page.getByTestId('save-card');
        await expect(saveCard).toContainText('Saved in this browser only');
        await expect(
            saveCard.getByRole('link', { name: 'Sign in' })
        ).toHaveAttribute('href', '/en/login');

        await expect(
            page.getByRole('heading', { name: 'Nothing read yet' })
        ).toBeVisible();
        await expect(
            page.getByRole('link', { name: 'Browse stories' })
        ).toHaveAttribute('href', '/en/stories');
        await expect(page.getByTestId('count-started')).toHaveCount(0);
        await expect(
            page.getByRole('link', { name: 'Go back to the previous page' })
        ).toHaveAttribute('href', '/en/');
        expect(apiCalls).toEqual([]);
    });

    test('lists saved places most recent first with counts, statuses and actions', async ({
        page,
    }) => {
        await seedSignedOutProgress(page);
        const apiCalls = watchProgressApi(page);
        await page.goto('/en/progress');

        const saveCard = page.getByTestId('save-card');
        await expect(saveCard).toContainText('Saved in this browser only');
        await expect(
            saveCard.getByRole('link', { name: 'Sign in' })
        ).toHaveAttribute('href', '/en/login');

        await expect(page.getByTestId('count-started')).toContainText('2');
        await expect(page.getByTestId('count-started')).toContainText('/ 8');
        await expect(page.getByTestId('count-finished')).toContainText('1');
        await expect(page.getByTestId('count-endings')).toContainText('1');
        await expect(page.getByTestId('count-endings')).toContainText('/ 39');

        await expect(
            page.getByRole('heading', { name: 'Your stories' })
        ).toBeVisible();
        await expect(page.getByText('Most recent first')).toBeVisible();

        const rows = page.locator('a[data-story-id]');
        await expect(rows).toHaveCount(2);
        await expect(rows.nth(0)).toHaveAttribute(
            'data-story-id',
            'the_seventh_mirror'
        );
        await expect(rows.nth(1)).toHaveAttribute(
            'data-story-id',
            'elevator_game'
        );

        const mirror = rows.nth(0);
        await expect(mirror).toHaveAccessibleName(
            'The Seventh Mirror Continue'
        );
        await expect(mirror).toContainText('Chapter 2 of 28');
        await expect(mirror).toContainText('Last read 2 hours ago');
        await expect(mirror).toContainText('Continue');
        await expect(mirror).toHaveAttribute(
            'href',
            '/en/reader?story=the_seventh_mirror&scene=ch2_act1&dialogue=10'
        );

        const elevator = rows.nth(1);
        await expect(elevator).toHaveAccessibleName(
            'The Elevator Game Read again'
        );
        await expect(elevator).toContainText('1 of 2 endings');
        await expect(elevator).toContainText('Last read yesterday');
        await expect(elevator).toContainText('Read again');
        await expect(elevator).toHaveAttribute(
            'href',
            '/en/reader?story=elevator_game&restart=1'
        );

        const browse = page.getByTestId('browse-stories');
        await expect(browse).toContainText('6 not started yet');
        await expect(browse).toHaveAttribute('href', '/en/stories');
        expect(apiCalls).toEqual([]);
    });

    test('continues a saved place from its row link at the restored line', async ({
        page,
    }) => {
        await seedSignedOutProgress(page);
        await page.goto('/en/progress');

        await page.locator('a[data-story-id="the_seventh_mirror"]').click();
        await expect(page).toHaveURL(
            /\/en\/reader\?story=the_seventh_mirror&scene=ch2_act1&dialogue=10/
        );
        const ready = page.getByTestId('reader-ready');
        await expect(ready).toBeVisible({ timeout: 30_000 });
        await expect(
            ready.locator('.passage-visible').getByText(/她轉向車廂前後/)
        ).toBeVisible();
    });

    test('restarts a finished story from its row link at the start', async ({
        page,
    }) => {
        await seedSignedOutProgress(page);
        await page.goto('/en/progress');

        await page.locator('a[data-story-id="elevator_game"]').click();
        await expect(page).toHaveURL(
            /\/en\/reader\?story=elevator_game&restart=1/
        );
        const ready = page.getByTestId('reader-ready');
        await expect(ready).toBeVisible({ timeout: 30_000 });
        await expect(
            ready.locator('.passage-visible').getByText('1:58 a.m.')
        ).toBeVisible();
    });

    test('opens story selection from the browse link', async ({ page }) => {
        await seedSignedOutProgress(page);
        await page.goto('/en/progress');

        await page.getByTestId('browse-stories').click();
        await expect(page).toHaveURL('/en/stories');
        await expect(
            page.getByRole('heading', { name: 'Select Your Story' })
        ).toBeVisible();
    });

    test('omits the last-read label for records without a real read time', async ({
        page,
    }) => {
        await page.addInitScript(key => {
            localStorage.setItem(
                key,
                JSON.stringify({
                    train_adventure: {
                        sceneId: 'act2',
                        dialogueIndex: 4,
                        updatedAt: 0,
                        finished: false,
                        endings: [],
                    },
                })
            );
        }, PROGRESS_KEY);
        await page.goto('/en/progress');

        const row = page.locator('a[data-story-id="train_adventure"]');
        await expect(row).toHaveAttribute(
            'href',
            '/en/reader?story=train_adventure&scene=act2&dialogue=5'
        );
        await expect(row).not.toContainText('Last read');
    });

    test('keeps a finished story counted after it is restarted', async ({
        page,
    }) => {
        await seedSignedOutProgress(page);
        await page.goto('/en/progress');

        await page.locator('a[data-story-id="elevator_game"]').click();
        const ready = page.getByTestId('reader-ready');
        await expect(ready).toBeVisible({ timeout: 30_000 });
        await expect(
            ready.locator('.passage-visible').getByText('1:58 a.m.')
        ).toBeVisible();

        await page.goto('/en/progress');

        await expect(page.getByTestId('count-finished')).toContainText('1');
        await expect(page.getByTestId('count-endings')).toContainText('1');
        const row = page.locator('a[data-story-id="elevator_game"]');
        await expect(row).toContainText('1 of 2 endings');
        await expect(row).toContainText('Continue');
        await expect(row).toHaveAttribute(
            'href',
            '/en/reader?story=elevator_game&scene=act1&dialogue=1'
        );
    });

    test('continues a stale branch 8a ending through the epilogue path', async ({
        page,
    }) => {
        test.setTimeout(90_000);
        expectBranch8aCompiledPath();
        await seedStaleBranch8aEnding(page);
        await page.goto('/en/progress');

        const row = page.locator('a[data-story-id="train_adventure"]');
        await expect(row).toContainText('In progress');
        await expect(row).toContainText('Continue');
        await expect(row).toHaveAttribute(
            'href',
            `/en/reader?story=train_adventure&scene=${BRANCH_8A_ACT71}&dialogue=${branch8aAct71.length}`
        );

        await row.click();
        const ready = page.getByTestId('reader-ready');
        await expect(ready).toBeVisible({ timeout: 30_000 });
        await expect(page).toHaveURL(sceneUrl(BRANCH_8A_ACT71));
        await expect(page).toHaveURL(dialogueUrl(branch8aAct71.length));
        await expectVisibleLine(
            page,
            branch8aAct71[branch8aAct71.length - 1].dialogue
        );

        await advanceToNextScene(page, BRANCH_8A_ACT72);
        await expectVisibleLine(page, branch8aAct72[0].dialogue);
        await expect
            .poll(async () =>
                page.evaluate(
                    key =>
                        JSON.parse(localStorage.getItem(key) ?? '{}')
                            .train_adventure?.finished,
                    PROGRESS_KEY
                )
            )
            .toBe(false);

        await page.goto(
            `/en/reader?story=train_adventure&scene=${BRANCH_8A_ACT76}&dialogue=${branch8aAct76.length}`
        );
        await expect(ready).toBeVisible({ timeout: 30_000 });
        await expectVisibleLine(
            page,
            branch8aAct76[branch8aAct76.length - 1].dialogue
        );

        await advanceToNextScene(page, BRANCH_8A_EPILOGUE);
        await expectVisibleLine(page, branch8aEpilogue[0].dialogue);

        await page.goto(
            `/en/reader?story=train_adventure&scene=${BRANCH_8A_EPILOGUE}&dialogue=${branch8aEpilogue.length}`
        );
        await expect(ready).toBeVisible({ timeout: 30_000 });
        await expectVisibleLine(
            page,
            branch8aEpilogue[branch8aEpilogue.length - 1].dialogue
        );
        await expect
            .poll(async () =>
                page.evaluate(key => {
                    const record = JSON.parse(
                        localStorage.getItem(key) ?? '{}'
                    ).train_adventure;
                    return {
                        sceneId: record?.sceneId,
                        dialogueIndex: record?.dialogueIndex,
                        finished: record?.finished,
                        endings: record?.endings ?? [],
                    };
                }, PROGRESS_KEY)
            )
            .toEqual({
                sceneId: BRANCH_8A_EPILOGUE,
                dialogueIndex: branch8aEpilogue.length - 1,
                finished: true,
                endings: expect.arrayContaining([BRANCH_8A_EPILOGUE]),
            });

        await page.goto('/en/progress');
        await expect(page.getByTestId('count-endings')).toContainText('1');
        await expect(row).toContainText('Finished · 1 of 26 endings');
        await expect(row).toContainText('Read again');
    });
});

test.describe('My Progress localized', () => {
    test('renders the populated view in Chinese', async ({ page }) => {
        await seedSignedOutProgress(page);
        await page.goto('/zh/progress');

        await expect(
            page.getByRole('heading', { name: '我的進度' })
        ).toBeVisible();
        const saveCard = page.getByTestId('save-card');
        await expect(saveCard).toContainText('僅儲存在此瀏覽器');
        await expect(
            saveCard.getByRole('link', { name: '登入' })
        ).toHaveAttribute('href', '/zh/login');

        const mirror = page.locator('a[data-story-id="the_seventh_mirror"]');
        await expect(mirror).toContainText('神鏡七日');
        await expect(mirror).toContainText('第 2 章，共 28 章');
        await expect(mirror).toContainText('小時前');
        await expect(mirror).toContainText('繼續');
        await expect(mirror).toHaveAttribute(
            'href',
            '/zh/reader?story=the_seventh_mirror&scene=ch2_act1&dialogue=10'
        );

        const browse = page.getByTestId('browse-stories');
        await expect(browse).toContainText('還有 6 個故事未開始');
        await expect(browse).toHaveAttribute('href', '/zh/stories');
    });

    test('renders the empty view in Japanese', async ({ page }) => {
        await page.goto('/ja/progress');

        await expect(
            page.getByRole('heading', { name: 'マイプログレス' })
        ).toBeVisible();
        const saveCard = page.getByTestId('save-card');
        await expect(saveCard).toContainText('このブラウザにのみ保存');
        await expect(
            saveCard.getByRole('link', { name: 'ログイン' })
        ).toHaveAttribute('href', '/ja/login');
        await expect(
            page.getByRole('heading', { name: 'まだ読んでいません' })
        ).toBeVisible();
        await expect(
            page.getByRole('link', { name: '物語を探す' })
        ).toHaveAttribute('href', '/ja/stories');
    });
});

test.describe('Retired routes', () => {
    test('the removed character-setup route returns 404', async ({ page }) => {
        const response = await page.goto('/en/characters');
        expect(response?.status()).toBe(404);
    });
});
