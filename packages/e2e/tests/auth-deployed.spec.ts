import { expect, test } from '@playwright/test';
import { cookieHeaderForUrl, probeErrorCode } from '../release-gate-automation';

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
 * literal `null` when the request carries no session cookie. The request is
 * a fresh guest — it carries only Vercel's scoped protection-bypass cookie
 * when the release gate is configured with one, never app credentials, and
 * performs no writes.
 *
 * Credential hygiene: the probe deliberately does NOT use `page.request`.
 * Playwright records every APIRequestContext call as a report step, and a
 * thrown request error carries its full call log — every request header,
 * bypass cookie included — into the serialized HTML report the release
 * workflow uploads; no supported API redacts step errors. A plain `fetch`
 * never enters Playwright's instrumentation (no step, no trace, no call
 * log), so the same scoped cookie is sent explicitly via `cookieHeaderForUrl`,
 * which applies Playwright's own domain/path matching to the release-gate
 * storage state. `redirect: 'manual'` preserves the original
 * `maxRedirects: 0` semantics — a redirect surfaces as its 3xx status and
 * fails the 200 assertion instead of being followed.
 */
test.describe('Deployed guest auth', () => {
    test('get-session answers HTTP 200 with the guest JSON null body', async () => {
        const baseURL = test.info().project.use.baseURL;
        if (typeof baseURL !== 'string' || baseURL === '') {
            throw new Error(
                'auth-deployed.spec.ts: the release-gate config must provide ' +
                    'a string use.baseURL'
            );
        }
        const url = new URL('/api/auth/get-session', baseURL);
        const cookie = cookieHeaderForUrl(
            test.info().project.use.storageState,
            url
        );

        let response: Response;
        try {
            response = await fetch(url, {
                redirect: 'manual',
                signal: AbortSignal.timeout(30_000),
                headers: cookie === undefined ? {} : { cookie },
            });
        } catch (error) {
            // fetch/undici errors can quote request header values — the
            // bypass cookie included — in error.message/cause, so only an
            // allowlisted error code may reach the serialized report.
            const code = probeErrorCode(error);
            throw new Error(`GET ${url} failed${code ? ` (${code})` : ''}`);
        }

        expect(
            response.status,
            'deployed /api/auth/get-session must answer 200 for a guest — ' +
                'a 503 means the bundled SSR auth handler failed to boot ' +
                '(the local suite skips this case, so only a deployed run ' +
                'can prove it)'
        ).toBe(200);

        const contentType = response.headers.get('content-type') ?? '';
        expect(
            contentType,
            'deployed /api/auth/get-session must answer JSON, not an HTML ' +
                'error page or redirect'
        ).toContain('application/json');

        expect(await response.json()).toBeNull();
    });
});
