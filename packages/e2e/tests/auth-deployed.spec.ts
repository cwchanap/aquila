import { expect, test } from '@playwright/test';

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
 */
test.describe('Deployed guest auth', () => {
    test('get-session answers HTTP 200 with the guest JSON null body', async ({
        page,
    }) => {
        const response = await page.request.get('/api/auth/get-session', {
            maxRedirects: 0,
        });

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
