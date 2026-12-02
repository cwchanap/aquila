import { randomUUID } from 'node:crypto';
import {
    chmodSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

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
 * Environment variable pointing at an operator-prepared curl
 * `--dump-header` capture holding the scoped `_vercel_jwt` Set-Cookie for
 * the protected deployment. In this mode the release gate never mints or
 * transports the long-lived bypass secret and never invokes the Vercel
 * CLI — it only validates the capture and re-homes the single cookie into
 * its private per-run storage state. The file must be a regular file
 * (never a symlink) accessible only by its owner; see
 * readVercelJwtCookieHeaderFile for the enforced checks.
 */
export const RELEASE_GATE_VERCEL_COOKIE_HEADER_FILE_ENV =
    'RELEASE_GATE_VERCEL_COOKIE_HEADER_FILE';

/**
 * How the release gate authenticates to a protected deployment, in
 * precedence order:
 *
 * 1. `bypass-secret` — `VERCEL_AUTOMATION_BYPASS_SECRET` is set: global
 *    setup bootstraps through Playwright requests carrying the long-lived
 *    secret, exactly as before. This path always wins when both are set.
 * 2. `cookie-file` — `RELEASE_GATE_VERCEL_COOKIE_HEADER_FILE` is set and
 *    no bypass secret is: global setup validates the operator-prepared
 *    header capture and persists the scoped `_vercel_jwt` it contains.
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
    if (env[RELEASE_GATE_VERCEL_COOKIE_HEADER_FILE_ENV]) {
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

type ParsedSetCookie = {
    name: string;
    value: string;
    /** Lowercased attribute name → raw value; valueless flags map to ''. */
    attributes: Map<string, string>;
};

/**
 * Split one Set-Cookie field value into name/value plus attributes. Cookie
 * attributes never legitimately contain ';', and the `_vercel_jwt` value is
 * a bare token, so a plain ';' split is sufficient — anything exotic simply
 * fails validation downstream rather than being misparsed into a credential.
 */
function parseSetCookieField(cookieText: string): ParsedSetCookie | undefined {
    const parts = cookieText.split(';');
    const nameValue = parts[0] ?? '';
    const eq = nameValue.indexOf('=');
    if (eq <= 0) {
        return undefined;
    }
    const name = nameValue.slice(0, eq).trim();
    let value = nameValue.slice(eq + 1).trim();
    if (value.length > 1 && value.startsWith('"') && value.endsWith('"')) {
        value = value.slice(1, -1);
    }
    if (name === '' || value === '') {
        return undefined;
    }
    const attributes = new Map<string, string>();
    for (const part of parts.slice(1)) {
        const trimmed = part.trim();
        if (trimmed === '') {
            continue;
        }
        const attrEq = trimmed.indexOf('=');
        if (attrEq === -1) {
            attributes.set(trimmed.toLowerCase(), '');
        } else {
            attributes.set(
                trimmed.slice(0, attrEq).trim().toLowerCase(),
                trimmed.slice(attrEq + 1).trim()
            );
        }
    }
    return { name, value, attributes };
}

/**
 * Validate one parsed `_vercel_jwt` Set-Cookie against the protected origin
 * and reduce it to a Playwright storage-state cookie, or return undefined
 * when any requirement fails. Required: Secure and HttpOnly (the credential
 * must never reach page scripts or travel plaintext), a host-appropriate
 * Domain (absent → host-only on the exact deployment hostname, matching
 * Vercel's observed behavior), Path=/ so the cookie covers every route the
 * gate exercises, and a bounded lifetime (Max-Age or Expires — a session
 * cookie is not the credential this mode is allowed to persist).
 */
function toVercelJwtStorageCookie(
    parsed: ParsedSetCookie,
    protectedUrl: URL,
    nowMs: number
): StorageStateCookie | undefined {
    const { attributes } = parsed;
    if (!attributes.has('secure') || !attributes.has('httponly')) {
        return undefined;
    }

    const domainAttr = attributes.get('domain');
    // Vercel normally omits Domain, making the cookie host-only. Accept an
    // explicit exact-host Domain too, but never persist a parent/dot domain:
    // that would widen the credential beyond the immutable deployment host.
    const normalizedDomain = domainAttr?.toLowerCase();
    if (
        normalizedDomain !== undefined &&
        normalizedDomain !== '' &&
        normalizedDomain !== protectedUrl.hostname.toLowerCase() &&
        normalizedDomain !== `.${protectedUrl.hostname.toLowerCase()}`
    ) {
        return undefined;
    }
    const domain = protectedUrl.hostname;

    const pathAttr = attributes.get('path');
    const cookiePath =
        pathAttr === undefined || pathAttr === '' ? '/' : pathAttr;
    if (cookiePath !== '/') {
        return undefined;
    }

    const nowSec = Math.floor(nowMs / 1000);
    const maxAgeAttr = attributes.get('max-age');
    const expiresAttr = attributes.get('expires');
    let expires: number;
    if (maxAgeAttr !== undefined) {
        // RFC 6265: Max-Age wins over Expires when both are present.
        if (!/^-?\d+$/.test(maxAgeAttr)) {
            return undefined;
        }
        const maxAge = Number(maxAgeAttr);
        const expiresCandidate = nowSec + maxAge;
        // A digit string can parse to Infinity or an unsafe integer, and
        // the nowSec + maxAge sum can itself leave the safe range — an
        // unusable `expires` would silently poison isLiveCookie's math.
        // Reject non-finite, non-safe-integer, non-positive and
        // overflowing lifetimes alike.
        if (
            !Number.isSafeInteger(maxAge) ||
            maxAge <= 0 ||
            !Number.isSafeInteger(expiresCandidate)
        ) {
            return undefined;
        }
        expires = expiresCandidate;
    } else if (expiresAttr !== undefined) {
        const expiresMs = Date.parse(expiresAttr);
        if (Number.isNaN(expiresMs)) {
            return undefined;
        }
        expires = Math.floor(expiresMs / 1000);
        if (expires <= nowSec) {
            return undefined;
        }
    } else {
        return undefined;
    }

    const sameSiteAttr = attributes.get('samesite')?.toLowerCase();
    const sameSite =
        sameSiteAttr === 'strict'
            ? 'Strict'
            : sameSiteAttr === 'lax'
              ? 'Lax'
              : sameSiteAttr === 'none'
                ? 'None'
                : undefined;

    return {
        name: parsed.name,
        value: parsed.value,
        domain,
        path: cookiePath,
        expires,
        httpOnly: true,
        secure: true,
        ...(sameSite === undefined ? {} : { sameSite }),
    };
}

/**
 * Extract every valid `_vercel_jwt` cookie from a curl `--dump-header`
 * capture. Only header blocks' `Set-Cookie` fields are inspected; response
 * bodies, status lines and unrelated cookies are ignored. Returns an empty
 * list when the response minted no usable protection cookie.
 */
export function parseVercelJwtSetCookies(
    headersText: string,
    protectedUrl: URL,
    nowMs: number = Date.now()
): StorageStateCookie[] {
    const cookies: StorageStateCookie[] = [];
    for (const rawLine of headersText.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line.toLowerCase().startsWith('set-cookie:')) {
            continue;
        }
        const parsed = parseSetCookieField(line.slice('set-cookie:'.length));
        if (
            parsed === undefined ||
            parsed.name !== VERCEL_PROTECTION_COOKIE_NAME
        ) {
            continue;
        }
        const cookie = toVercelJwtStorageCookie(parsed, protectedUrl, nowMs);
        if (cookie !== undefined) {
            cookies.push(cookie);
        }
    }
    return cookies;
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

/**
 * Read and validate the operator-prepared curl `--dump-header` capture
 * named by RELEASE_GATE_VERCEL_COOKIE_HEADER_FILE, returning the single
 * usable `_vercel_jwt` cookie for `protectedUrl`.
 *
 * The capture holds credential material adjacent to the bypass secret, so
 * it is accepted only in the most conservative shape:
 *
 * - a non-empty path naming a REGULAR file — lstat (never stat) means a
 *   symlink is rejected outright rather than silently followed to a
 *   different file, and directories or special files fail the same way;
 * - owner-only permissions on POSIX — any group/other read, write or
 *   execute bit fails the check (operators should create it under
 *   `umask 077`); Windows exposes no meaningful mode bits, so the check
 *   applies only where it can be enforced;
 * - exactly ONE live, exact-host `_vercel_jwt` cookie after the same
 *   Set-Cookie parsing and origin scoping the bypass-secret bootstrap
 *   applies — zero means the capture is unusable, more than one is
 *   ambiguous about which credential the run should carry.
 *
 * Diagnostics are fixed strings plus the operator-supplied path: file
 * contents and cookie values never appear in errors, and the source file
 * is only ever read — never deleted, truncated or overwritten.
 */
export function readVercelJwtCookieHeaderFile(options: {
    headerFilePath: string;
    protectedUrl: URL;
    nowMs?: number;
}): StorageStateCookie {
    const headerFilePath = options.headerFilePath;
    if (headerFilePath.trim() === '') {
        throw new Error(
            'release-gate-automation: ' +
                `${RELEASE_GATE_VERCEL_COOKIE_HEADER_FILE_ENV} is empty — ` +
                'point it at a private curl --dump-header capture'
        );
    }

    let stats: ReturnType<typeof lstatSync>;
    try {
        stats = lstatSync(headerFilePath);
    } catch (error) {
        throw new Error(
            'release-gate-automation: ' +
                `${RELEASE_GATE_VERCEL_COOKIE_HEADER_FILE_ENV} file ` +
                `${headerFilePath} could not be inspected` +
                fsErrorCodeSuffix(error)
        );
    }
    if (stats.isSymbolicLink()) {
        throw new Error(
            'release-gate-automation: ' +
                `${RELEASE_GATE_VERCEL_COOKIE_HEADER_FILE_ENV} file ` +
                `${headerFilePath} must not be a symbolic link`
        );
    }
    if (!stats.isFile()) {
        throw new Error(
            'release-gate-automation: ' +
                `${RELEASE_GATE_VERCEL_COOKIE_HEADER_FILE_ENV} path ` +
                `${headerFilePath} is not a regular file`
        );
    }
    if (process.platform !== 'win32' && (stats.mode & 0o077) !== 0) {
        throw new Error(
            'release-gate-automation: ' +
                `${RELEASE_GATE_VERCEL_COOKIE_HEADER_FILE_ENV} file ` +
                `${headerFilePath} must be accessible only by its owner ` +
                '(no group/other permission bits — create it under ' +
                'umask 077)'
        );
    }

    let headersText: string;
    try {
        headersText = readFileSync(headerFilePath, 'utf8');
    } catch (error) {
        throw new Error(
            'release-gate-automation: ' +
                `${RELEASE_GATE_VERCEL_COOKIE_HEADER_FILE_ENV} file ` +
                `${headerFilePath} could not be read` +
                fsErrorCodeSuffix(error)
        );
    }

    const nowMs = options.nowMs ?? Date.now();
    const usable = bypassStorageStateCookies(
        parseVercelJwtSetCookies(headersText, options.protectedUrl, nowMs),
        options.protectedUrl,
        nowMs
    );
    if (usable.length !== 1) {
        throw new Error(
            'release-gate-automation: ' +
                `${RELEASE_GATE_VERCEL_COOKIE_HEADER_FILE_ENV} file ` +
                `${headerFilePath} must contain exactly one usable ` +
                `${VERCEL_PROTECTION_COOKIE_NAME} cookie for the ` +
                `protected origin — found ${usable.length}`
        );
    }
    return usable[0];
}

/**
 * Playwright's debug logging follows the `debug` package semantics its
 * runner and workers share: DEBUG is split on commas and whitespace, a
 * leading '-' marks a skip selector, and '*' is the only wildcard. Any
 * matching skip disables a namespace regardless of selector order; then
 * any matching positive selector enables it. The browser-level protocol
 * channel (`pw:protocol`) logs raw CDP traffic — request headers carrying
 * the protection cookie included — so a credentialed run must never let
 * it switch on.
 */
const PLAYWRIGHT_PROTOCOL_DEBUG_NAMESPACE = 'pw:protocol';

/** Port of the `debug` package's glob match: `*` is the only wildcard. */
function debugSelectorMatches(search: string, template: string): boolean {
    let searchIndex = 0;
    let templateIndex = 0;
    let starIndex = -1;
    let matchIndex = 0;
    while (searchIndex < search.length) {
        if (
            templateIndex < template.length &&
            (template[templateIndex] === search[searchIndex] ||
                template[templateIndex] === '*')
        ) {
            if (template[templateIndex] === '*') {
                starIndex = templateIndex;
                matchIndex = searchIndex;
                templateIndex += 1;
            } else {
                searchIndex += 1;
                templateIndex += 1;
            }
        } else if (starIndex !== -1) {
            templateIndex = starIndex + 1;
            matchIndex += 1;
            searchIndex = matchIndex;
        } else {
            return false;
        }
    }
    while (templateIndex < template.length && template[templateIndex] === '*') {
        templateIndex += 1;
    }
    return templateIndex === template.length;
}

/**
 * True when the DEBUG selectors in `env` would enable Playwright's
 * `pw:protocol` logging — the same evaluation the `debug` package performs
 * at log time, so skips like `-pw:protocol` are honored exactly.
 */
export function releaseGateProtocolDebugEnabled(
    env: NodeJS.ProcessEnv = process.env
): boolean {
    const names: string[] = [];
    const skips: string[] = [];
    const debugValue = env.DEBUG;
    if (debugValue !== undefined) {
        // The debug package treats commas AND whitespace as separators.
        const split = debugValue
            .trim()
            .replace(/\s+/g, ',')
            .split(',')
            .filter(Boolean);
        for (const selector of split) {
            if (selector.startsWith('-')) {
                skips.push(selector.slice(1));
            } else {
                names.push(selector);
            }
        }
    }
    for (const skip of skips) {
        if (debugSelectorMatches(PLAYWRIGHT_PROTOCOL_DEBUG_NAMESPACE, skip)) {
            return false;
        }
    }
    for (const name of names) {
        if (debugSelectorMatches(PLAYWRIGHT_PROTOCOL_DEBUG_NAMESPACE, name)) {
            return true;
        }
    }
    return false;
}

/**
 * Credentialed artifact guard, run by global setup in BOTH credentialed
 * modes before any credential state is written or credential material is
 * read. Two independent leak channels are refused:
 *
 * - tracing: every selected project's RESOLVED `use.trace` must be off.
 *   Playwright merges the top-level `use`, each project's `use` and the
 *   `--trace` CLI override into `project.use.trace` before global setup
 *   runs, so anything other than an unset value (whose built-in default
 *   is 'off') or the exact string 'off' means a CLI/config override could
 *   record the protection cookie into a report artifact.
 * - protocol logging: a DEBUG selector enabling `pw:protocol` would quote
 *   credential-bearing headers into runner/worker logs.
 */
export function assertReleaseGateCredentialArtifactsSafe(
    projects: readonly {
        name: string;
        use: { trace?: unknown };
    }[],
    env: NodeJS.ProcessEnv = process.env
): void {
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
    if (releaseGateProtocolDebugEnabled(env)) {
        throw new Error(
            'release-gate-automation: credentialed release-gate run ' +
                'refuses DEBUG selectors that enable Playwright protocol ' +
                'logging (pw:protocol) — protocol logs can quote ' +
                'credential-bearing headers; unset DEBUG or narrow it ' +
                'before running the gate'
        );
    }
}

/**
 * Set only after this process's non-recursive mkdir proves it created
 * RELEASE_GATE_STORAGE_STATE_DIR itself. Cleanup acts solely on this proof:
 * without it the resolved path could name a directory this run never made.
 */
let storageStateDirOwned = false;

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
