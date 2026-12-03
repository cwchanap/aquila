import { randomUUID } from 'node:crypto';
import {
    chmodSync,
    closeSync,
    constants,
    fstatSync,
    mkdirSync,
    openSync,
    readFileSync,
    readSync,
    realpathSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import {
    basename,
    dirname,
    isAbsolute,
    join,
    relative,
    resolve,
    sep,
} from 'node:path';

function runnerTempRoot(): string {
    // resolve() normalizes trailing slashes and dot segments so the
    // dirname() comparison in isPlausibleStateDir always agrees with the
    // join() that builds the path — a trailing slash in RUNNER_TEMP must not
    // make workers reject the directory the runner published.
    return resolve(process.env.RUNNER_TEMP ?? tmpdir());
}

/**
 * Environment variable through which global setup publishes the runner-chosen
 * state directory to Playwright worker processes. Workers are separate
 * processes that re-evaluate this module (and the release-gate config) —
 * without inheritance each would compute a different random path and look
 * for a state file global setup never wrote.
 *
 * The value is consumed ONLY inside real Playwright worker processes —
 * identified by the workerProcessEntry argv plus TEST_WORKER_INDEX (see
 * isPlaywrightWorkerProcess), never by inherited env markers alone, so a
 * runner launched from inside a worker cannot adopt a seeded path.
 * Everywhere else — the runner itself, `playwright test --list`,
 * teardown — a pre-seeded value is ignored so the process always resolves
 * a fresh private per-run directory. The runner must
 * exclusively create and own that directory: adopting a pre-seeded path
 * could overwrite another run's state, and cleanup could delete a directory
 * this run never created. Even inside a worker the value is honored only
 * when it has the shape this module itself generates (a direct child of the
 * runner temp dir with the expected prefix), so a stray or hostile
 * environment cannot point the gate at arbitrary state.
 */
export const RELEASE_GATE_STORAGE_STATE_DIR_ENV =
    'AQUILA_RELEASE_GATE_STORAGE_STATE_DIR';

/**
 * Canonical path of the installed Playwright worker entry, resolved through
 * the DECLARED `@playwright/test` dependency: its package.json realpaths
 * into the package's own node_modules, which always contains the sibling
 * `playwright` package that package drives (npm flat, bun .bun store and
 * pnpm .pnpm layouts all place it there). Both sides are realpath'd, so
 * symlinked installs compare canonical paths. Returns null on ANY
 * resolution error or unexpected layout — callers fail closed.
 */
function resolvePlaywrightWorkerEntry(): string | null {
    try {
        const require = createRequire(import.meta.url);
        const testPkgJson = realpathSync(
            require.resolve('@playwright/test/package.json')
        );
        const testDir = dirname(testPkgJson);
        const scopeDir = dirname(testDir);
        const nodeModulesDir = dirname(scopeDir);
        // Expect exactly .../node_modules/@playwright/test/package.json —
        // anything else is an unexpected layout; fail closed.
        if (
            basename(testDir) !== 'test' ||
            basename(scopeDir) !== '@playwright' ||
            basename(nodeModulesDir) !== 'node_modules'
        ) {
            return null;
        }
        return realpathSync(
            join(
                nodeModulesDir,
                'playwright',
                'lib',
                'worker',
                'workerProcessEntry.js'
            )
        );
    } catch {
        return null;
    }
}

const PLAYWRIGHT_WORKER_ENTRY = resolvePlaywrightWorkerEntry();

/**
 * True only inside a real Playwright worker process. Two facts must BOTH
 * hold:
 *
 * - argv[1] realpaths to EXACTLY the installed Playwright worker entry
 *   resolved above — canonical equality, not a suffix or basename match,
 *   so no foreign script (even one sitting at a look-alike
 *   `playwright/lib/worker/workerProcessEntry.js` path or behind a
 *   symlink) can satisfy it. This is genuinely process-local: a runner
 *   launched from inside a worker inherits the env markers below but its
 *   argv[1] is the Playwright CLI or a wrapper, so it stays on runner
 *   semantics.
 * - TEST_WORKER_INDEX is a decimal index — workerProcessEntry sets it
 *   (with TEST_PARALLEL_INDEX) before config/test modules load; the runner
 *   never has it.
 *
 * If Playwright's layout or resolution fails, PLAYWRIGHT_WORKER_ENTRY is
 * null and this returns false everywhere: workers fall back to runner
 * semantics, ignore the published dir, and the harness spec fails loudly
 * on the missing state file — never silently trusting a spoofable marker.
 */
function isPlaywrightWorkerProcess(): boolean {
    const entry = process.argv[1];
    if (
        PLAYWRIGHT_WORKER_ENTRY === null ||
        typeof entry !== 'string' ||
        entry === ''
    ) {
        return false;
    }
    let realEntry: string;
    try {
        realEntry = realpathSync(entry);
    } catch {
        return false;
    }
    return (
        realEntry === PLAYWRIGHT_WORKER_ENTRY &&
        /^\d+$/.test(process.env.TEST_WORKER_INDEX ?? '')
    );
}

function isPlausibleStateDir(dir: string): boolean {
    return (
        dirname(dir) === runnerTempRoot() &&
        basename(dir).startsWith('aquila-release-gate-')
    );
}

function resolveStorageStateDir(): string {
    if (isPlaywrightWorkerProcess()) {
        const inherited = process.env[RELEASE_GATE_STORAGE_STATE_DIR_ENV];
        if (inherited !== undefined && isPlausibleStateDir(inherited)) {
            return inherited;
        }
    }
    return join(runnerTempRoot(), `aquila-release-gate-${randomUUID()}`);
}

/**
 * Per-run private directory for the credential-bearing storage state. The
 * name is random so concurrent or repeated gate runs on a shared runner can
 * never read or overwrite each other's state, and the 0700/0600 permissions
 * keep the Vercel bypass cookie unreadable to other local users.
 *
 * Ownership is exclusive to the creating process: the runner resolves a
 * fresh random path, `writeReleaseGateStorageState` marks ownership only
 * after its non-recursive mkdir proves this process created the directory,
 * and `removeReleaseGateStorageStateDir` acts solely on a directory this
 * process created — a pre-seeded or foreign path is never adopted, written
 * to, or deleted. Workers never create or remove it; they resolve the same
 * path through the runner-published environment variable, and the resulting
 * path string reaches them through `use.storageState`.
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

// Mirror Playwright's cookie scoping semantics: a cookie is sent when its
// domain matches the host exactly or as a dot-prefixed parent domain, its
// path prefixes the request path, and it is not Secure-only over plain HTTP.
// Domain names are case-insensitive.
function domainMatches(hostname: string, cookieDomain: string): boolean {
    const normalizedCookieDomain = cookieDomain.toLowerCase();
    if (hostname === normalizedCookieDomain) {
        return true;
    }
    if (!normalizedCookieDomain.startsWith('.')) {
        return false;
    }
    return `.${hostname}`.endsWith(normalizedCookieDomain);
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
                'global setup writes it in credentialed modes ' +
                '(VERCEL_AUTOMATION_BYPASS_SECRET or ' +
                `${RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV})`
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
    const protectionCookies = (state.cookies ?? []).filter(
        cookie =>
            cookie.name === VERCEL_PROTECTION_COOKIE_NAME &&
            cookieMatchesUrl(cookie, url)
    );
    const cookies = protectionCookies.filter(cookie => isLiveCookie(cookie));
    if (cookies.length === 0) {
        if (protectionCookies.length > 0) {
            throw new Error(
                'release-gate-automation: the configured ' +
                    `${VERCEL_PROTECTION_COOKIE_NAME} cookie for this ` +
                    'deployment has expired — refresh the release-gate ' +
                    'credential instead of probing unauthenticated'
            );
        }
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
 * persist: live `_vercel_jwt` cookies host-pinned to the deployment.
 * Session extras (nonces, app sessions, anything unknown) are dropped — the
 * gate fails closed rather than persisting cookies it cannot vouch for.
 * The pin is the deployment hostname exactly, the same constraint the
 * operator-file path enforces: a parent-domain scope (e.g. `.example.com`
 * on `preview.example.com`) would travel to every sibling subdomain once
 * installed in the browser context.
 */
export function bypassStorageStateCookies(
    cookies: readonly StorageStateCookie[] | undefined,
    protectedUrl: URL,
    nowMs?: number
): StorageStateCookie[] {
    return (cookies ?? []).filter(
        cookie =>
            cookie.name === VERCEL_PROTECTION_COOKIE_NAME &&
            cookie.domain.toLowerCase() === protectedUrl.hostname &&
            isLiveCookie(cookie, nowMs)
    );
}

/**
 * Environment variable pointing at an operator-prepared Playwright-style
 * storage-state JSON file holding the scoped `_vercel_jwt` cookie for the
 * protected deployment. In this mode the release gate never mints or
 * transports the long-lived bypass secret and never invokes the Vercel
 * CLI — it only validates the file and re-homes the single cookie into
 * its private per-run storage state. The file must be a regular file
 * (never a symlink) accessible only by its owner; see
 * readVercelJwtStorageStateFile for the enforced checks.
 */
export const RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV =
    'RELEASE_GATE_VERCEL_STORAGE_STATE_FILE';

/**
 * How the release gate authenticates to a protected deployment, in
 * precedence order:
 *
 * 1. `bypass-secret` — `VERCEL_AUTOMATION_BYPASS_SECRET` is set: global
 *    setup bootstraps through Playwright requests carrying the long-lived
 *    secret, exactly as before. This path always wins when both are set.
 * 2. `cookie-file` — `RELEASE_GATE_VERCEL_STORAGE_STATE_FILE` is set and
 *    no bypass secret is: global setup validates the operator-prepared
 *    storage-state file and persists the `_vercel_jwt` cookie it holds.
 * 3. `public` — neither is set: the run stays unauthenticated.
 */
export type ReleaseGateCredentialMode =
    'bypass-secret' | 'cookie-file' | 'public';

export function releaseGateCredentialMode(
    env: NodeJS.ProcessEnv = process.env
): ReleaseGateCredentialMode {
    if (env.VERCEL_AUTOMATION_BYPASS_SECRET) {
        return 'bypass-secret';
    }
    if (env[RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV]) {
        return 'cookie-file';
    }
    return 'public';
}

/**
 * True when the run carries a credential the workers' browser context needs
 * (`use.storageState` + traces off). Both credentialed modes qualify; only
 * `public` does not.
 */
export function releaseGateRequiresCredentialState(
    env: NodeJS.ProcessEnv = process.env
): boolean {
    return releaseGateCredentialMode(env) !== 'public';
}

/**
 * Suffix appended to fixed file diagnostics when the underlying fs error
 * carries an errno-style `code` (ENOENT, EACCES, …). Codes are safe tokens;
 * error messages and file contents are not and never appear here.
 */
function fsErrorCodeSuffix(error: unknown): string {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' && ERRNO_CODE.test(code)
        ? ` (${code})`
        : '';
}

const STORAGE_STATE_FILE_MAX_BYTES = 64 * 1024;

/**
 * Largest `expires` value (unix seconds) Playwright can restore into a
 * browser context — kMaxCookieExpiresDateInSeconds in playwright-core.
 * A value above it passes every sanity check here but fails Chromium
 * context creation when the state is loaded.
 */
const STORAGE_STATE_MAX_EXPIRES = 253402300799;

/** Playwright storage-state `sameSite` accepts exactly these values. */
const STORAGE_STATE_SAME_SITE_VALUES = new Set(['Strict', 'Lax', 'None']);

/**
 * RFC 6265 cookie-octet guard for the persisted token: every character
 * must be a legal cookie-octet, so whitespace, control bytes and the
 * structural characters (';', ',', '"', '\\') can never smuggle a second
 * cookie into the Cookie header.
 */
const STORAGE_STATE_COOKIE_VALUE =
    /^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]+$/;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Read and validate the operator-prepared Playwright-style storage-state
 * JSON file named by RELEASE_GATE_VERCEL_STORAGE_STATE_FILE, returning
 * the single `_vercel_jwt` cookie re-homed for `protectedUrl`.
 *
 * The file sits next to credential material, so it is accepted only in
 * the most conservative shape:
 *
 * - a non-empty path opened READ-ONLY, without following symlinks where
 *   the platform supports it (O_NOFOLLOW) — a link fails the open itself
 *   rather than being silently followed, closing the lstat-then-read
 *   TOCTOU window;
 * - the SAME open descriptor verified with fstat: a regular file with
 *   owner-only permissions on POSIX (operators should create it under
 *   `umask 077`); Windows exposes no meaningful mode bits, so the check
 *   applies only where it can be enforced. O_NONBLOCK keeps exotic node
 *   types (FIFO, device) from hanging the open before fstat rejects them;
 * - at most 64 KiB read from that descriptor — oversized input is
 *   rejected, and truncated JSON fails the parse with a fixed
 *   diagnostic that never quotes the offending bytes;
 * - exactly one cookie and NO origins/localStorage — extra cookies are
 *   rejected outright (an app session cookie is never silently filtered
 *   away), and the single cookie is pinned to the deployment: name
 *   `_vercel_jwt`, domain equal to the BASE_URL hostname exactly (no
 *   inference, no parent or dot domain), path `/`, Secure and HttpOnly,
 *   a non-empty token value, an optional sameSite of Strict/Lax/None,
 *   and a finite `expires` in unix seconds still in the future when read
 *   and within the range Playwright can restore — fractional expiries are
 *   floored because Playwright/Chromium exports Max-Age cookies that way;
 *   session cookies, malformed or non-finite expiries, and wrong field
 *   types are all refused.
 *
 * Diagnostics are fixed strings plus the operator-supplied path: file
 * contents, field values and the cookie value never appear in errors,
 * and the source file is only ever read — never deleted, truncated or
 * overwritten.
 */
export function readVercelJwtStorageStateFile(options: {
    storageStatePath: string;
    protectedUrl: URL;
    nowMs?: number;
    /** Test seam — defaults to process.platform. */
    platform?: NodeJS.Platform;
    /** Test seam — defaults to whether fs.constants.O_NOFOLLOW exists. */
    noFollowSupported?: boolean;
}): StorageStateCookie {
    const storageStatePath = options.storageStatePath;
    const describe = (reason: string): Error =>
        new Error(
            'release-gate-automation: ' +
                `${RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV} file ` +
                `${storageStatePath} ${reason}`
        );
    if (storageStatePath.trim() === '') {
        throw describe(
            'path is empty — point it at a private storage-state JSON file'
        );
    }

    // Windows ACLs cannot express the owner-only bits this contract
    // requires, so credentialed file reads are POSIX-only — enforced here
    // as well as at the run level so a direct call fails closed too.
    const platform = options.platform ?? process.platform;
    if (platform === 'win32') {
        throw describe(
            'requires POSIX owner-only permission bits — credentialed ' +
                'release-gate runs are not supported on Windows'
        );
    }
    // Where O_NOFOLLOW does not exist a symlink cannot be refused at open
    // time, so the file is never read without symlink protection.
    const platformNoFollow: unknown = (
        constants as unknown as Record<string, unknown>
    ).O_NOFOLLOW;
    const noFollowSupported =
        options.noFollowSupported ??
        (typeof platformNoFollow === 'number' && platformNoFollow !== 0);
    if (!noFollowSupported) {
        throw describe(
            'platform does not support O_NOFOLLOW — refusing to read ' +
                'without symlink protection'
        );
    }
    const openFlags =
        constants.O_RDONLY |
        (typeof platformNoFollow === 'number' ? platformNoFollow : 0) |
        (constants.O_NONBLOCK ?? 0);
    let fd: number;
    try {
        fd = openSync(storageStatePath, openFlags);
    } catch (error) {
        throw describe(`could not be opened${fsErrorCodeSuffix(error)}`);
    }

    let text: string;
    try {
        const stats = fstatSync(fd);
        if (!stats.isFile()) {
            throw describe('is not a regular file');
        }
        if ((stats.mode & 0o077) !== 0) {
            throw describe(
                'must be accessible only by its owner (no group/other ' +
                    'permission bits — create it under umask 077)'
            );
        }
        const buffer = Buffer.alloc(STORAGE_STATE_FILE_MAX_BYTES + 1);
        let offset = 0;
        while (offset < buffer.length) {
            const count = readSync(
                fd,
                buffer,
                offset,
                buffer.length - offset,
                null
            );
            if (count === 0) {
                break;
            }
            offset += count;
        }
        if (offset > STORAGE_STATE_FILE_MAX_BYTES) {
            throw describe(
                `exceeds the ${STORAGE_STATE_FILE_MAX_BYTES}-byte limit`
            );
        }
        text = buffer.subarray(0, offset).toString('utf8');
    } catch (error) {
        if (
            error instanceof Error &&
            error.message.startsWith('release-gate-automation:')
        ) {
            throw error;
        }
        throw describe(`could not be read${fsErrorCodeSuffix(error)}`);
    } finally {
        try {
            closeSync(fd);
        } catch {
            // The descriptor is already gone; nothing left to clean up.
        }
    }

    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        // A SyntaxError message quotes the offending input — never chain it.
        throw describe('is not valid JSON');
    }
    if (!isPlainRecord(parsed)) {
        throw describe('must contain a JSON object');
    }
    const { cookies, origins } = parsed;
    if (!Array.isArray(cookies) || cookies.length !== 1) {
        throw describe('must contain exactly one cookie');
    }
    if (
        origins !== undefined &&
        (!Array.isArray(origins) || origins.length !== 0)
    ) {
        throw describe(
            'must not carry origins/localStorage entries — the gate ' +
                'persists cookies only'
        );
    }
    const cookie = cookies[0];
    if (!isPlainRecord(cookie)) {
        throw describe('cookie must be a JSON object');
    }
    if (cookie.name !== VERCEL_PROTECTION_COOKIE_NAME) {
        throw describe(`cookie name must be ${VERCEL_PROTECTION_COOKIE_NAME}`);
    }
    if (
        typeof cookie.value !== 'string' ||
        cookie.value === '' ||
        !STORAGE_STATE_COOKIE_VALUE.test(cookie.value)
    ) {
        throw describe('cookie value must be a non-empty token string');
    }
    if (
        typeof cookie.domain !== 'string' ||
        cookie.domain.toLowerCase() !== options.protectedUrl.hostname
    ) {
        throw describe(
            'cookie domain must equal the deployment hostname exactly'
        );
    }
    if (cookie.path !== '/') {
        throw describe("cookie path must be '/'");
    }
    if (cookie.secure !== true) {
        throw describe('cookie must be Secure');
    }
    if (cookie.httpOnly !== true) {
        throw describe('cookie must be HttpOnly');
    }
    const expires = cookie.expires;
    const nowMs = options.nowMs ?? Date.now();
    const expiresSeconds =
        typeof expires === 'number' && Number.isFinite(expires)
            ? Math.floor(expires)
            : Number.NaN;
    if (
        !Number.isFinite(expiresSeconds) ||
        expiresSeconds > STORAGE_STATE_MAX_EXPIRES ||
        expiresSeconds * 1000 <= nowMs
    ) {
        throw describe(
            'cookie expires must be a finite unix timestamp in seconds ' +
                `in the future and at most ${STORAGE_STATE_MAX_EXPIRES} — ` +
                'session cookies are not accepted'
        );
    }
    let sameSite: string | undefined;
    if (cookie.sameSite !== undefined) {
        if (
            typeof cookie.sameSite !== 'string' ||
            !STORAGE_STATE_SAME_SITE_VALUES.has(cookie.sameSite)
        ) {
            throw describe('cookie sameSite must be Strict, Lax or None');
        }
        sameSite = cookie.sameSite;
    }

    return {
        name: VERCEL_PROTECTION_COOKIE_NAME,
        value: cookie.value,
        domain: options.protectedUrl.hostname,
        path: '/',
        expires: expiresSeconds,
        httpOnly: true,
        secure: true,
        ...(sameSite === undefined ? {} : { sameSite }),
    };
}

/**
 * Playwright debug logging follows the `debug` package semantics its
 * runner and workers share: DEBUG is split on commas and whitespace, a
 * leading '-' marks a skip selector, and '*' is the only wildcard. Every
 * Playwright namespace lives under `pw` — `pw` itself or `pw:<channel>`
 * — and several of them (`pw:api`, `pw:channel`, `pw:protocol`, …)
 * quote credential-bearing material: request headers carrying the
 * protection cookie, returned cookies, and storage state. A credentialed
 * run must therefore never let ANY positive selector reach the `pw`
 * namespace tree, whatever channels a future Playwright version adds.
 */

/**
 * True when a positive DEBUG selector glob could enable ANY Playwright
 * `pw` namespace — `pw` itself or anything under `pw:` — decided from
 * the glob's leading literal run so no namespace list has to stay
 * current:
 *
 * - a selector starting with '*' can swallow the whole `pw:` prefix and
 *   still land its literals on a `pw:*` suffix — always capable;
 * - a literal prefix already starting `pw:` names the namespace tree
 *   directly (`pw:api`, `pw:*`, `pw:test:protocol`, …);
 * - `pw`, or `pw` followed by a star, reaches `pw` itself and every
 *   `pw:*` child (`pw`, `pw*`, `pw:*`);
 * - `p` followed by a star can consume `w:` inside the star and still
 *   land on a `pw:*` name (`p*`, `p*x`);
 * - anything else (`api`, `pwx`, `pw-foo`, bare `p`) can never match a
 *   `pw` namespace.
 */
function debugSelectorCanReachPwNamespace(selector: string): boolean {
    const starIndex = selector.indexOf('*');
    const literalPrefix =
        starIndex === -1 ? selector : selector.slice(0, starIndex);
    if (literalPrefix.startsWith('pw:')) {
        return true;
    }
    if (literalPrefix === 'pw') {
        return true;
    }
    if (literalPrefix === 'p') {
        return starIndex !== -1;
    }
    return literalPrefix === '';
}

/**
 * True when the DEBUG selectors in `env` include ANY positive selector
 * that could enable a Playwright `pw` debug namespace. Skips are
 * deliberately not honored: the gate cannot enumerate every `pw:*`
 * channel a skip selector would need to cover, so a matching negative
 * cannot be trusted to neutralize a positive one — only a DEBUG value
 * with no pw-capable positive selector at all passes. Negative-only
 * values (e.g. `-pw:*`) enable nothing and pass.
 */
export function releaseGatePwNamespaceDebugEnabled(
    env: NodeJS.ProcessEnv = process.env
): boolean {
    const debugValue = env.DEBUG;
    if (debugValue === undefined) {
        return false;
    }
    // The debug package treats commas AND whitespace as separators; a
    // leading '-' marks a skip selector, which cannot rescue the run.
    return debugValue
        .trim()
        .replace(/\s+/g, ',')
        .split(',')
        .filter(selector => selector !== '' && !selector.startsWith('-'))
        .some(debugSelectorCanReachPwNamespace);
}

/**
 * Credentialed artifact guard, run by global setup in BOTH credentialed
 * modes before any credential state is written or credential material is
 * read. Three independent leak channels are refused:
 *
 * - tracing: every selected project's RESOLVED `use.trace` must be off.
 *   Playwright merges the top-level `use`, each project's `use` and the
 *   `--trace` CLI override into `project.use.trace` before global setup
 *   runs, so anything other than an unset value (whose built-in default
 *   is 'off') or the exact string 'off' means a CLI/config override could
 *   record the protection cookie into a report artifact.
 * - interactive modes: UI mode and the test server can enable tracing
 *   after global setup returns, so credentialed runs are refused on the
 *   argv shapes they produce;
 * - debug logging: any positive DEBUG selector that could enable a `pw`
 *   namespace is refused — pw channels quote credential-bearing headers,
 *   cookies and storage state into runner/worker logs.
 */
export function assertReleaseGateCredentialArtifactsSafe(
    projects: readonly {
        name: string;
        use: { trace?: unknown };
    }[],
    env: NodeJS.ProcessEnv = process.env,
    argv: readonly string[] = process.argv
): void {
    // UI mode and the test server run global setup inside a long-lived
    // process where tracing can be enabled AFTER setup returns — the
    // resolved-trace check below cannot see that, so credentialed runs
    // are refused outright on the argv shapes those modes produce.
    // Programmatic in-process uses of the same APIs leave no argv trace
    // and cannot be detected here.
    const interactiveArgv =
        argv[2] === 'test-server' ||
        argv.some(arg => arg === '--ui' || arg.startsWith('--ui-'));
    if (interactiveArgv) {
        throw new Error(
            'release-gate-automation: credentialed release-gate run ' +
                'refuses Playwright UI/test-server modes (--ui, ' +
                '--ui-host, --ui-port, test-server): those modes can ' +
                'enable tracing after global setup and record the ' +
                'credential into report artifacts — run `playwright ' +
                'test` against the release-gate config instead'
        );
    }
    for (const project of projects) {
        const trace = project.use.trace;
        if (trace !== undefined && trace !== 'off') {
            const described =
                typeof trace === 'string'
                    ? `"${trace}"`
                    : 'a non-string option';
            throw new Error(
                'release-gate-automation: credentialed release-gate run ' +
                    'requires tracing off on every selected project — ' +
                    `project "${project.name}" resolved trace ` +
                    `${described}; refusing to write credential state ` +
                    'Playwright could record into a report artifact'
            );
        }
    }
    if (releaseGatePwNamespaceDebugEnabled(env)) {
        throw new Error(
            'release-gate-automation: credentialed release-gate run ' +
                'refuses DEBUG selectors that can enable Playwright pw ' +
                'debug logging — pw channels can quote ' +
                'credential-bearing headers, cookies and storage ' +
                'state; unset DEBUG or narrow it before running the gate'
        );
    }
}

/**
 * Platform enforcement for credentialed runs: POSIX owner-only mode bits
 * are what make the operator storage-state file private, and Windows
 * cannot express them — so every credentialed mode is refused there.
 * Public runs stay platform-neutral.
 */
export function assertReleaseGateCredentialPlatformSupported(
    mode: ReleaseGateCredentialMode,
    platform: NodeJS.Platform = process.platform
): void {
    if (mode !== 'public' && platform === 'win32') {
        throw new Error(
            'release-gate-automation: credentialed release-gate runs ' +
                'require POSIX owner-only permission bits, which ' +
                'Windows cannot enforce — run the gate on Linux or ' +
                'macOS, or use public mode'
        );
    }
}

/**
 * Canonicalize a path for containment checks: resolve() it absolute,
 * then realpath the deepest EXISTING ancestor so symlinked prefixes
 * (e.g. /tmp -> /private/tmp, or a symlinked cwd) cannot hide an overlap.
 * Non-existent tails are rejoined lexically.
 */
function canonicalGatePath(path: string): string {
    const absolute = resolve(path);
    let current = absolute;
    const missing: string[] = [];
    for (;;) {
        try {
            const real = realpathSync(current);
            return missing.length === 0
                ? real
                : join(real, ...missing.reverse());
        } catch {
            const parent = dirname(current);
            if (parent === current) {
                return absolute;
            }
            missing.push(basename(current));
            current = parent;
        }
    }
}

/**
 * Directories a Playwright UI/test-server process can SERVE to a browser
 * or DELETE during output cleanup — a credential-bearing operator file
 * must never live under any of them:
 *
 * - the process cwd and the config directory (TestServer's allowed file
 *   roots include both);
 * - the test directory (also an allowed file root);
 * - the default and CLI/env-overridden test output dir (`--output`,
 *   `--output=`) plus a configured `outputDir` — Playwright clears it
 *   before and after runs;
 * - the default and env-overridden HTML report dir
 *   (`PLAYWRIGHT_HTML_OUTPUT_DIR`, `PLAYWRIGHT_HTML_REPORT`) — the report
 *   is uploaded as a CI artifact, so a state file inside it could leak.
 *
 * Overridden paths are resolved against BOTH cwd and the config dir:
 * Playwright's own resolution varies by option, and checking both is the
 * conservative direction. The operator file is expected outside the
 * repository/workspace entirely for the production gate.
 */
export function releaseGateStateFileServedRoots(options: {
    cwd: string;
    configDir: string;
    testDir?: string;
    outputDir?: string;
    argv?: readonly string[];
    env?: NodeJS.ProcessEnv;
}): string[] {
    const cwd = resolve(options.cwd);
    const configDir = resolve(options.configDir);
    const roots = new Set<string>([cwd, configDir]);
    const addPossiblyRelative = (value: string): void => {
        if (value.trim() === '') {
            return;
        }
        if (isAbsolute(value)) {
            roots.add(value);
            return;
        }
        // Relative overrides are resolved against BOTH plausible bases —
        // Playwright's own resolution varies by option, and checking both
        // is the conservative direction.
        roots.add(resolve(cwd, value));
        roots.add(resolve(configDir, value));
    };
    // Default output dir and report dir under both plausible bases.
    for (const base of [cwd, configDir]) {
        roots.add(join(base, 'test-results'));
        roots.add(join(base, 'playwright-report'));
    }
    if (options.testDir !== undefined) {
        roots.add(resolve(configDir, options.testDir));
    }
    if (options.outputDir !== undefined) {
        addPossiblyRelative(options.outputDir);
    }
    const argv = options.argv ?? [];
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--output') {
            const value = argv[i + 1];
            if (value !== undefined) {
                addPossiblyRelative(value);
                i += 1;
            }
        } else if (arg.startsWith('--output=')) {
            addPossiblyRelative(arg.slice('--output='.length));
        }
    }
    const env = options.env ?? process.env;
    for (const key of [
        'PLAYWRIGHT_HTML_OUTPUT_DIR',
        'PLAYWRIGHT_HTML_REPORT',
    ]) {
        const value = env[key];
        if (value !== undefined) {
            addPossiblyRelative(value);
        }
    }
    return [...roots].map(canonicalGatePath);
}

/**
 * File targets Playwright may overwrite with its last-run JSON —
 * `--last-failed-file` / `--last-failed-file=` argv forms and the
 * PLAYWRIGHT_LAST_RUN_OUTPUT_FILE env override, each resolved against
 * BOTH plausible bases (cwd and config dir) since Playwright's own
 * resolution varies by option. These are FILE paths, not directories:
 * callers must compare canonical equality, never containment — sibling
 * filenames in the same directory are unrelated and must not match.
 */
export function releaseGateLastRunOutputPaths(options: {
    cwd: string;
    configDir: string;
    argv?: readonly string[];
    env?: NodeJS.ProcessEnv;
}): string[] {
    const cwd = resolve(options.cwd);
    const configDir = resolve(options.configDir);
    const candidates = new Set<string>();
    const addPossiblyRelative = (value: string): void => {
        if (value.trim() === '') {
            return;
        }
        if (isAbsolute(value)) {
            candidates.add(value);
            return;
        }
        candidates.add(resolve(cwd, value));
        candidates.add(resolve(configDir, value));
    };
    const argv = options.argv ?? [];
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--last-failed-file') {
            const value = argv[i + 1];
            if (value !== undefined) {
                addPossiblyRelative(value);
                i += 1;
            }
        } else if (arg.startsWith('--last-failed-file=')) {
            addPossiblyRelative(arg.slice('--last-failed-file='.length));
        }
    }
    const envValue = (options.env ?? process.env)
        .PLAYWRIGHT_LAST_RUN_OUTPUT_FILE;
    if (envValue !== undefined) {
        addPossiblyRelative(envValue);
    }
    return [...candidates].map(canonicalGatePath);
}

/**
 * True when two paths name the same existing file. Hard links give one
 * file several canonical names that a string comparison cannot equate —
 * device+inode is the only reliable identity.
 */
function pathsIdentifySameFile(a: string, b: string): boolean {
    try {
        const aStat = statSync(a);
        const bStat = statSync(b);
        return aStat.dev === bStat.dev && aStat.ino === bStat.ino;
    } catch {
        return false;
    }
}

/**
 * Refuse a cookie-file operator path that sits inside any served or
 * cleaned root — or that IS the resolved last-run JSON output Playwright
 * overwrites every run — evaluated at config load, BEFORE Playwright's
 * output cleanup or a test-server listener could touch it. Reads no
 * file contents; diagnostics name only local paths, never secrets.
 */
export function assertReleaseGateStateFileOutsideRoots(options: {
    storageStatePath: string;
    cwd?: string;
    configDir?: string;
    testDir?: string;
    outputDir?: string;
    argv?: readonly string[];
    env?: NodeJS.ProcessEnv;
}): void {
    const filePath = canonicalGatePath(options.storageStatePath);
    const cwd = options.cwd ?? process.cwd();
    const configDir = options.configDir ?? cwd;
    const argv = options.argv ?? process.argv;
    const env = options.env ?? process.env;
    for (const root of releaseGateStateFileServedRoots({
        cwd,
        configDir,
        testDir: options.testDir,
        outputDir: options.outputDir,
        argv,
        env,
    })) {
        // path.relative-based containment: a startsWith(root + sep)
        // check silently fails when root is the filesystem root ('/' +
        // sep is '//' and matches nothing), which would let
        // `--output=/` or any other root-/ override serve or clean the
        // operator file. relative() yields '' for equality, a '..'
        // prefixed or absolute result for outsiders — on every platform.
        const rel = relative(root, filePath);
        const inside =
            rel === '' ||
            (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
        if (inside) {
            throw new Error(
                'release-gate-automation: ' +
                    `${RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV} ` +
                    `file ${options.storageStatePath} is inside ` +
                    `${root}, a directory Playwright can serve or ` +
                    'clean — keep the operator state file outside the ' +
                    'repository/workspace (e.g. under /tmp or the ' +
                    "operator's home directory)"
            );
        }
    }
    // Playwright's last-run JSON is a FILE the runner overwrites on
    // every run — an operator path equal to it would be destroyed.
    // Canonical equality plus, for existing files, device+inode identity:
    // hard links give one file two canonical names. A sibling filename in
    // the same directory is unrelated and must not be rejected.
    for (const lastRunPath of releaseGateLastRunOutputPaths({
        cwd,
        configDir,
        argv,
        env,
    })) {
        if (
            filePath === lastRunPath ||
            pathsIdentifySameFile(filePath, lastRunPath)
        ) {
            throw new Error(
                'release-gate-automation: ' +
                    `${RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV} ` +
                    `file ${options.storageStatePath} is the resolved ` +
                    'Playwright last-run output path — the runner ' +
                    'overwrites it every run; point ' +
                    '--last-failed-file / PLAYWRIGHT_LAST_RUN_OUTPUT_FILE ' +
                    'elsewhere or move the operator state file'
            );
        }
    }
}

/**
 * The `use` fragment the release-gate config applies: credentialed runs
 * get the runner-published private state path, public runs get nothing.
 * Extracted so the conditional is unit-testable instead of being buried
 * in config evaluation.
 */
export function releaseGateCredentialStorageState(
    env: NodeJS.ProcessEnv = process.env
): { storageState?: string } {
    return releaseGateRequiresCredentialState(env)
        ? { storageState: RELEASE_GATE_STORAGE_STATE_PATH }
        : {};
}

/**
 * Set only after this process's non-recursive mkdir proves it created
 * RELEASE_GATE_STORAGE_STATE_DIR itself. Cleanup acts solely on this proof:
 * without it the resolved path could name a directory this run never made.
 */
let storageStateDirOwned = false;

/**
 * Set when global teardown has begun. Global setup checks this before the
 * synchronous write+publish stretch: an interrupted run can start teardown
 * while a bypass bootstrap request is still in flight, and state written
 * after teardown's removal would leave the bypass cookie on the runner
 * with nothing left to clean it up.
 */
let storageStateTeardownStarted = false;

export function markReleaseGateTeardownStarted(): void {
    storageStateTeardownStarted = true;
}

export function releaseGateTeardownStarted(): boolean {
    return storageStateTeardownStarted;
}

/**
 * Write the scrubbed storage state into the per-run private directory.
 * `origins` is always written empty: the gate needs only the protection
 * cookie, never persisted localStorage.
 *
 * The mkdir is deliberately NON-recursive: it succeeds only when this
 * process creates the fresh random directory itself and fails EEXIST on any
 * pre-existing path — the atomic ownership proof cleanup relies on. (It
 * also means a worker can never write state into the runner-owned dir: the
 * inherited directory already exists, so the mkdir throws first.)
 */
export function writeReleaseGateStorageState(state: {
    cookies: readonly StorageStateCookie[];
}): void {
    mkdirSync(RELEASE_GATE_STORAGE_STATE_DIR, { mode: 0o700 });
    // The directory is provably ours from this point on, even if a later
    // step fails — cleanup must still be allowed to remove it.
    storageStateDirOwned = true;
    // `mode` is filtered through the process umask; enforce 0700 explicitly
    // so the credential-bearing directory is never group/world-accessible.
    chmodSync(RELEASE_GATE_STORAGE_STATE_DIR, 0o700);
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
 * `RELEASE_GATE_STORAGE_STATE_DIR`/`_PATH` the runner used. Publishing
 * overwrites any pre-seeded value so workers always see the runner's fresh
 * per-run directory, never a foreign one.
 */
export function publishReleaseGateStorageStateDir(): void {
    process.env[RELEASE_GATE_STORAGE_STATE_DIR_ENV] =
        RELEASE_GATE_STORAGE_STATE_DIR;
}

/**
 * Remove the per-run private directory — but only when this process
 * provably created it (see writeReleaseGateStorageState). A process that
 * never wrote state, or whose mkdir found the path already occupied, must
 * not recursively delete a directory it does not own.
 */
export function removeReleaseGateStorageStateDir(): void {
    if (!storageStateDirOwned) {
        return;
    }
    rmSync(RELEASE_GATE_STORAGE_STATE_DIR, {
        recursive: true,
        force: true,
    });
    storageStateDirOwned = false;
}
