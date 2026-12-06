import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';
import {
    RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV,
    assertReleaseGateStateFileOutsideRoots,
    releaseGateCredentialMode,
    releaseGateCredentialStorageState,
} from './release-gate-automation';
import { isCiEnabled } from './tests/support/ci';

/**
 * Remote-only release-gate configuration (HPA-233).
 *
 * Unlike `playwright.config.ts` there is NO `webServer`: this suite exists to
 * prove a *deployed* reader serves a specific release, so there is nothing
 * local to start and nothing local to reuse. `BASE_URL` is required and must be
 * an HTTPS origin that is neither a loopback/unspecified host nor
 * credential-bearing — a violation throws at config load, before Playwright
 * can start any process or open any page.
 */
const CONFIG_NAME = 'playwright.release-gate.config.ts';

function resolveBaseUrl(raw: string | undefined): string {
    if (!raw || raw.trim() === '') {
        throw new Error(
            `${CONFIG_NAME}: BASE_URL is required — point it at the HTTPS ` +
                'origin of the deployed reader, e.g. ' +
                'BASE_URL=https://aquila-preview-xxxx.vercel.app'
        );
    }
    let url: URL;
    try {
        url = new URL(raw);
    } catch {
        // The raw value is never echoed: an unparseable URL can carry
        // credentials or tokens in userinfo/query that must not reach
        // logs or reports.
        throw new Error(`${CONFIG_NAME}: BASE_URL is not a valid URL`);
    }
    if (url.protocol !== 'https:') {
        throw new Error(
            `${CONFIG_NAME}: BASE_URL must be HTTPS, received "${url.host}"`
        );
    }
    // Error messages echo only `url.host` (hostname + port) — never the
    // raw input, whose userinfo/query could carry secrets. Credential-
    // bearing URLs are still rejected before `url.origin` could silently
    // strip `user:pass@host`: the gate never runs against an authenticated
    // origin.
    if (url.username !== '' || url.password !== '') {
        throw new Error(
            `${CONFIG_NAME}: BASE_URL must not carry credentials, received ` +
                `"${url.host}" — url.host never includes userinfo — the ` +
                'release gate never runs against an authenticated origin'
        );
    }
    const host = url.hostname.toLowerCase();
    // A terminal DNS root dot does not make a loopback name non-local.
    const unrootedHost = host.endsWith('.') ? host.slice(0, -1) : host;
    // IPv4-mapped IPv6 ([::ffff:7f00:1] is 127.0.0.1) keeps its brackets
    // and skips the IPv4 checks below — WHATWG serializes every mapped
    // spelling to this exact hex pair, so unwrap it and judge the
    // embedded IPv4.
    const ipv4Mapped = unrootedHost.match(
        /^\[::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})\]$/
    );
    const effectiveHost = ipv4Mapped
        ? [24, 16, 8, 0]
              .map(
                  shift =>
                      ((parseInt(ipv4Mapped[1], 16) * 0x10000 +
                          parseInt(ipv4Mapped[2], 16)) >>>
                          shift) &
                      0xff
              )
              .join('.')
        : unrootedHost;
    // Loopback and unspecified hosts are rejected outright — the whole
    // 127.0.0.0/8 range (not just 127.0.0.1), 0.0.0.0, the IPv6 forms ::1 and
    // :: (hostname keeps the brackets), and every *.localhost host. A base
    // URL that resolves to the machine running the gate can silently test
    // nothing, so the full range must be unreachable, not just the canonical
    // form.
    const isLoopbackOrUnspecified =
        effectiveHost === 'localhost' ||
        effectiveHost.endsWith('.localhost') ||
        effectiveHost === '0.0.0.0' ||
        effectiveHost === '[::1]' ||
        effectiveHost === '[::]' ||
        /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(effectiveHost);
    if (isLoopbackOrUnspecified) {
        throw new Error(
            `${CONFIG_NAME}: BASE_URL must be a deployed origin, received ` +
                `"${url.host}" — the release gate never runs against a local server`
        );
    }
    if (url.pathname !== '/' || url.search !== '' || url.hash !== '') {
        throw new Error(
            `${CONFIG_NAME}: BASE_URL must be a bare origin (no path, query, ` +
                `or fragment), received "${url.host}"`
        );
    }
    return url.origin;
}

const baseURL = resolveBaseUrl(process.env.BASE_URL);
const CI = isCiEnabled(process.env.CI);
// Credentialed when EITHER bootstrap is configured: the long-lived bypass
// secret, or RELEASE_GATE_VERCEL_STORAGE_STATE_FILE pointing at an
// operator-prepared `_vercel_jwt` storage-state JSON that global setup
// validates and re-homes — the gate itself never invokes the Vercel CLI.
const credentialMode = releaseGateCredentialMode();
const hasCredential = credentialMode !== 'public';
// The outside-roots guard runs whenever the operator path is CONFIGURED,
// independent of which credential mode wins: even when the bypass secret
// takes precedence, an explicitly set storage-state file could still sit
// under a directory Playwright serves or cleans — or be the last-run
// output the runner overwrites. Config evaluation runs BEFORE Playwright's
// output cleanup and before any test-server listener exists: refuse here,
// at the earliest point. The check reads paths only — never contents.
const operatorStateFile =
    process.env[RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV];
if (operatorStateFile !== undefined && operatorStateFile !== '') {
    assertReleaseGateStateFileOutsideRoots({
        storageStatePath: operatorStateFile,
        configDir: dirname(fileURLToPath(import.meta.url)),
        testDir: 'tests',
        argv: process.argv,
        env: process.env,
    });
}

export default defineConfig({
    testDir: './tests',
    // Authenticate outside the traced browser context, then give each project
    // only Vercel's scoped bypass cookie. Global HTTP headers would also be
    // sent to the cross-origin R2 CDN, causing CORS failure and secret leakage.
    globalSetup: './release-gate-global-setup.ts',
    // The bootstrap writes the bypass cookie into a per-run private state
    // file; teardown removes it whether the run passed or failed.
    globalTeardown: './release-gate-global-teardown.ts',
    // Only the deployed-flow specs may run here; the local specs require the
    // dev server this config deliberately cannot provide.
    testMatch: /(visual-novel-deployed|auth-deployed)\.spec\.ts/,
    fullyParallel: true,
    forbidOnly: CI,
    retries: CI ? 2 : 0,
    workers: CI ? 1 : undefined,
    reporter: [['html', { open: 'never' }], ['list']],
    use: {
        baseURL,
        ...releaseGateCredentialStorageState(),
        // A gate failure must leave the evidence behind: traces are kept on
        // failure and screenshots are taken on failure. Credentialed runs
        // are the exception — Playwright records raw browser request headers
        // (the protection cookie included) into trace attachments, and the
        // release workflow uploads the failed HTML report, so traces stay
        // off whenever either credential mode is configured. Public runs
        // carry no credential and keep failure traces. Global setup
        // additionally refuses credentialed runs where a CLI/config
        // override or DEBUG selector could enable pw debug logging, so this
        // 'off' cannot be silently bypassed.
        trace: hasCredential ? 'off' : 'retain-on-failure',
        screenshot: 'only-on-failure',
    },
    projects: [
        {
            name: 'desktop-chromium',
            use: { ...devices['Desktop Chrome'] },
        },
        {
            name: 'mobile-chromium',
            use: { ...devices['Pixel 5'] },
        },
    ],
});
