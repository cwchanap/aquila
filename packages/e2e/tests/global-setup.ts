import {
    chromium,
    type FullConfig,
    type Locator,
    type Page,
} from '@playwright/test';

const WARM_UP_TOTAL_MS = 60_000;
const WARM_UP_ORIGIN = 'http://localhost:5090';

export function warmUpDecision(env: {
    CI?: string;
    baseURL?: string;
}): { run: true; origin: string } | { run: false; reason: string } {
    if (!env.CI) {
        return { run: false, reason: 'not CI' };
    }
    if (!env.baseURL) {
        return { run: false, reason: 'no base URL' };
    }
    let origin: string;
    try {
        origin = new URL(env.baseURL).origin;
    } catch {
        return { run: false, reason: `base URL is not ${WARM_UP_ORIGIN}` };
    }
    if (origin !== WARM_UP_ORIGIN) {
        return { run: false, reason: `base URL is not ${WARM_UP_ORIGIN}` };
    }
    return { run: true, origin };
}

export function remainingBudget(
    startedAt: number,
    now: number,
    totalMs = 60_000
): number {
    return totalMs - (now - startedAt);
}

const WARM_UP_ROUTES: {
    path: string;
    ready: (page: Page) => Locator;
}[] = [
    {
        path: '/en/reader?story=train_adventure',
        ready: page => page.getByTestId('reader-ready'),
    },
    {
        path: '/en/reader?story=the_seventh_mirror',
        ready: page => page.getByTestId('reader-ready'),
    },
    {
        path: '/en/reader?story=dont_save_me_before_midnight',
        ready: page => page.getByTestId('reader-ready'),
    },
    {
        path: '/en/notes?story=train_adventure',
        ready: page => page.locator('.notes-content [role="tablist"]'),
    },
];

// The Astro dev server compiles story modules lazily on first request, so the
// first worker to open a route eats the whole compile (>5s stalls recorded in
// character-notes.spec.ts). Warm the heaviest routes once, sequentially and
// bounded, before workers start so runs start fair.
async function globalSetup(config: FullConfig) {
    const decision = warmUpDecision({
        CI: process.env.CI,
        baseURL:
            config.projects[0]?.use.baseURL ??
            process.env.BASE_URL ??
            WARM_UP_ORIGIN,
    });
    if (!decision.run) {
        console.log(`warm-up skipped: ${decision.reason}`);
        return;
    }

    const startedAt = Date.now();
    const browser = await chromium.launch({ timeout: WARM_UP_TOTAL_MS });
    try {
        const context = await browser.newContext();
        try {
            const page = await context.newPage();
            for (const route of WARM_UP_ROUTES) {
                let remaining = remainingBudget(
                    startedAt,
                    Date.now(),
                    WARM_UP_TOTAL_MS
                );
                if (remaining <= 0) {
                    throw new Error(
                        `warm-up budget exhausted before ${route.path}`
                    );
                }
                const routeStartedAt = Date.now();
                const url = new URL(route.path, decision.origin).toString();
                const response = await page.goto(url, {
                    waitUntil: 'commit',
                    timeout: remaining,
                });
                if (!response) {
                    throw new Error(
                        `warm-up ${route.path} returned no response`
                    );
                }
                if (!response.ok()) {
                    throw new Error(
                        `warm-up ${route.path} failed with HTTP ${response.status()}`
                    );
                }
                if (new URL(page.url()).origin !== decision.origin) {
                    throw new Error(
                        `warm-up ${route.path} navigated off-origin to ${page.url()}`
                    );
                }
                const echoed = new URL(page.url()).searchParams.get('story');
                const expected = new URL(
                    route.path,
                    decision.origin
                ).searchParams.get('story');
                if (echoed !== expected) {
                    throw new Error(
                        `warm-up ${route.path}: URL echoed story "${echoed}", expected "${expected}"`
                    );
                }
                remaining = remainingBudget(
                    startedAt,
                    Date.now(),
                    WARM_UP_TOTAL_MS
                );
                if (remaining <= 0) {
                    throw new Error(
                        `warm-up budget exhausted before ${route.path} readiness`
                    );
                }
                await route
                    .ready(page)
                    .waitFor({ state: 'visible', timeout: remaining });
                console.log(
                    `warm-up ${route.path} ${Date.now() - routeStartedAt}ms`
                );
            }
        } finally {
            await context.close();
        }
    } finally {
        await browser.close();
    }
    console.log(`warm-up total ${Date.now() - startedAt}ms`);
}

export default globalSetup;
