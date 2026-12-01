import { randomUUID } from 'node:crypto';
import {
    chmodSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

function runnerTempRoot(): string {
    return process.env.RUNNER_TEMP ?? tmpdir();
}

/**
 * Environment variable through which global setup publishes the runner-chosen
 * state directory. Playwright workers are separate processes that re-evaluate
 * this module (and the release-gate config) — without inheritance each would
 * compute a different random path and look for a state file global setup
 * never wrote. Workers spawned after global setup inherit the runner's env,
 * so the config's `use.storageState` resolves to the exact path the runner
 * wrote. The value is only honored when it has the shape this module itself
 * generates (a direct child of the runner temp dir with the expected prefix),
 * so a stray or hostile environment cannot point the gate at arbitrary state.
 */
export const RELEASE_GATE_STORAGE_STATE_DIR_ENV =
    'AQUILA_RELEASE_GATE_STORAGE_STATE_DIR';

function isPlausibleStateDir(dir: string): boolean {
    return (
        dirname(dir) === runnerTempRoot() &&
        basename(dir).startsWith('aquila-release-gate-')
    );
}

function resolveStorageStateDir(): string {
    const inherited = process.env[RELEASE_GATE_STORAGE_STATE_DIR_ENV];
    if (inherited !== undefined && isPlausibleStateDir(inherited)) {
        return inherited;
    }
    return join(runnerTempRoot(), `aquila-release-gate-${randomUUID()}`);
}

/**
 * Per-run private directory for the credential-bearing storage state. The
 * name is random so concurrent or repeated gate runs on a shared runner can
 * never read or overwrite each other's state, and the 0700/0600 permissions
 * keep the Vercel bypass cookie unreadable to other local users. The runner
 * evaluates this module once for config + global setup/teardown; workers get
 * the same directory through `RELEASE_GATE_STORAGE_STATE_DIR_ENV`, published
 * by `publishReleaseGateStorageStateDir()` before workers spawn, and the
 * resulting path string reaches them through `use.storageState`.
 */
export const RELEASE_GATE_STORAGE_STATE_DIR = resolveStorageStateDir();
export const RELEASE_GATE_STORAGE_STATE_PATH = join(
    RELEASE_GATE_STORAGE_STATE_DIR,
    'storage-state.json'
);

/** Vercel's deployment-protection bypass cookie — the only cookie the gate persists or forwards. */
export const VERCEL_PROTECTION_COOKIE_NAME = '_vercel_jwt';

export const MAX_RELEASE_GATE_BOOTSTRAP_REDIRECTS = 5;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export function resolveAutomationBypassHeaders(
    secret: string | undefined,
    requestUrl: string,
    protectedOrigin: string
): Record<string, string> | undefined {
    if (!secret || new URL(requestUrl).origin !== protectedOrigin) {
        return undefined;
    }
    return {
        'x-vercel-protection-bypass': secret,
        'x-vercel-set-bypass-cookie': 'true',
    };
}

export type StorageStateCookie = {
    name: string;
    value: string;
    domain: string;
    path: string;
    expires?: number;
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: string;
};

export type ReleaseGateStorageState =
    | string
    | {
          cookies?: readonly StorageStateCookie[];
          origins?: readonly unknown[];
      }
    | undefined;

// Playwright's own cookie scoping (server/network.ts cookieMatchesURL):
// a cookie is sent when its domain matches the host exactly or as a
// dot-prefixed parent domain, its path prefixes the request path, and it is
// not Secure-only over plain HTTP.
function domainMatches(hostname: string, cookieDomain: string): boolean {
    if (hostname === cookieDomain) {
        return true;
    }
    if (!cookieDomain.startsWith('.')) {
        return false;
    }
    return `.${hostname}`.endsWith(cookieDomain);
}

function pathMatches(requestPath: string, cookiePath: string): boolean {
    if (requestPath === cookiePath) {
        return true;
    }
    if (!requestPath.startsWith(cookiePath)) {
        return false;
    }
    return cookiePath.endsWith('/') || requestPath[cookiePath.length] === '/';
}

function cookieMatchesUrl(cookie: StorageStateCookie, url: URL): boolean {
    return (
        domainMatches(url.hostname, cookie.domain) &&
        pathMatches(url.pathname, cookie.path) &&
        !(cookie.secure && url.protocol !== 'https:')
    );
}

/**
 * Storage-state `expires` is unix seconds; -1 (or any negative) marks a
 * session cookie, which stays live until the browser closes. A cookie whose
 * expiry has passed must never be forwarded — sending it would look like a
 * stale credential and, worse, an expired bypass cookie silently fails the
 * gate with an opaque 401.
 */
function isLiveCookie(cookie: StorageStateCookie, nowMs?: number): boolean {
    if (cookie.expires === undefined || cookie.expires < 0) {
        return true;
    }
    return cookie.expires * 1000 > (nowMs ?? Date.now());
}

function readStorageState(path: string): {
    cookies?: readonly StorageStateCookie[];
} {
    let raw: string;
    try {
        raw = readFileSync(path, 'utf8');
    } catch {
        throw new Error(
            `release-gate-automation: storage state not readable at ${path} — ` +
                'global setup writes it only when VERCEL_AUTOMATION_BYPASS_SECRET is set'
        );
    }
    return JSON.parse(raw) as {
        cookies?: readonly StorageStateCookie[];
    };
}

/**
 * The `Cookie` header a browser context would send for `url`, rebuilt from
 * the release-gate storage state (a path written by global setup, or an
 * inline state object). Only verified Vercel protection cookies are ever
 * forwarded — the guest probe must not replay session or nonce cookies a
 * bootstrap happened to capture. The deployed auth probe cannot use
 * `page.request`: Playwright records every APIRequestContext call as a
 * report step, and a thrown request error carries its full call log — every
 * request header, bypass cookie included — into the serialized HTML report
 * the release workflow uploads. A plain `fetch` never enters that
 * instrumentation, so the probe sends the same scoped cookie explicitly
 * instead.
 */
export function cookieHeaderForUrl(
    storageState: ReleaseGateStorageState,
    url: URL
): string | undefined {
    if (storageState === undefined) {
        return undefined;
    }
    const state =
        typeof storageState === 'string'
            ? readStorageState(storageState)
            : storageState;
    const cookies = (state.cookies ?? []).filter(
        cookie =>
            cookie.name === VERCEL_PROTECTION_COOKIE_NAME &&
            cookieMatchesUrl(cookie, url) &&
            isLiveCookie(cookie)
    );
    if (cookies.length === 0) {
        return undefined;
    }
    return cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; ');
}

const ERRNO_CODE = /^[A-Z][A-Z0-9_]{1,40}$/;

/**
 * A report-safe error code for a failed fetch: walks the undici cause chain
 * for an errno-style `code` (ENOTFOUND, UND_ERR_*, …) or the TimeoutError
 * name. fetch error *messages* can quote request header values — the bypass
 * cookie included — so only these allowlisted tokens may reach the
 * serialized report, never the raw message or cause.
 */
export function probeErrorCode(error: unknown): string | undefined {
    let current: unknown = error;
    for (let depth = 0; depth < 4; depth += 1) {
        if (current === null || typeof current !== 'object') {
            return undefined;
        }
        const name = (current as { name?: unknown }).name;
        if (name === 'TimeoutError') {
            return 'TIMEOUT';
        }
        if (name === 'AbortError') {
            return 'ABORTED';
        }
        const code = (current as { code?: unknown }).code;
        if (typeof code === 'string' && ERRNO_CODE.test(code)) {
            return code;
        }
        current = (current as { cause?: unknown }).cause;
    }
    return undefined;
}

/**
 * Read a probe response body as JSON without leaking it. undici's `json()`
 * throws a SyntaxError whose message quotes the offending body text — for a
 * session payload that is user data — so any read/parse failure is replaced
 * by a fixed diagnostic. The parsed value itself is returned untouched; the
 * caller decides how to assert on it without serializing it into a report.
 */
export async function readProbeJsonBody(response: Response): Promise<unknown> {
    try {
        return await response.json();
    } catch {
        throw new Error(
            'release-gate-automation: probe response body is not valid ' +
                'JSON — expected the guest JSON literal null'
        );
    }
}

export type BootstrapHopResponse = {
    status: number;
    /** Lowercased response header map (Playwright `APIResponse.headers()`). */
    headers: Record<string, string>;
};

export type BootstrapHopGet = (
    url: string,
    headers: Record<string, string>
) => Promise<BootstrapHopResponse>;

/**
 * GET `startUrl` carrying `headers`, following redirects manually. The
 * headers hold the long-lived Vercel bypass secret, and Playwright's request
 * context (like a browser) would carry context-wide headers across origins —
 * so redirects are NEVER delegated to the transport: every hop is validated
 * to stay on `protectedOrigin` before the secret-bearing headers are sent to
 * it. Any transport error is replaced by a fixed diagnostic because request
 * failures can quote request headers — the secret included — in their
 * message or call log.
 */
export async function getWithProtectedRedirects(options: {
    startUrl: string;
    protectedOrigin: string;
    headers: Record<string, string>;
    get: BootstrapHopGet;
    maxRedirects?: number;
}): Promise<BootstrapHopResponse & { url: string }> {
    const maxRedirects =
        options.maxRedirects ?? MAX_RELEASE_GATE_BOOTSTRAP_REDIRECTS;
    if (new URL(options.startUrl).origin !== options.protectedOrigin) {
        throw new Error(
            'release-gate-automation: bypass bootstrap start URL is not on ' +
                `the protected origin ${options.protectedOrigin}`
        );
    }
    let url = options.startUrl;
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
        let response: BootstrapHopResponse;
        try {
            response = await options.get(url, options.headers);
        } catch {
            throw new Error(
                'release-gate-automation: bypass bootstrap request failed ' +
                    '(transport error — details withheld because request ' +
                    'errors can quote credential-bearing headers)'
            );
        }
        if (!REDIRECT_STATUSES.has(response.status)) {
            return { url, status: response.status, headers: response.headers };
        }
        const location = response.headers['location'];
        if (typeof location !== 'string' || location === '') {
            throw new Error(
                'release-gate-automation: bypass bootstrap redirect ' +
                    `HTTP ${response.status} carried no Location header`
            );
        }
        let next: URL;
        try {
            next = new URL(location, url);
        } catch {
            throw new Error(
                'release-gate-automation: bypass bootstrap redirect ' +
                    'Location is not a valid URL'
            );
        }
        // `origin` ignores userinfo, so check it explicitly: a credentialed
        // redirect target would smuggle Basic-auth material to the hop.
        if (
            next.origin !== options.protectedOrigin ||
            next.username !== '' ||
            next.password !== ''
        ) {
            throw new Error(
                'release-gate-automation: bypass bootstrap redirect left ' +
                    `the protected origin ${options.protectedOrigin} — ` +
                    'refusing to follow so the bypass secret is never sent ' +
                    'cross-origin'
            );
        }
        url = next.toString();
    }
    throw new Error(
        'release-gate-automation: bypass bootstrap exceeded ' +
            `${maxRedirects} same-origin redirects`
    );
}

/**
 * Reduce a bootstrap `storageState()` result to the cookies the gate may
 * persist: live `_vercel_jwt` cookies scoped to the protected origin only.
 * Session extras (nonces, app sessions, anything unknown) are dropped — the
 * gate fails closed rather than persisting cookies it cannot vouch for.
 */
export function bypassStorageStateCookies(
    cookies: readonly StorageStateCookie[] | undefined,
    protectedUrl: URL,
    nowMs?: number
): StorageStateCookie[] {
    return (cookies ?? []).filter(
        cookie =>
            cookie.name === VERCEL_PROTECTION_COOKIE_NAME &&
            cookieMatchesUrl(cookie, protectedUrl) &&
            isLiveCookie(cookie, nowMs)
    );
}

/**
 * Write the scrubbed storage state into the per-run private directory.
 * `origins` is always written empty: the gate needs only the protection
 * cookie, never persisted localStorage.
 */
export function writeReleaseGateStorageState(state: {
    cookies: readonly StorageStateCookie[];
}): void {
    mkdirSync(RELEASE_GATE_STORAGE_STATE_DIR, {
        recursive: true,
        mode: 0o700,
    });
    writeFileSync(
        RELEASE_GATE_STORAGE_STATE_PATH,
        JSON.stringify({ cookies: state.cookies, origins: [] }),
        { mode: 0o600 }
    );
    // `mode` only applies when the file is created; enforce it after write so
    // a pre-existing or umask-relaxed file can never stay group/world-readable.
    chmodSync(RELEASE_GATE_STORAGE_STATE_PATH, 0o600);
}

/**
 * Publish this process's state directory to worker processes. Global setup
 * calls this after the credential-bearing state is written and before any
 * worker spawns; each worker's config evaluation then resolves the same
 * `RELEASE_GATE_STORAGE_STATE_DIR`/`_PATH` the runner used.
 */
export function publishReleaseGateStorageStateDir(): void {
    process.env[RELEASE_GATE_STORAGE_STATE_DIR_ENV] =
        RELEASE_GATE_STORAGE_STATE_DIR;
}

/** Remove the per-run private directory; safe to call when it never existed. */
export function removeReleaseGateStorageStateDir(): void {
    rmSync(RELEASE_GATE_STORAGE_STATE_DIR, {
        recursive: true,
        force: true,
    });
}
