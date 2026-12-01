import { expect, test, type APIResponse } from '@playwright/test';

/**
 * HPA-916 deployed guest-auth assertion: prove the DEPLOYED auth handler
 * answers a guest session lookup instead of falling into the SSR catch-all's
 * 503 "Authentication service unavailable".
 *
 * The local suite cannot prove this: `simple-auth-e2e.spec.ts` skips its
 * auth-dependent case when the probe returns 503, and local runs use Astro
 * dev rather than the bundled SSR handler Vercel serves. This spec therefore
 * runs only through `playwright.release-gate.config.ts` (no webServer,
 * HTTPS non-loopback BASE_URL required) and NEVER skips: a 503, a redirect,
 * an HTML error page, or any non-guest body fails the gate.
 *
 * The guest contract was established on known-good main: better-auth's
 * `/api/auth/get-session` answers HTTP 200 `application/json` with the JSON
 * literal `null` when the request carries no session cookie. The test
 * context is a fresh guest — the release-gate storage state contributes only
 * Vercel's scoped protection-bypass cookie, never app credentials, and the
 * spec performs no writes.
 *
 * Credential hygiene: `page.request` shares the browser context's cookie
 * jar, so the probe carries the bypass cookie. Playwright records
 * APIRequestContext traffic — raw request headers included — in retained
 * traces, and appends the same headers to the call log of any thrown
 * request error; the release workflow uploads failed Playwright reports.
 * This spec therefore disables tracing and screenshots (the page is never
 * navigated, so neither artifact can hold page content anyway) and rethrows
 * request failures without their call log, keeping the bypass secret out of
 * traces, reports, error contexts, and uploaded artifacts.
 */
test.use({ trace: 'off', screenshot: 'off' });

test.describe('Deployed guest auth', () => {
    test('get-session answers HTTP 200 with the guest JSON null body', async ({
        page,
    }) => {
        let response: APIResponse;
        try {
            response = await page.request.get('/api/auth/get-session', {
                maxRedirects: 0,
            });
        } catch (error) {
            // A failed APIRequestContext call appends "Call log:" — every
            // request header, bypass cookie included — to the error message.
            // Keep only the part before it so the secret cannot reach the
            // report, error-context, or CI log.
            const message =
                error instanceof Error ? error.message : String(error);
            throw new Error(
                'deployed /api/auth/get-session probe failed: ' +
                    message.split('\nCall log:')[0]
            );
        }

        expect(
            response.status(),
            'deployed /api/auth/get-session must answer 200 for a guest — ' +
                'a 503 means the bundled SSR auth handler failed to boot ' +
                '(the local suite skips this case, so only a deployed run ' +
                'can prove it)'
        ).toBe(200);

        const contentType = response.headers()['content-type'] ?? '';
        expect(
            contentType,
            'deployed /api/auth/get-session must answer JSON, not an HTML ' +
                'error page or redirect'
        ).toContain('application/json');

        expect(await response.json()).toBeNull();
    });
});
