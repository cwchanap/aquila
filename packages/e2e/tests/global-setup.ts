import { performance } from 'node:perf_hooks';
import {
    chromium,
    type FullConfig,
    type Locator,
    type Page,
} from '@playwright/test';
import { isCiEnabled } from './support/ci';

export const WARM_UP_TOTAL_MS = 120_000;
const DEFAULT_BASE_URL = 'http://localhost:5090';
const NOT_LOOPBACK_REASON = 'base URL is not a loopback http(s) origin';

function loopbackOrigin(baseURL: string): string | null {
    let url: URL;
    try {
        url = new URL(baseURL);
    } catch {
        return null;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
        return null;
    }
    return url.origin;
}

export function warmUpDecision(env: {
    CI?: string;
    baseURL?: string;
}): { run: true; origin: string } | { run: false; reason: string } {
    if (!isCiEnabled(env.CI)) {
        return { run: false, reason: 'not CI' };
    }
    if (!env.baseURL) {
        return { run: false, reason: 'no base URL' };
    }
    const origin = loopbackOrigin(env.baseURL);
    if (!origin) {
        return { run: false, reason: NOT_LOOPBACK_REASON };
    }
    return { run: true, origin };
}

export function remainingBudget(
    startedAt: number,
    now: number,
    totalMs = WARM_UP_TOTAL_MS
): number {
    return Math.floor(totalMs - (now - startedAt));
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
        path: '/en/reader?story=elevator_game',
        ready: page => page.getByTestId('reader-ready'),
    },
    {
        path: '/en/reader?story=three_am_laundromat',
        ready: page => page.getByTestId('reader-ready'),
    },
    {
        path: '/en/reader?story=day_4012',
        ready: page => page.getByTestId('reader-ready'),
    },
    {
        path: '/en/notes?story=train_adventure',
        ready: page => page.locator('.notes-content [role="tablist"]'),
    },
];

// The Astro dev server compiles story modules lazily on first request, so the
// first worker to open a route eats the whole compile (>5s stalls recorded in
// character-notes.spec.ts). Warm the story modules exercised by this suite once,
// sequentially and bounded, before workers start so runs start fair.
async function globalSetup(config: FullConfig) {
    const decision = warmUpDecision({
        CI: process.env.CI,
        baseURL:
            config.projects[0]?.use.baseURL ??
            process.env.BASE_URL ??
            DEFAULT_BASE_URL,
    });
    if (!decision.run) {
        console.log(`warm-up skipped: ${decision.reason}`);
        return;
    }

    const startedAt = performance.now();
    const browser = await chromium.launch({ timeout: WARM_UP_TOTAL_MS });
    try {
        const context = await browser.newContext();
        try {
            const page = await context.newPage();
            for (const route of WARM_UP_ROUTES) {
                let remaining = remainingBudget(
                    startedAt,
                    performance.now(),
                    WARM_UP_TOTAL_MS
                );
                if (remaining <= 0) {
                    throw new Error(
                        `warm-up budget exhausted before ${route.path}`
                    );
                }
                const routeStartedAt = performance.now();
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
                    performance.now(),
                    WARM_UP_TOTAL_MS
                );
                if (remaining <= 0) {
                    throw new Error(
                        `warm-up budget exhausted before ${route.path} readiness`
                    );
                }
                try {
                    await route
                        .ready(page)
                        .waitFor({ state: 'visible', timeout: remaining });
                } catch (error) {
                    const message =
                        error instanceof Error ? error.message : String(error);
                    if (message.includes(route.path)) throw error;
                    throw new Error(
                        `warm-up ${route.path} failed: ${message}`,
                        {
                            cause: error,
                        }
                    );
                }
                console.log(
                    `warm-up ${route.path} ${Math.round(performance.now() - routeStartedAt)}ms`
                );
            }
        } finally {
            await context.close();
        }
    } finally {
        await browser.close();
    }
    console.log(`warm-up total ${Math.round(performance.now() - startedAt)}ms`);
}

export default globalSetup;
