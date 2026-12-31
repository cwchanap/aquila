import { expect, test, type Locator, type Page } from '@playwright/test';
import {
    StoriesPage,
    VisualReaderPage,
    openCrossroads,
    selectCrossroadsRoute,
} from './utils';

const READER_PATH =
    '/en/reader?story=the_seventh_mirror&scene=ch1_act2&dialogue=';
const MIO_OBJECT =
    '**/vn/objects/6556ca83ebbe31cbc236d0c1ce3d544a1d1cfa0ec627852a12e3259feb8ca4c1.webp';
const SECOND_BACKGROUND_OBJECT =
    '**/vn/objects/8bfdc7f3c41049680918be340114f37ed433763672369c86c84ef620b1d8aaba.webp';

function dialogueUrl(line: number): RegExp {
    return new RegExp(`[?&]dialogue=${line}(?:&|$)`);
}

async function expectCanonicalVisualLine(
    page: Page,
    line: number
): Promise<void> {
    await expect(page).toHaveURL(dialogueUrl(line));
    await expect(
        page
            .getByTestId('visual-novel-reader')
            .getByText(new RegExp(`^Page ${line} of \\d+$`))
    ).toBeVisible();
}

async function swapVisualToTextAndBack(
    page: Page,
    line: number
): Promise<void> {
    const visual = new VisualReaderPage(page);
    await visual.chooseMode('Text');
    await expect(page.getByTestId('visual-novel-reader')).not.toBeAttached();
    await expect(page).toHaveURL(dialogueUrl(line));

    await visual.chooseMode('Visual Novel');
    await expectCanonicalVisualLine(page, line);
}

async function openAndCloseVisualBacklog(page: Page): Promise<void> {
    const trigger = page.getByRole('button', { name: 'Open history' });
    await trigger.click();

    const backlog = page.getByRole('dialog', { name: 'History' });
    await expect(backlog).toBeVisible();
    const close = backlog.getByRole('button', { name: 'Close history' });
    await expect(close).toBeFocused();
    await close.click();

    await expect(backlog).not.toBeAttached();
    await expect(trigger).toBeFocused();
}

async function paintedImageBox(locator: Locator) {
    const box = await locator.evaluate((img: HTMLImageElement) => {
        const frame = img.getBoundingClientRect();
        if (!img.naturalWidth || !img.naturalHeight) return null;
        const scale = Math.min(
            frame.width / img.naturalWidth,
            frame.height / img.naturalHeight
        );
        const width = img.naturalWidth * scale;
        const height = img.naturalHeight * scale;
        return {
            x: frame.x + (frame.width - width) / 2,
            y: frame.y + (frame.height - height) / 2,
            width,
            height,
        };
    });
    expect(box).not.toBeNull();
    return box!;
}

function boxesOverlap(
    left: NonNullable<Awaited<ReturnType<Locator['boundingBox']>>>,
    right: NonNullable<Awaited<ReturnType<Locator['boundingBox']>>>
): boolean {
    return (
        left.x < right.x + right.width &&
        left.x + left.width > right.x &&
        left.y < right.y + right.height &&
        left.y + left.height > right.y
    );
}

async function expectReadyPortraitsInsideViewport(page: Page): Promise<void> {
    const visual = new VisualReaderPage(page);
    const viewport = page.viewportSize();
    expect(viewport).not.toBeNull();
    if (!viewport) return;

    const count = await visual.readyPortraits.count();
    expect(
        count,
        'at least one ready portrait is rendered'
    ).toBeGreaterThanOrEqual(1);
    for (let index = 0; index < count; index += 1) {
        const box = await visual.readyPortraits.nth(index).boundingBox();
        expect(box).not.toBeNull();
        if (!box) continue;
        expect(
            box.width,
            `portrait ${index} has measurable width`
        ).toBeGreaterThan(0);
        expect(
            box.height,
            `portrait ${index} has measurable height`
        ).toBeGreaterThan(0);
        expect(box.x).toBeGreaterThanOrEqual(-1);
        expect(box.y).toBeGreaterThanOrEqual(-1);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
        expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
    }
}

test.describe('Visual novel reader', () => {
    test('renders Yuma left, swaps Mio in right, and returns Yuma left through line 8', async ({
        page,
    }) => {
        const visual = new VisualReaderPage(page);
        await visual.goto(6);

        await expect(visual.root).toHaveAttribute(
            'data-visual-release-state',
            'ready'
        );
        await expect(visual.activeBackground).toHaveAttribute(
            'data-bg-state',
            'ready'
        );
        await expect(visual.leftPortrait).toHaveAttribute(
            'data-portrait-state',
            'ready'
        );
        await expect(visual.leftPortrait).toHaveAttribute(
            'data-portrait-active',
            'true'
        );
        await expect(visual.rightPortrait).toHaveAttribute(
            'data-portrait-state',
            'omitted'
        );

        await visual.root.click();

        await expectCanonicalVisualLine(page, 7);
        await expect(visual.leftPortrait).toHaveAttribute(
            'data-portrait-state',
            'ready'
        );
        await expect(visual.rightPortrait).toHaveAttribute(
            'data-portrait-state',
            'ready'
        );
        await expect(visual.rightPortrait).toHaveAttribute(
            'data-portrait-active',
            'true'
        );

        // Physical side anchoring at line 7 (both portraits ready): the left
        // slot's center sits in the left half of the viewport, the right
        // slot's in the right half (±2px tolerance).
        const viewportWidth = page.viewportSize()!.width;
        const leftBox = await visual.leftPortrait.boundingBox();
        const rightBox = await visual.rightPortrait.boundingBox();
        expect(leftBox, 'left portrait is measurable at line 7').not.toBe(null);
        expect(rightBox, 'right portrait is measurable at line 7').not.toBe(
            null
        );
        if (leftBox && rightBox) {
            expect(leftBox.x + leftBox.width / 2).toBeLessThanOrEqual(
                viewportWidth / 2 + 2
            );
            expect(rightBox.x + rightBox.width / 2).toBeGreaterThanOrEqual(
                viewportWidth / 2 - 2
            );
        }

        // Let line 7 finish typing so the next click advances instead of
        // skipping the typewriter.
        const cursor = page.getByTestId('visual-typewriter-cursor');
        await expect(cursor).not.toBeAttached();

        await visual.root.click();

        await expectCanonicalVisualLine(page, 8);
        await expect(visual.leftPortrait).toHaveAttribute(
            'data-portrait-state',
            'ready'
        );
        await expect(visual.leftPortrait).toHaveAttribute(
            'data-portrait-active',
            'true'
        );
        await expect(visual.rightPortrait).toHaveAttribute(
            'data-portrait-state',
            'ready'
        );
        await expect(visual.rightPortrait).toHaveAttribute(
            'data-portrait-active',
            'false'
        );
    });

    test('reconstructs both slots on direct jumps to mid-scene lines', async ({
        page,
    }) => {
        const visual = new VisualReaderPage(page);

        await visual.goto(7);
        await expectCanonicalVisualLine(page, 7);
        await expect(visual.leftPortrait).toHaveAttribute(
            'data-portrait-state',
            'ready'
        );
        await expect(visual.rightPortrait).toHaveAttribute(
            'data-portrait-state',
            'ready'
        );
        await expect(visual.rightPortrait).toHaveAttribute(
            'data-portrait-active',
            'true'
        );

        await visual.goto(9);
        await expectCanonicalVisualLine(page, 9);
        await expect(visual.leftPortrait).toHaveAttribute(
            'data-portrait-state',
            'ready'
        );
        await expect(visual.rightPortrait).toHaveAttribute(
            'data-portrait-state',
            'ready'
        );
        await expect(visual.activePortrait).toHaveCount(0);
    });

    test('dims the inactive portrait and keeps the active speaker emphasized', async ({
        page,
    }) => {
        const visual = new VisualReaderPage(page);
        await visual.goto(7);
        await expect(visual.rightPortrait).toHaveAttribute(
            'data-portrait-active',
            'true'
        );
        // The active-speaker filter animates over 180ms; poll the computed
        // value instead of snapshotting mid-transition.
        await expect
            .poll(() =>
                visual.leftPortrait.evaluate(
                    el =>
                        el.ownerDocument.defaultView!.getComputedStyle(el)
                            .filter
                )
            )
            .toContain('brightness(0.55)');
        await expect
            .poll(() =>
                visual.rightPortrait.evaluate(
                    el =>
                        el.ownerDocument.defaultView!.getComputedStyle(el)
                            .filter
                )
            )
            .toContain('brightness(1)');
        await expect(visual.leftPortrait).toHaveCSS('opacity', '0.82');
        await expect(visual.rightPortrait).toHaveCSS('opacity', '1');
    });

    test('keeps the dialogue panel geometry stable across responsive viewports', async ({
        page,
    }) => {
        const viewports = [
            { width: 1280, height: 800, expectedHeight: 14.4 * 16 },
            { width: 390, height: 844, expectedHeight: 0.32 * 844 },
            { width: 844, height: 390, expectedHeight: 7.6 * 16 },
        ] as const;

        for (const viewport of viewports) {
            await page.setViewportSize(viewport);
            const visual = new VisualReaderPage(page);
            await visual.goto(6);

            const initialBox = await visual.dialogueBox.boundingBox();
            expect(
                initialBox,
                'dialogue box is measurable after navigation'
            ).not.toBe(null);
            if (!initialBox) continue;
            expect(
                initialBox.height,
                `minimum dialogue height at ${viewport.width}x${viewport.height}`
            ).toBeGreaterThanOrEqual(viewport.expectedHeight - 1);
            await expect(visual.dialogueBody).toBeVisible();
            await expect(visual.dialogueFooter).toBeVisible();

            // Deep links restore a nonzero line as already revealed. Advance
            // once and accept either a still-running typewriter or a naturally
            // completed short line; WebKit can finish line 7 before click()
            // resolves, so requiring the transient cursor is a timing race.
            const cursor = page.getByTestId('visual-typewriter-cursor');
            await expect(cursor).not.toBeAttached();
            await visual.root.click();
            await expect(page).toHaveURL(dialogueUrl(7));
            const wasTyping = await cursor.isVisible();
            if (!wasTyping) {
                await expect(
                    page
                        .locator('.passage-visible')
                        .getByText('⋯⋯這是什麼？', { exact: true })
                ).toBeVisible();
            }
            const advancedBox = await visual.dialogueBox.boundingBox();
            expect(
                advancedBox,
                'dialogue box is measurable after advancing'
            ).not.toBe(null);
            if (!advancedBox) continue;
            if (wasTyping) {
                await visual.root.click();
                await expect(cursor).not.toBeAttached();
            }
            const completeBox = await visual.dialogueBox.boundingBox();
            expect(
                completeBox,
                'dialogue box is measurable after typing'
            ).not.toBe(null);
            if (!completeBox) continue;
            expect(
                Math.abs(completeBox.height - advancedBox.height),
                `completed height delta at ${viewport.width}x${viewport.height}`
            ).toBeLessThanOrEqual(1);
            await expect(visual.dialogueBody).toBeVisible();
            await expect(visual.dialogueFooter).toBeVisible();

            const historyBox = await page
                .getByRole('button', { name: 'Open history' })
                .boundingBox();
            expect(historyBox, 'History is measurable').not.toBe(null);
            if (!historyBox) continue;
            expect(historyBox.x).toBeGreaterThanOrEqual(
                completeBox.x + completeBox.width - historyBox.width - 16 - 1
            );
            expect(historyBox.x + historyBox.width).toBeLessThanOrEqual(
                completeBox.x + completeBox.width + 1
            );
            expect(historyBox.y).toBeGreaterThanOrEqual(completeBox.y - 1);
            expect(historyBox.y + historyBox.height).toBeLessThanOrEqual(
                completeBox.y + completeBox.height / 2
            );

            // Overlap behind the dialogue box is allowed; the portraits just
            // have to stay inside the viewport.
            await expect(visual.settingsButton).toBeVisible();
            await expect(visual.settingsButton).toBeEnabled();
            await expect(
                page.getByRole('button', { name: 'Continue' })
            ).toBeVisible();
            await expect(
                page.getByRole('button', { name: 'Continue' })
            ).toBeEnabled();
            await expectReadyPortraitsInsideViewport(page);
        }
    });

    test('crossfades line 10 to line 11 without clearing active', async ({
        page,
    }) => {
        let releaseSecondBackground = () => {};
        const secondBackgroundAllowed = new Promise<void>(resolve => {
            releaseSecondBackground = resolve;
        });
        await page.route(SECOND_BACKGROUND_OBJECT, async route => {
            await secondBackgroundAllowed;
            await route.continue();
        });
        const visual = new VisualReaderPage(page);
        try {
            await visual.goto(10);
            await expect(visual.activeBackground).toHaveAttribute(
                'data-bg-state',
                'ready'
            );
            const previousUrl =
                await visual.activeBackground.getAttribute('src');
            expect(previousUrl).not.toBeNull();

            await visual.root.click();

            await expectCanonicalVisualLine(page, 11);
            await expect(visual.stagingBackground).toHaveAttribute(
                'data-bg-state',
                'loading'
            );
            expect(await visual.activeBackground.getAttribute('src')).toBe(
                previousUrl
            );

            releaseSecondBackground();
            await expect(visual.activeBackground).toHaveAttribute(
                'data-bg-state',
                'ready'
            );
            await expect(visual.activeBackground).not.toHaveAttribute(
                'src',
                previousUrl ?? ''
            );
            await expect(visual.stagingBackground).toHaveAttribute(
                'data-bg-state',
                'omitted'
            );
        } finally {
            releaseSecondBackground();
        }
    });

    test('commits the new background when the browser skips the fade', async ({
        page,
    }) => {
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        const visual = new VisualReaderPage(page);
        await visual.goto(10);
        await expect(visual.activeBackground).toHaveAttribute(
            'data-bg-state',
            'ready'
        );
        const first = await visual.activeBackground.getAttribute('src');
        if (!first) throw new Error('Missing initial background');
        await page.addStyleTag({
            content:
                '[data-bg-layer="staging"] { transition: none !important; }',
        });
        await visual.root.click();
        await expectCanonicalVisualLine(page, 11);
        await expect(visual.activeBackground).not.toHaveAttribute('src', first);
        await expect(visual.stagingBackground).toHaveAttribute(
            'data-bg-state',
            'omitted'
        );
    });

    test('keeps dialogue 7 canonical through Text, Visual, and Text', async ({
        page,
    }) => {
        await page.addInitScript(() => {
            localStorage.setItem('aquila:reader-mode:v1', 'text');
        });
        await page.goto(`${READER_PATH}7`);
        const line = page
            .locator('.passage-visible')
            .getByText('⋯⋯這是什麼？', { exact: true });
        await expect(line).toBeVisible();
        await expect(page).toHaveURL(dialogueUrl(7));

        const visual = new VisualReaderPage(page);
        await visual.chooseMode('Visual Novel');
        await expectCanonicalVisualLine(page, 7);
        await expect(line).toBeVisible();

        await visual.chooseMode('Text');
        await expect(
            page.getByTestId('visual-novel-reader')
        ).not.toBeAttached();
        await expect(page).toHaveURL(dialogueUrl(7));
        await expect(line).toBeVisible();
    });

    test('switches mobile Text to Visual without changing the canonical line and restores Settings focus', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.addInitScript(() => {
            localStorage.setItem('aquila:reader-mode:v1', 'text');
        });
        await page.goto(`${READER_PATH}7`);
        await expect(page).toHaveURL(dialogueUrl(7));

        const menuButton = page.getByRole('button', { name: 'Open menu' });
        await menuButton.click();
        await page.getByRole('button', { name: 'Visual Novel' }).click();

        await expect(page.getByTestId('visual-novel-reader')).toBeVisible();
        await expect(page).toHaveURL(dialogueUrl(7));
        await expect(
            page.getByRole('button', { name: 'Open reader settings' })
        ).toBeFocused();
    });

    test('restores direct links through reload, back, and forward without mode swaps changing lines', async ({
        page,
    }) => {
        const visual = new VisualReaderPage(page);
        await visual.goto(6);
        await expectCanonicalVisualLine(page, 6);

        await page.goto(`${READER_PATH}7`);
        await expectCanonicalVisualLine(page, 7);
        await page.reload();
        await expectCanonicalVisualLine(page, 7);
        await swapVisualToTextAndBack(page, 7);

        await page.goBack();
        await expectCanonicalVisualLine(page, 6);
        await swapVisualToTextAndBack(page, 6);

        await page.goForward();
        await expectCanonicalVisualLine(page, 7);
    });

    test('keeps dialogue and controls usable when the next background returns 404', async ({
        page,
    }) => {
        await page.route(SECOND_BACKGROUND_OBJECT, route =>
            route.fulfill({ status: 404, body: 'missing' })
        );
        const visual = new VisualReaderPage(page);
        await visual.goto(10);
        await expect(visual.activeBackground).toHaveAttribute(
            'data-bg-state',
            'ready'
        );
        const previousUrl = await visual.activeBackground.getAttribute('src');
        expect(previousUrl).not.toBeNull();

        await visual.root.click();

        await expectCanonicalVisualLine(page, 11);
        const status = page.getByTestId('visual-status');
        await expect(status).toHaveText('Some visuals are unavailable');
        await expect(status).toHaveAttribute('aria-live', 'polite');
        await expect(visual.activeBackground).toHaveAttribute(
            'src',
            previousUrl!
        );
        await expect(
            page
                .locator('.passage-visible')
                .getByText('現在那面鏡子放在澪自己的桌上。', {
                    exact: true,
                })
        ).toBeVisible();
        await expect(
            page.getByRole('button', { name: 'Open history' })
        ).toBeEnabled();
        await visual.openSettings();
        await expect(
            visual.settingsDialog.getByRole('button', { name: 'Visual Novel' })
        ).toBeEnabled();
    });

    test('keeps the prior background and dialogue when portrait bytes are invalid', async ({
        page,
    }) => {
        let mioRequests = 0;
        await page.route(MIO_OBJECT, route => {
            mioRequests += 1;
            return route.fulfill({
                status: 200,
                contentType: 'image/webp',
                body: 'not-a-valid-webp',
            });
        });
        const visual = new VisualReaderPage(page);
        await visual.goto(6);
        await expect(visual.activeBackground).toHaveAttribute(
            'data-bg-state',
            'ready'
        );
        const previousUrl = await visual.activeBackground.getAttribute('src');
        expect(previousUrl).not.toBeNull();
        await expect(visual.leftPortrait).toHaveAttribute(
            'data-portrait-state',
            'ready'
        );
        const yumaUrl = await visual.leftPortrait.getAttribute('src');
        expect(yumaUrl).not.toBeNull();

        // Line 6's within-scene warm prefetch may already have probed Mio's
        // object. Reset the counter so the pin below covers only the reader's
        // own foreground request for the active line.
        mioRequests = 0;

        await visual.root.click();

        await expectCanonicalVisualLine(page, 7);
        await expect(visual.rightPortrait).toHaveAttribute(
            'data-portrait-state',
            'failed'
        );
        await expect(visual.leftPortrait).toHaveAttribute(
            'data-portrait-state',
            'ready'
        );
        await expect(visual.leftPortrait).toHaveAttribute('src', yumaUrl!);
        expect(mioRequests).toBe(1);
        const status = page.getByTestId('visual-status');
        await expect(status).toHaveText('Some visuals are unavailable');
        await expect(status).toHaveAttribute('aria-live', 'polite');
        await expect(visual.activeBackground).toHaveAttribute(
            'src',
            previousUrl!
        );
        await expect(
            page
                .locator('.passage-visible')
                .getByText('⋯⋯這是什麼？', { exact: true })
        ).toBeVisible();
        await expect(
            page.getByRole('button', { name: 'Open history' })
        ).toBeEnabled();

        // Let line 7 finish typing so the next click advances instead of
        // skipping the typewriter.
        const cursor = page.getByTestId('visual-typewriter-cursor');
        await expect(cursor).not.toBeAttached();

        await visual.root.click();

        await expectCanonicalVisualLine(page, 8);
        await expect(visual.rightPortrait).toHaveAttribute(
            'data-portrait-state',
            'failed'
        );
        await expect(visual.leftPortrait).toHaveAttribute(
            'data-portrait-active',
            'true'
        );
        expect(mioRequests).toBe(1);
    });

    test('opens the backlog and restores focus when it closes', async ({
        page,
    }) => {
        const visual = new VisualReaderPage(page);
        await visual.goto(7);

        await openAndCloseVisualBacklog(page);
        await expectCanonicalVisualLine(page, 7);
    });

    test('hides the dialogue box to show the CG and restores it without advancing', async ({
        page,
    }) => {
        const visual = new VisualReaderPage(page);
        await visual.goto(7);
        await expectCanonicalVisualLine(page, 7);

        const content = page.getByTestId('visual-reader-content');
        const hide = page.getByRole('button', { name: 'Hide dialogue box' });
        const show = page.getByRole('button', { name: 'Show dialogue box' });
        await expect(content).toBeVisible();
        await expect(visual.activeBackground).toHaveCSS('object-fit', 'cover');

        await hide.click();
        await expect(content).toBeHidden();
        await expect(show).toBeVisible();
        await expect(visual.activeBackground).toBeAttached();
        const viewport = page.viewportSize();
        const showBox = await show.boundingBox();
        expect(showBox, 'Show is measurable').not.toBe(null);
        if (viewport && showBox) {
            expect(showBox.x + showBox.width).toBeLessThanOrEqual(
                viewport.width + 1
            );
            expect(showBox.y + showBox.height).toBeLessThanOrEqual(
                viewport.height + 1
            );
        }

        // A tap on the bare CG brings the box back; it must not advance.
        await visual.root.click();
        await expect(content).toBeVisible();
        await expectCanonicalVisualLine(page, 7);

        // The next tap advances as usual.
        await visual.root.click();
        await expectCanonicalVisualLine(page, 8);

        await page.keyboard.press('h');
        await expect(content).toBeHidden();
        await page.keyboard.press('h');
        await expect(content).toBeVisible();
        await expectCanonicalVisualLine(page, 8);
    });

    test('closes the Acts panel when hiding the box so it can be restored', async ({
        page,
    }, testInfo) => {
        // The open panel covers the box on phone widths, so keep the
        // panel-then-hide path on desktop Chromium.
        test.skip(testInfo.project.name !== 'chromium');
        const visual = new VisualReaderPage(page);
        await visual.goto(7);
        await expectCanonicalVisualLine(page, 7);

        const content = page.getByTestId('visual-reader-content');
        await page.getByRole('button', { name: 'Open acts panel' }).click();
        await expect(
            page.getByRole('button', { name: 'Close acts panel' })
        ).toBeVisible();

        await page.getByRole('button', { name: 'Hide dialogue box' }).click();
        await expect(content).toBeHidden();
        // The hidden panel no longer owns the overlay.
        await expect(visual.settingsButton).toBeEnabled();

        await visual.root.click();
        await expect(content).toBeVisible();
        await expect(
            page.getByRole('button', { name: 'Open acts panel' })
        ).toBeVisible();
        await expectCanonicalVisualLine(page, 7);
    });

    test('keeps the hide button, Continue and the page counter apart on a 320px phone', async ({
        page,
    }, testInfo) => {
        test.skip(testInfo.project.name !== 'chromium');
        await page.setViewportSize({ width: 320, height: 568 });
        const visual = new VisualReaderPage(page);
        await visual.goto(7);
        await expectCanonicalVisualLine(page, 7);
        await expect(
            page.getByTestId('visual-typewriter-cursor')
        ).not.toBeAttached();

        const hide = await page
            .getByRole('button', { name: 'Hide dialogue box' })
            .boundingBox();
        const history = await page
            .getByRole('button', { name: 'Open history' })
            .boundingBox();
        const next = await visual.dialogueFooter
            .getByRole('button', { name: 'Continue' })
            .boundingBox();
        const counter = await visual.dialogueFooter
            .locator('.progress')
            .boundingBox();
        const text = await visual.dialogueBody
            .locator('.dialogue-text')
            .boundingBox();
        expect(hide && history && next && counter && text).toBeTruthy();
        if (!hide || !history || !next || !counter || !text) return;

        expect(boxesOverlap(hide, history), 'Hide clears History').toBe(false);
        expect(boxesOverlap(hide, text), 'Hide clears the text').toBe(false);
        expect(boxesOverlap(next, counter), 'Continue clears the counter').toBe(
            false
        );
    });

    test('shows Train Adventure art full-screen behind the dialogue', async ({
        page,
        browserName,
    }) => {
        test.slow(
            browserName === 'webkit',
            'Four viewport sizes and eight visibility changes can exceed 30s on WebKit.'
        );
        // Astro may load the asset host from apps/web/.env independently of
        // Playwright. A failed release request must not fall back to the fixture.
        let requestedRelease = false;
        page.on('request', request => {
            if (
                new URL(request.url()).pathname.endsWith(
                    '/vn/stories/train_adventure/current.json'
                )
            ) {
                requestedRelease = true;
            }
        });
        await page.addInitScript(() => {
            localStorage.setItem('aquila:reader-mode:v1', 'visual');
            localStorage.setItem('aquila:reader-typing-speed:v1', 'instant');
        });
        await page.goto(
            '/en/reader?story=train_adventure&scene=act1&dialogue=1'
        );
        const visual = new VisualReaderPage(page);
        const dialogue = visual.dialogueBox;
        const artwork = visual.activeBackground;
        await expect(visual.root).toHaveAttribute(
            'data-visual-release-state',
            /^(ready|stale-but-usable|unavailable)$/,
            { timeout: 15_000 }
        );
        await expect(dialogue).toBeVisible();
        const release = await visual.root.getAttribute(
            'data-visual-release-state'
        );
        if (requestedRelease || release !== 'unavailable') {
            await expect(artwork).toHaveAttribute('data-bg-state', 'ready');
        } else {
            // Only an unconfigured reader needs a bundled WebP for layout.
            await expect(page.getByTestId('visual-status')).toBeVisible();
            await artwork.evaluate(
                (image, path) => image.setAttribute('src', path),
                SECOND_BACKGROUND_OBJECT.replace('**/', '/assets/')
            );
        }
        await artwork.evaluate(image => image.closest('img')!.decode());
        await expect(artwork).toHaveCSS('opacity', '1');

        for (const size of [
            { width: 1280, height: 720 },
            { width: 1024, height: 768 },
            { width: 390, height: 844 },
            { width: 390, height: 664 },
            { width: 768, height: 1024 },
            { width: 844, height: 390 },
        ]) {
            await page.setViewportSize(size);
            // Refocusing the footer after rotation must not scroll the
            // illustrated scene or its chapter rail out of the viewport.
            await visual.dialogueFooter.evaluate(footer =>
                footer.scrollIntoView({ block: 'center', inline: 'center' })
            );
            await expect(artwork).toHaveJSProperty('complete', true);
            await expect(artwork).not.toHaveJSProperty('naturalWidth', 0);
            await expect(async () => {
                const readerFrame = await visual.root.boundingBox();
                if (!readerFrame) throw new Error('Missing reader frame');
                const uprightCastArt = size.height > size.width;
                const panel = await dialogue.boundingBox();
                if (!panel) throw new Error('Missing dialogue panel');
                for (const layer of [
                    visual.activeBackground,
                    visual.stagingBackground,
                ]) {
                    const frame = await layer.boundingBox();
                    if (!frame) throw new Error('Missing artwork frame');
                    if (uprightCastArt) {
                        await expect(layer).toHaveCSS('object-fit', 'contain');
                        expect(frame.width).toBeLessThan(readerFrame.width);
                        expect(frame.height).toBeLessThan(readerFrame.height);
                        expect(frame.x).toBeGreaterThanOrEqual(readerFrame.x);
                        expect(frame.y).toBeGreaterThanOrEqual(readerFrame.y);
                        expect(frame.x + frame.width).toBeLessThanOrEqual(
                            readerFrame.x + readerFrame.width
                        );
                        expect(boxesOverlap(frame, panel)).toBe(false);
                    } else {
                        await expect(layer).toHaveCSS('object-fit', 'cover');
                        expect(frame).toEqual(readerFrame);
                    }
                }
            }).toPass({ timeout: 5000 });

            if (size.width === 390 && size.height === 664) {
                const painted = await paintedImageBox(artwork);
                expect(painted.width).toBeGreaterThan(290);
                expect(painted.height).toBeGreaterThan(160);
            }
            if (size.width === 768 && size.height === 1024) {
                const painted = await paintedImageBox(artwork);
                expect(painted.width).toBeGreaterThan(640);
                expect(painted.height).toBeGreaterThan(360);
            }

            await page
                .getByRole('button', { name: 'Hide dialogue box' })
                .click();
            await expect(dialogue).toBeHidden();
            expect(await visual.activeBackground.boundingBox()).toEqual(
                await visual.root.boundingBox()
            );
            await page
                .getByRole('button', { name: 'Show dialogue box' })
                .click();
            await expect(dialogue).toBeVisible();
            await expectCanonicalVisualLine(page, 1);
        }

        // The first three passages share one picture. The full-screen frame
        // must not move when passage lengths change.
        const initialFrame = await artwork.boundingBox();
        expect(initialFrame).not.toBeNull();
        for (const line of [2, 3]) {
            await visual.dialogueFooter
                .getByRole('button', { name: 'Continue' })
                .click();
            await expectCanonicalVisualLine(page, line);
            expect(await artwork.boundingBox()).toEqual(initialFrame);
            expect(await visual.stagingBackground.boundingBox()).toEqual(
                initialFrame
            );
        }
    });

    async function openLongTrainDialogue(page: Page) {
        await page.addInitScript(() => {
            localStorage.setItem('aquila:reader-mode:v1', 'visual');
            localStorage.setItem('aquila:reader-typing-speed:v1', 'instant');
        });
        await page.goto(
            '/en/reader?story=train_adventure&scene=act1&dialogue=32'
        );
        return new VisualReaderPage(page);
    }

    test('keeps the end of long Train Adventure dialogue visible on desktop', async ({
        page,
    }) => {
        const visual = await openLongTrainDialogue(page);
        await expect(visual.dialogueBody).toContainText('forehead.');
        for (const [width, height] of [
            [1280, 720],
            [1920, 1080],
        ]) {
            await page.setViewportSize({ width, height });
            await expect
                .poll(() =>
                    visual.dialogueBody.evaluate(
                        body => body.scrollHeight - body.clientHeight
                    )
                )
                .toBeLessThanOrEqual(1);
        }
    });

    test('caps long Train Adventure dialogue in landscape', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 844, height: 390 });
        await page.addInitScript(() => {
            localStorage.setItem('aquila:reader-second-language:v1', 'zh');
        });
        const visual = await openLongTrainDialogue(page);
        await expect(visual.dialogueBody).toContainText('forehead.');
        for (const { width, height, cap } of [
            { width: 844, height: 390, cap: 0.56 },
            { width: 960, height: 540, cap: 0.65 },
        ]) {
            await page.setViewportSize({ width, height });
            await expect
                .poll(async () => {
                    const panel = await visual.dialogueBox.boundingBox();
                    return panel?.height ?? 0;
                })
                .toBeLessThanOrEqual(height * cap + 1);
            await expect
                .poll(() =>
                    visual.dialogueBody.evaluate(
                        body => body.scrollHeight - body.clientHeight
                    )
                )
                .toBeGreaterThan(0);
        }
    });

    test('registers the wheel listener passively after manual typing scroll', async ({
        page,
        browserName,
    }) => {
        test.skip(
            browserName !== 'chromium',
            'CDP listener inspection requires Chromium'
        );
        await page.setViewportSize({ width: 844, height: 390 });
        await page.addInitScript(() => {
            localStorage.setItem('aquila:reader-mode:v1', 'visual');
            localStorage.setItem('aquila:reader-typing-speed:v1', 'normal');
            localStorage.setItem('aquila:reader-second-language:v1', 'zh');
        });
        await page.goto(
            '/en/reader?story=train_adventure&scene=act1&dialogue=31'
        );
        const visual = new VisualReaderPage(page);
        await expect(visual.root).toBeVisible();
        await page.addStyleTag({
            content: 'astro-dev-toolbar { display: none !important; }',
        });
        await visual.dialogueFooter
            .getByRole('button', { name: 'Continue' })
            .click();
        await expect(
            page.getByTestId('visual-typewriter-cursor')
        ).toBeVisible();

        const cdp = await page.context().newCDPSession(page);
        const wheelListenerPassives = async () => {
            const evaluation = await cdp.send('Runtime.evaluate', {
                expression:
                    'document.querySelector(\'[data-testid="visual-dialogue-body"]\')',
            });
            if (!evaluation.result.objectId) return [];
            const listeners = await cdp.send('DOMDebugger.getEventListeners', {
                objectId: evaluation.result.objectId,
            });
            return listeners.listeners
                .filter(listener => listener.type === 'wheel')
                .map(listener => listener.passive);
        };
        await expect.poll(wheelListenerPassives).toEqual([false]);

        const bodyBox = await visual.dialogueBody.boundingBox();
        expect(bodyBox).not.toBeNull();
        await page.mouse.move(
            bodyBox!.x + bodyBox!.width / 2,
            bodyBox!.y + bodyBox!.height / 2
        );
        await page.mouse.wheel(0, 120);
        await expect.poll(wheelListenerPassives).toEqual([true]);
    });

    test('keeps Demon Lord typing scroll stable when the cursor reaches the right edge', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.addInitScript(() => {
            localStorage.setItem('aquila:reader-mode:v1', 'visual');
            localStorage.setItem('aquila:reader-typing-speed:v1', 'normal');
        });
        await page.goto(
            '/en/reader?story=demon_lord_is_hiring&scene=act1&dialogue=1'
        );
        const visual = new VisualReaderPage(page);
        await expect(visual.root).toBeVisible();
        await page.addStyleTag({
            content: 'astro-dev-toolbar { display: none !important; }',
        });
        const cursor = page.getByTestId('visual-typewriter-cursor');
        await expect(cursor).toBeVisible();
        await expect(cursor).toHaveCount(0, { timeout: 15_000 });
        await page.evaluate(() => {
            const sampleWindow = window as typeof window & {
                typingScrollSamples?: number[];
                typingScrollTimer?: number;
            };
            sampleWindow.typingScrollSamples = [];
            sampleWindow.typingScrollTimer = window.setInterval(() => {
                const body = document.querySelector<HTMLElement>(
                    '[data-testid="visual-dialogue-body"]'
                );
                sampleWindow.typingScrollSamples?.push(body?.scrollTop ?? -1);
            }, 16);
        });
        await visual.dialogueFooter
            .getByRole('button', { name: 'Continue' })
            .click();
        await expect(cursor).toBeVisible();
        await expect(cursor).toHaveCount(0, { timeout: 15_000 });
        const maxScroll = await page.evaluate(() => {
            const sampleWindow = window as typeof window & {
                typingScrollSamples?: number[];
                typingScrollTimer?: number;
            };
            window.clearInterval(sampleWindow.typingScrollTimer);
            return Math.max(0, ...(sampleWindow.typingScrollSamples ?? []));
        });
        expect(maxScroll).toBe(0);
    });

    test('keeps Train Adventure text and controls usable at 200% with a status message', async ({
        page,
    }) => {
        await page.route('**/vn/stories/train_adventure/**', route =>
            route.abort()
        );
        const visual = await openLongTrainDialogue(page);
        await page.addStyleTag({
            content:
                'html { font-size: 200% !important } astro-dev-toolbar { display: none !important }',
        });
        const status = page.getByTestId('visual-status');
        await expect(status).toBeVisible();
        for (const [width, height] of [
            [320, 568],
            [568, 320],
            [800, 600],
        ]) {
            await page.setViewportSize({ width, height });
            await expect
                .poll(() =>
                    visual.dialogueBody.evaluate(body => {
                        const text = body.querySelector('.dialogue-text')!;
                        const view = body.ownerDocument.defaultView!;
                        const line = view.getComputedStyle(text).lineHeight;
                        return body.clientHeight >= parseFloat(line);
                    })
                )
                .toBe(true);
            for (const name of [
                'Hide dialogue box',
                'Open history',
                'Continue',
            ]) {
                await visual.dialogueBox
                    .getByRole('button', { name })
                    .click({ trial: true });
            }
            const frame = (await visual.activeBackground.boundingBox())!;
            const readerFrame = (await visual.root.boundingBox())!;
            const pill = (await status.boundingBox())!;
            const panel = (await visual.dialogueBox.boundingBox())!;
            expect(frame.height).toBeGreaterThan(0);
            expect(frame.width).toBeGreaterThan(0);
            if (width === 320 && height === 568) {
                expect(boxesOverlap(frame, panel)).toBe(false);
            } else {
                expect(frame).toEqual(readerFrame);
            }
            expect(boxesOverlap(panel, pill)).toBe(false);
        }
    });

    test('keeps the Train Adventure Next Scene label visible on a 320px phone', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 320, height: 568 });
        await page.addInitScript(() => {
            localStorage.setItem('aquila:reader-mode:v1', 'visual');
            localStorage.setItem('aquila:reader-typing-speed:v1', 'instant');
        });
        await page.goto(
            '/en/reader?story=train_adventure&scene=b1a_b2b_b3b_act11&dialogue=56'
        );
        await page.addStyleTag({
            content: 'astro-dev-toolbar { display: none !important; }',
        });
        const footer = new VisualReaderPage(page).dialogueFooter;
        const next = footer.getByRole('button', { name: 'Next Scene' });
        await expect(next).toBeVisible();
        const fits = await next.evaluate(button => {
            const range = document.createRange();
            range.selectNodeContents(button);
            const label = range.getBoundingClientRect();
            const box = button.getBoundingClientRect();
            return (
                label.left >= box.left &&
                label.right <= box.right &&
                label.top >= box.top &&
                label.bottom <= box.bottom
            );
        });
        expect(fits).toBe(true);
        await next.click();
        await expect(page).toHaveURL(/scene=b1a_b2b_b3b_act12&dialogue=1\b/);
    });

    test('keeps Train Adventure choices usable without a visual release', async ({
        page,
    }) => {
        // train_adventure has a production release; block it so this test
        // holds whether or not the dev server has an asset host configured.
        await page.route('**/vn/stories/train_adventure/**', route =>
            route.abort()
        );
        await page.addInitScript(() => {
            localStorage.setItem('aquila:reader-mode:v1', 'visual');
        });
        await page.goto(
            '/en/reader?story=train_adventure&scene=act3&dialogue=47'
        );
        await page.addStyleTag({
            content: 'astro-dev-toolbar { display: none !important; }',
        });
        const visual = new VisualReaderPage(page);
        await expect(visual.root).toBeVisible();
        await expect(visual.root).toHaveCSS(
            'background-color',
            'rgb(2, 6, 23)'
        );
        await expect(visual.activeBackground).not.toHaveAttribute('src');
        await expect(visual.activeBackground).toHaveCSS('opacity', '0');
        await expect(visual.stagingBackground).not.toHaveAttribute('src');
        await expect(visual.leftPortrait).not.toHaveAttribute('src');
        await expect(visual.rightPortrait).not.toHaveAttribute('src');

        const crossroads = await openCrossroads(page);
        await expect(
            crossroads.getByText('The doors are open. Do you step out?')
        ).toBeVisible();
        await selectCrossroadsRoute(crossroads, 'Step off onto the platform');
        await expect(page).toHaveURL(/scene=b1a_act4/);
        await expect(page).toHaveURL(dialogueUrl(1));
        await expect(visual.root).toBeVisible();
    });

    test('keeps History clear of the terminal dialogue line on mobile portrait', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.addInitScript(() => {
            localStorage.setItem('aquila:reader-mode:v1', 'visual');
        });
        await page.goto(
            '/en/reader?story=train_adventure&scene=act3&dialogue=47'
        );
        const visual = new VisualReaderPage(page);
        await expect(visual.root).toBeVisible();
        await expect(visual.dialogueBody).toBeVisible();
        await expect(
            visual.dialogueBody.locator('.dialogue-text')
        ).toBeVisible();

        const history = page.getByRole('button', { name: 'Open history' });
        const historyBox = await history.boundingBox();
        const dialogueBox = await visual.dialogueBody
            .locator('.dialogue-text')
            .boundingBox();
        expect(historyBox, 'History is measurable').not.toBe(null);
        expect(dialogueBox, 'dialogue text is measurable').not.toBe(null);
        if (!historyBox || !dialogueBox) return;
        expect(
            boxesOverlap(historyBox, dialogueBox),
            'History must not cover the first visible dialogue text'
        ).toBe(false);

        await visual.dialogueBody.evaluate(element => {
            element.scrollTop = element.scrollHeight;
        });
        const bodyBox = await visual.dialogueBody.boundingBox();
        expect(bodyBox, 'dialogue body is measurable after scrolling').not.toBe(
            null
        );
        if (!bodyBox) return;

        const content = visual.dialogueBody.locator(':scope > *');
        for (let index = 0; index < (await content.count()); index += 1) {
            const contentBox = await content.nth(index).boundingBox();
            if (!contentBox) continue;
            const visibleInBody =
                contentBox.y < bodyBox.y + bodyBox.height &&
                contentBox.y + contentBox.height > bodyBox.y;
            if (visibleInBody) {
                expect(
                    boxesOverlap(historyBox, contentBox),
                    `visible dialogue content ${index} must not sit beneath History`
                ).toBe(false);
            }
        }
    });

    test('scrolls the dialogue body from the keyboard without advancing', async ({
        page,
    }, testInfo) => {
        // The mobile projects model touch-only devices; keep this keyboard
        // interaction proof on desktop Chromium while retaining the mobile
        // viewport geometry and component-level accessibility contract.
        test.skip(testInfo.project.name !== 'chromium');
        // Line 32 overflows even with narrower fallback fonts on a short phone.
        // The full-screen reader lets the panel use more vertical space than
        // the old reserved art frame did, so use a shorter phone envelope here.
        await page.setViewportSize({ width: 360, height: 480 });
        await page.addInitScript(() => {
            localStorage.setItem('aquila:reader-second-language:v1', 'zh');
        });
        const visual = await openLongTrainDialogue(page);
        const body = visual.dialogueBody;
        await expect(visual.root).toBeVisible();
        await expect(body).toHaveAttribute('role', 'region');
        await expect(body).toHaveAttribute('aria-label', 'Dialogue content');
        await expect(body).toHaveAttribute('tabindex', '0');
        await expect(body).not.toHaveAttribute('data-reader-interactive');

        await expect(visual.root.getByTestId('second-line')).toBeVisible();
        await expect
            .poll(() =>
                body.evaluate(
                    element => element.scrollHeight - element.clientHeight
                )
            )
            .toBeGreaterThan(0);

        const beforeUrl = page.url();
        const beforeDialogue = await body.locator('.dialogue-text').innerText();
        const beforeFooter = await visual.dialogueFooter.boundingBox();
        expect(
            beforeFooter,
            'footer is measurable before keyboard scrolling'
        ).not.toBe(null);
        if (!beforeFooter) return;

        const keys = [
            ['Space', ' '],
            ['PageDown', 'PageDown'],
            ['ArrowDown', 'ArrowDown'],
        ] as const;
        for (const [label, key] of keys) {
            await body.evaluate(element => {
                (element as HTMLElement).scrollTop = 0;
            });
            await body.focus();
            await expect(body).toBeFocused();
            await body.press(key);
            await expect
                .poll(() =>
                    body.evaluate(element => (element as HTMLElement).scrollTop)
                )
                .toBeGreaterThan(0);

            expect(page.url(), `${label} changed the reader URL`).toBe(
                beforeUrl
            );
            expect(
                await body.locator('.dialogue-text').innerText(),
                `${label} changed the dialogue line`
            ).toBe(beforeDialogue);
            const afterFooter = await visual.dialogueFooter.boundingBox();
            expect(afterFooter, `${label} left the footer measurable`).not.toBe(
                null
            );
            if (afterFooter) {
                expect(
                    Math.abs(afterFooter.y - beforeFooter.y)
                ).toBeLessThanOrEqual(1);
                expect(
                    Math.abs(afterFooter.height - beforeFooter.height)
                ).toBeLessThanOrEqual(1);
            }
        }
    });

    test('advances on a stationary dialogue-body tap', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        const visual = new VisualReaderPage(page);
        await visual.goto(6);
        await expectCanonicalVisualLine(page, 6);

        await visual.dialogueBody.click();

        await expectCanonicalVisualLine(page, 7);
    });

    test('does not advance after a moved dialogue-body pointer gesture', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        const visual = new VisualReaderPage(page);
        await visual.goto(6);
        await expectCanonicalVisualLine(page, 6);

        const body = await visual.dialogueBody.boundingBox();
        expect(body, 'dialogue body is measurable').not.toBe(null);
        if (!body) return;
        const startX = body.x + body.width / 2;
        const startY = body.y + body.height / 2;
        await page.mouse.move(startX, startY);
        await page.mouse.down();
        await page.mouse.move(startX, startY + 80, { steps: 4 });
        await page.mouse.up();

        await expectCanonicalVisualLine(page, 6);
    });

    test('keeps essential controls unobscured in mobile landscape', async ({
        page,
    }, testInfo) => {
        test.skip(testInfo.project.name === 'chromium');
        await page.setViewportSize({ width: 844, height: 390 });
        const visual = new VisualReaderPage(page);
        await visual.goto(6);
        await expect(visual.settingsButton).toBeVisible();
        await expect(visual.settingsButton).toBeEnabled();
        await visual.root.click();
        await openAndCloseVisualBacklog(page);
        await expect(
            page.getByRole('button', { name: 'Open history' })
        ).toBeEnabled();
        await expect(
            page.getByRole('button', { name: 'Continue' })
        ).toBeEnabled();
        await expectReadyPortraitsInsideViewport(page);
    });

    test('does not advance the dialogue when the scrollable dialogue box is scrolled', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        const visual = new VisualReaderPage(page);
        await visual.goto(6);
        await expectCanonicalVisualLine(page, 6);

        const dialogueBox = visual.root.locator('.dialogue-box');
        await expect(dialogueBox).toBeVisible();

        // Simulate a scroll gesture: pointerdown inside the dialogue box,
        // move vertically beyond the tap threshold, then pointerup. A scroll
        // gesture must not advance the dialogue.
        const box = await dialogueBox.boundingBox();
        expect(box).not.toBeNull();
        if (!box) return;
        const startX = box.x + box.width / 2;
        const startY = box.y + box.height / 2;
        await page.mouse.move(startX, startY);
        await page.mouse.down();
        await page.mouse.move(startX, startY + 80, { steps: 4 });
        await page.mouse.up();

        await expect(page).toHaveURL(dialogueUrl(6));
    });

    test('keeps Settings accessible when a replacement load fails with the History overlay open', async ({
        page,
    }) => {
        const visual = new VisualReaderPage(page);
        await visual.goto(6);

        // Open the History overlay — leafOverlayOpen becomes true, which
        // normally disables the shell's Settings trigger.
        const historyTrigger = page.getByRole('button', {
            name: 'Open history',
        });
        await historyTrigger.click();
        const backlog = page.getByRole('dialog', { name: 'History' });
        await expect(backlog).toBeVisible();

        // Block the replacement story's entry module so the cross-story
        // popstate navigation fails with loadStatus = 'error' while the
        // old payload (and the History overlay) remain mounted.
        const MIDNIGHT_SEGMENT = '/stories/dontSaveMeBeforeMidnight/';
        await page.route(
            url =>
                decodeURIComponent(url.pathname).includes(MIDNIGHT_SEGMENT) &&
                decodeURIComponent(url.pathname).endsWith('/index.ts'),
            route => route.abort()
        );

        // Trigger a cross-story navigation via popstate — the reader is
        // already mounted, so this is a replacement load, not a fresh mount.
        await page.evaluate(() => {
            history.pushState(
                null,
                '',
                '/en/reader?story=dont_save_me_before_midnight&scene=act1&dialogue=1'
            );
            dispatchEvent(new PopStateEvent('popstate'));
        });

        // The replacement load fails — the error alert appears on top of
        // the preserved payload.
        await expect(page.getByRole('alert')).toBeVisible();

        // The History overlay must still be open (leafOverlayOpen is true)
        // at the point we verify Settings — that is the precondition that
        // would normally disable the shell's Settings trigger. The reader-
        // ready host gets aria-hidden under isBlocking, so getByRole cannot
        // see the dialog; use a CSS locator to confirm it remains attached.
        await expect(page.locator('.visual-backlog')).toBeAttached();

        // The Settings trigger must remain accessible even though the
        // History overlay is still open (leafOverlayOpen is true). Without
        // the !isBlocking guard on triggerUnavailable, the trigger would be
        // disabled and the user would be unable to reach Home/mode/retry.
        await expect(visual.settingsButton).toBeEnabled();
        await visual.openSettings();
        await expect(visual.settingsDialog).toBeVisible();
    });
});

test.describe('Visual novel reader — prefers-reduced-motion', () => {
    test.use({ contextOptions: { reducedMotion: 'reduce' } });

    test('removes nonzero staging transition duration', async ({ page }) => {
        const visual = new VisualReaderPage(page);
        await visual.goto(10);

        await expect
            .poll(async () => {
                const durations = await visual.stagingBackground.evaluate(
                    element =>
                        globalThis
                            .getComputedStyle(element)
                            .transitionDuration.split(',')
                            .map(value => Number.parseFloat(value))
                );
                return durations.every(duration => duration === 0);
            })
            .toBe(true);
        await visual.root.click();
        await expectCanonicalVisualLine(page, 11);
    });
});

// Keep upper-body portraits visible above the mobile dialogue panel. The
// short-story art that motivated this lives on the CDN, so the local Mio
// fixture stands in: both are tall portraits in the same stage slot.
test('keeps portraits above the dialogue on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
        localStorage.setItem('aquila:reader-mode:v1', 'visual');
    });
    await page.goto(`${READER_PATH}7`);
    const portrait = page.locator('[data-portrait-active="true"]');
    await expect(portrait).toHaveAttribute('data-portrait-state', 'ready');
    const portraitBox = await portrait.boundingBox();
    const dialogueBox = await page
        .getByTestId('visual-dialogue-box')
        .boundingBox();
    expect(portraitBox).not.toBeNull();
    expect(dialogueBox).not.toBeNull();
    expect(portraitBox!.y).toBeGreaterThanOrEqual(0);
    expect(portraitBox!.y + portraitBox!.height).toBeLessThanOrEqual(
        dialogueBox!.y + 1
    );
});

test.describe('Reader Acts rail Home', () => {
    test('shows an independent Home link on the visual rail with the panel closed and open', async ({
        page,
    }) => {
        const visual = new VisualReaderPage(page);
        await visual.goto(7);
        await expectCanonicalVisualLine(page, 7);

        const railHome = page.getByRole('link', { name: 'Back to Home' });
        await expect(railHome).toHaveCount(1);
        await expect(railHome).toBeVisible();
        await expect(railHome).toHaveAttribute('href', '/en/');

        await page.getByRole('button', { name: 'Open acts panel' }).click();
        await expect(
            page.getByRole('button', { name: 'Close acts panel' })
        ).toBeVisible();
        await expect(railHome).toHaveCount(1);
        await expect(railHome).toBeVisible();
        await expect(railHome).toHaveAttribute('href', '/en/');
    });

    test('restores the saved place through Continue after the rail Home', async ({
        page,
    }) => {
        const visual = new VisualReaderPage(page);
        await visual.goto(7);
        await expectCanonicalVisualLine(page, 7);

        const cursor = page.getByTestId('visual-typewriter-cursor');
        await expect(cursor).not.toBeAttached();
        await visual.root.click();
        await expectCanonicalVisualLine(page, 8);

        await page.getByRole('link', { name: 'Back to Home' }).click();
        await expect(page).toHaveURL('/en/');
        await expect(page.locator('#start-btn')).toBeVisible();

        const stories = new StoriesPage(page);
        await stories.goto();
        const resume =
            '/en/reader?story=the_seventh_mirror&scene=ch1_act2&dialogue=8';
        await expect(stories.continueReading).toHaveAttribute('href', resume);
        await stories.continueReading.click();
        await expectCanonicalVisualLine(page, 8);
    });

    test('shows the same rail Home on the desktop text Acts rail', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.addInitScript(() => {
            localStorage.setItem('aquila:reader-mode:v1', 'text');
        });
        await page.goto(`${READER_PATH}7`);
        await expect(page.getByTestId('reader-ready')).toBeVisible({
            timeout: 15_000,
        });
        await expect(page).toHaveURL(dialogueUrl(7));

        const railHome = page.getByRole('link', { name: 'Back to Home' });
        await expect(railHome).toHaveCount(1);
        await expect(railHome).toBeVisible();
        await expect(railHome).toHaveAttribute('href', '/en/');

        await page.getByRole('button', { name: 'Open acts panel' }).click();
        await expect(
            page.getByRole('button', { name: 'Close acts panel' })
        ).toBeVisible();
        await expect(railHome).toBeVisible();

        await railHome.click();
        await expect(page).toHaveURL('/en/');
        await expect(page.locator('#start-btn')).toBeVisible();
    });

    test('keeps the rail Home on the phone-width visual reader', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        const visual = new VisualReaderPage(page);
        await visual.goto(7);

        const railHome = page.getByRole('link', { name: 'Back to Home' });
        await expect(railHome).toHaveCount(1);
        await expect(railHome).toBeVisible();
        await expect(railHome).toHaveAttribute('href', '/en/');

        await railHome.click();
        await expect(page).toHaveURL('/en/');
    });

    test('keeps exactly one Home control in the mobile text menu', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.addInitScript(() => {
            localStorage.setItem('aquila:reader-mode:v1', 'text');
        });
        await page.goto('/en/reader?story=train_adventure');
        await expect(page.getByTestId('reader-ready')).toBeVisible({
            timeout: 15_000,
        });

        await page.getByRole('button', { name: 'Open menu' }).click();
        const home = page.getByRole('link', { name: 'Back to Home' });
        await expect(home).toHaveCount(1);
        await expect(home).toBeVisible();
        await expect(home).toHaveAttribute('href', '/en/');
    });
});
