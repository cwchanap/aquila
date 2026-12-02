import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import {
    chmodSync,
    mkdirSync,
    mkdtempSync,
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
 * Opt-in env flag selecting the Vercel-CLI credential path. Only the exact
 * value `1` enables it — `0`, `true`, or any other value keeps the public
 * (or bypass-secret) behavior so a stray non-empty value cannot silently
 * switch credential handling.
 */
export const RELEASE_GATE_USE_VERCEL_CLI_ENV = 'RELEASE_GATE_USE_VERCEL_CLI';

/**
 * How the release gate authenticates to a protected deployment, in
 * precedence order:
 *
 * 1. `bypass-secret` — `VERCEL_AUTOMATION_BYPASS_SECRET` is set: global
 *    setup bootstraps through Playwright requests carrying the long-lived
 *    secret, exactly as before. This path always wins when both are set.
 * 2. `vercel-cli` — the flag above is `1` and no bypass secret is set:
 *    global setup asks the locally authenticated Vercel CLI to mint a
 *    scoped `_vercel_jwt` cookie instead of handling the secret.
 * 3. `public` — neither is set: the run stays unauthenticated.
 */
export type ReleaseGateCredentialMode =
    'bypass-secret' | 'vercel-cli' | 'public';

export function releaseGateCredentialMode(
    env: NodeJS.ProcessEnv = process.env
): ReleaseGateCredentialMode {
    if (env.VERCEL_AUTOMATION_BYPASS_SECRET) {
        return 'bypass-secret';
    }
    if (env[RELEASE_GATE_USE_VERCEL_CLI_ENV] === '1') {
        return 'vercel-cli';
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
        if (maxAge <= 0) {
            return undefined;
        }
        expires = nowSec + maxAge;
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

/** Pinned Vercel CLI release — exact version, no range, so the gate never
 *  picks up an unreviewed CLI. 65.16.0 refuses redirect-following while a
 *  bypass token is attached (>= 65.12.0 behavior). */
const VERCEL_CLI_PACKAGE_SPEC = 'vercel@65.16.0';
/** curl's own bound on the request; the outer spawn timeout covers bunx's
 *  first-run package fetch on top of it. */
const VERCEL_CLI_CURL_MAX_TIME_SECONDS = 60;
const VERCEL_CLI_SPAWN_TIMEOUT_MS = 180_000;

/**
 * Mint a scoped `_vercel_jwt` cookie for the protected deployment through
 * the locally authenticated Vercel CLI, for hosts where the long-lived
 * `VERCEL_AUTOMATION_BYPASS_SECRET` is unavailable.
 *
 * Runs `bunx --bun vercel@65.16.0 curl <origin>/` (Bun is already the
 * project runtime; the native CLI fails on linux/arm64) with NO shell —
 * every argument is a discrete array element, so nothing is interpolated.
 * `vercel curl` resolves the deployment's owning project from the URL,
 * sources a protection-bypass token from the caller's CLI auth, and spawns
 * the system curl with it. Our curl args dump the response headers and
 * body to private temp files, send `x-vercel-set-bypass-cookie: true` so
 * Vercel returns the scoped cookie, stay non-following (the CLI enforces
 * this for bypass-token requests in >= 65.12.0 and we never pass -L), and
 * bound the request with --max-time.
 *
 * Only the parsed `_vercel_jwt` cookie leaves this function — CLI
 * stdout/stderr, the header dump and the body are never echoed into
 * errors, because they can quote credential material. Every failure is a
 * fixed diagnostic. The header/body temp files live in a private
 * runner-temp dir removed in `finally`.
 */
export async function mintVercelCliBypassCookies(options: {
    protectedUrl: URL;
    /** Child environment; defaults to this process's env minus the bypass
     *  secret (which `vercel curl` would otherwise forward as its token). */
    env?: NodeJS.ProcessEnv;
}): Promise<StorageStateCookie[]> {
    const protectedUrl = options.protectedUrl;
    const targetUrl = new URL('/', protectedUrl).toString();

    const workDir = mkdtempSync(
        join(runnerTempRoot(), 'aquila-release-gate-cli-')
    );
    // mkdtemp's mode is umask-filtered; the header dump holds the minted
    // credential, so enforce 0700 explicitly like the storage-state dir.
    chmodSync(workDir, 0o700);
    const headersPath = join(workDir, 'headers.txt');
    const bodyPath = join(workDir, 'body.txt');

    try {
        const childEnv: NodeJS.ProcessEnv = {
            ...(options.env ?? process.env),
        };
        delete childEnv.VERCEL_AUTOMATION_BYPASS_SECRET;

        const child = spawn(
            'bunx',
            [
                '--bun',
                VERCEL_CLI_PACKAGE_SPEC,
                'curl',
                targetUrl,
                // Everything after `--` is passed to curl verbatim.
                '--',
                '--dump-header',
                headersPath,
                '--output',
                bodyPath,
                '--header',
                'x-vercel-set-bypass-cookie: true',
                '--max-time',
                String(VERCEL_CLI_CURL_MAX_TIME_SECONDS),
            ],
            { env: childEnv, stdio: 'ignore' }
        );

        let timedOut = false;
        const timer = setTimeout(() => {
            timedOut = true;
            // SIGKILL only reaches bunx; an orphaned curl still exits on
            // its own --max-time bound.
            child.kill('SIGKILL');
        }, VERCEL_CLI_SPAWN_TIMEOUT_MS);

        let code: number | null;
        let signal: NodeJS.Signals | null;
        try {
            ({ code, signal } = await new Promise<{
                code: number | null;
                signal: NodeJS.Signals | null;
            }>((resolve, reject) => {
                child.once('error', () => {
                    reject(
                        new Error(
                            'release-gate-automation: Vercel CLI bootstrap ' +
                                'could not start — is `bunx` on PATH and ' +
                                `able to run ${VERCEL_CLI_PACKAGE_SPEC}?`
                        )
                    );
                });
                child.once('close', (closeCode, closeSignal) => {
                    resolve({ code: closeCode, signal: closeSignal });
                });
            }));
        } finally {
            clearTimeout(timer);
        }

        if (timedOut) {
            throw new Error(
                'release-gate-automation: Vercel CLI bootstrap timed out ' +
                    `after ${VERCEL_CLI_SPAWN_TIMEOUT_MS}ms`
            );
        }
        if (code !== 0) {
            // Exit code/signal are safe tokens; stdout/stderr/header/body
            // contents are not — they can quote credential material.
            throw new Error(
                'release-gate-automation: Vercel CLI bootstrap failed ' +
                    `(code=${code ?? 'null'}, signal=${signal ?? 'none'}) — ` +
                    'output withheld because it can quote credential ' +
                    'material; run `bunx --bun ' +
                    VERCEL_CLI_PACKAGE_SPEC +
                    ' curl` manually to debug'
            );
        }

        let headersText: string;
        try {
            headersText = readFileSync(headersPath, 'utf8');
        } catch {
            throw new Error(
                'release-gate-automation: Vercel CLI bootstrap produced ' +
                    'no header dump'
            );
        }
        const cookies = bypassStorageStateCookies(
            parseVercelJwtSetCookies(headersText, protectedUrl),
            protectedUrl
        );
        if (cookies.length === 0) {
            throw new Error(
                'release-gate-automation: Vercel CLI bootstrap did not ' +
                    `return a usable ${VERCEL_PROTECTION_COOKIE_NAME} ` +
                    'cookie for the protected origin — check that the ' +
                    'Vercel CLI is authenticated and the deployment is ' +
                    'reachable'
            );
        }
        return cookies;
    } finally {
        rmSync(workDir, { recursive: true, force: true });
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
