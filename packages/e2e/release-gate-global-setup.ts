import { request, type FullConfig } from '@playwright/test';
import {
    RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV,
    VERCEL_PROTECTION_COOKIE_NAME,
    assertReleaseGateCredentialArtifactsSafe,
    assertReleaseGateCredentialPlatformSupported,
    bypassStorageStateCookies,
    getWithProtectedRedirects,
    publishReleaseGateStorageStateDir,
    readVercelJwtStorageStateFile,
    releaseGateCredentialMode,
    releaseGateTeardownStarted,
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

    // Credentialed runs require POSIX owner-only permission bits —
    // Windows cannot express them, so refuse before any credential work.
    assertReleaseGateCredentialPlatformSupported(mode);

    // Credentialed runs must never let Playwright record the protection
    // cookie into a report artifact, quote it into pw debug logs, or run
    // under UI/test-server modes that can enable tracing after setup:
    // refuse up front before any credential state is written or
    // credential material read.
    assertReleaseGateCredentialArtifactsSafe(
        config.filteredProjects,
        process.env,
        process.argv
    );

    if (mode === 'cookie-file') {
        // The operator prepared a private storage-state JSON file
        // externally; the reader enforces the file checks and returns
        // only fixed sanitized diagnostics — file contents and the cookie
        // value never reach the report. On any failure no credential
        // state may be left behind (global teardown does not run when
        // setup throws).
        try {
            const cookie = readVercelJwtStorageStateFile({
                storageStatePath:
                    process.env[RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV] ??
                    '',
                protectedUrl,
            });
            writeReleaseGateStorageState({ cookies: [cookie] });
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
        // An interrupted run can start teardown while this bootstrap was in
        // flight: teardown already removed the state dir, so writing or
        // publishing now would leave the bypass cookie on the runner with
        // nothing left to clean it up. write+publish below is synchronous —
        // teardown cannot interleave once this check passes.
        if (releaseGateTeardownStarted()) {
            throw new Error(
                'release-gate-global-setup.ts: global teardown began while ' +
                    'the bypass bootstrap was in flight — refusing to ' +
                    'write credential state nothing would clean up'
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
