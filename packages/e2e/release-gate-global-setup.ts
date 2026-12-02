import { request, type FullConfig } from '@playwright/test';
import {
    VERCEL_PROTECTION_COOKIE_NAME,
    bypassStorageStateCookies,
    getWithProtectedRedirects,
    mintVercelCliBypassCookies,
    publishReleaseGateStorageStateDir,
    releaseGateCredentialMode,
    removeReleaseGateStorageStateDir,
    resolveAutomationBypassHeaders,
    writeReleaseGateStorageState,
} from './release-gate-automation';

export default async function releaseGateGlobalSetup(
    config: FullConfig
): Promise<void> {
    const mode = releaseGateCredentialMode();
    if (mode === 'public') {
        return;
    }

    const baseURL = config.projects[0]?.use.baseURL;
    if (typeof baseURL !== 'string') {
        throw new Error(
            'release-gate-global-setup.ts: the release gate requires a string baseURL'
        );
    }
    const protectedUrl = new URL(baseURL);
    const protectedOrigin = protectedUrl.origin;

    if (mode === 'vercel-cli') {
        // The long-lived bypass secret is unavailable on this host; the
        // authenticated Vercel CLI mints a scoped `_vercel_jwt` instead.
        // mintVercelCliBypassCookies returns only fixed sanitized
        // diagnostics — CLI stdout/stderr and the header/body dumps can
        // quote credential material and never reach the report. On any
        // failure no credential state may be left behind (global teardown
        // does not run when setup throws).
        try {
            const cookies = await mintVercelCliBypassCookies({
                protectedUrl,
            });
            writeReleaseGateStorageState({ cookies });
            // Workers re-evaluate the config module in their own processes
            // and must resolve the same random path this runner chose —
            // publish it through the environment before any worker spawns.
            publishReleaseGateStorageStateDir();
        } catch (error) {
            removeReleaseGateStorageStateDir();
            throw error;
        }
        return;
    }

    const secret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
    const headers = resolveAutomationBypassHeaders(
        secret,
        baseURL,
        protectedOrigin
    );
    if (!headers) {
        throw new Error(
            'release-gate-global-setup.ts: bypass headers could not be ' +
                'scoped to the protected origin'
        );
    }

    // No context-wide extraHTTPHeaders and no baseURL: the bypass secret is
    // sent per request, only to hops validated as same-origin by
    // getWithProtectedRedirects, and every request uses maxRedirects: 0 so
    // the transport can never carry the secret across an origin boundary.
    const bootstrap = await request.newContext();
    try {
        const final = await getWithProtectedRedirects({
            startUrl: new URL('/', baseURL).toString(),
            protectedOrigin,
            headers,
            get: async (url, requestHeaders) => {
                const response = await bootstrap.get(url, {
                    headers: requestHeaders,
                    maxRedirects: 0,
                });
                return {
                    status: response.status(),
                    headers: response.headers(),
                };
            },
        });
        if (final.status < 200 || final.status >= 300) {
            throw new Error(
                'release-gate-global-setup.ts: Vercel automation bypass ' +
                    `bootstrap returned HTTP ${final.status}`
            );
        }

        const state = await bootstrap.storageState();
        const cookies = bypassStorageStateCookies(state.cookies, protectedUrl);
        // bypassStorageStateCookies only ever returns _vercel_jwt cookies, so
        // an empty result means the bypass did not take.
        if (cookies.length === 0) {
            throw new Error(
                'release-gate-global-setup.ts: Vercel automation bypass ' +
                    `bootstrap did not establish a live ${VERCEL_PROTECTION_COOKIE_NAME} ` +
                    'cookie for the protected origin'
            );
        }
        writeReleaseGateStorageState({ cookies });
        // Workers re-evaluate the config module in their own processes and
        // must resolve the same random path this runner chose — publish it
        // through the environment before any worker spawns.
        publishReleaseGateStorageStateDir();
    } catch (error) {
        // A failed setup must not leave credential-bearing state behind —
        // global teardown does not run when setup throws.
        removeReleaseGateStorageStateDir();
        throw error;
    } finally {
        await bootstrap.dispose();
    }
}
