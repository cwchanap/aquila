import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const RELEASE_GATE_STORAGE_STATE_PATH = join(
    process.env.RUNNER_TEMP ?? tmpdir(),
    'aquila-release-gate-storage-state.json'
);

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

type StorageStateCookie = {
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
 * inline state object). The deployed auth probe cannot use `page.request`:
 * Playwright records every APIRequestContext call as a report step, and a
 * thrown request error carries its full call log — every request header,
 * bypass cookie included — into the serialized HTML report the release
 * workflow uploads. A plain `fetch` never enters that instrumentation, so
 * the probe sends the same scoped cookie explicitly instead.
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
    const cookies = (state.cookies ?? []).filter(cookie =>
        cookieMatchesUrl(cookie, url)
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
