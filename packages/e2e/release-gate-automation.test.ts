import { describe, expect, test } from 'bun:test';
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    RELEASE_GATE_STORAGE_STATE_DIR,
    RELEASE_GATE_STORAGE_STATE_DIR_ENV,
    RELEASE_GATE_STORAGE_STATE_PATH,
    RELEASE_GATE_USE_VERCEL_CLI_ENV,
    bypassStorageStateCookies,
    cookieHeaderForUrl,
    getWithProtectedRedirects,
    mintVercelCliBypassCookies,
    parseVercelJwtSetCookies,
    probeErrorCode,
    publishReleaseGateStorageStateDir,
    readProbeJsonBody,
    releaseGateCredentialMode,
    releaseGateRequiresCredentialState,
    removeReleaseGateStorageStateDir,
    resolveAutomationBypassHeaders,
    writeReleaseGateStorageState,
    type BootstrapHopGet,
    type StorageStateCookie,
} from './release-gate-automation';

describe('resolveAutomationBypassHeaders', () => {
    test('sends the Vercel automation bypass and persists it for page resources', () => {
        expect(
            resolveAutomationBypassHeaders(
                'gate-secret',
                'https://preview.example.com/en/reader',
                'https://preview.example.com'
            )
        ).toEqual({
            'x-vercel-protection-bypass': 'gate-secret',
            'x-vercel-set-bypass-cookie': 'true',
        });
    });

    test('does not leak the bypass secret to cross-origin asset requests', () => {
        expect(
            resolveAutomationBypassHeaders(
                'gate-secret',
                'https://assets.example.com/runtime-manifest.json',
                'https://preview.example.com'
            )
        ).toBeUndefined();
    });

    test('leaves public deployments unauthenticated when no secret is configured', () => {
        expect(
            resolveAutomationBypassHeaders(
                undefined,
                'https://preview.example.com/en/reader',
                'https://preview.example.com'
            )
        ).toBeUndefined();
        expect(
            resolveAutomationBypassHeaders(
                '',
                'https://preview.example.com/en/reader',
                'https://preview.example.com'
            )
        ).toBeUndefined();
    });
});

describe('cookieHeaderForUrl', () => {
    const bypassCookie = {
        name: '_vercel_jwt',
        value: 'dummy-bypass-secret',
        domain: 'preview.example.com',
        path: '/',
        expires: -1,
        httpOnly: true,
        secure: true,
        sameSite: 'None',
    };
    const target = new URL('https://preview.example.com/api/auth/get-session');

    test('returns undefined when no storage state is configured', () => {
        expect(cookieHeaderForUrl(undefined, target)).toBeUndefined();
    });

    test('returns the scoped bypass cookie for the deployment origin', () => {
        expect(
            cookieHeaderForUrl({ cookies: [bypassCookie], origins: [] }, target)
        ).toBe('_vercel_jwt=dummy-bypass-secret');
    });

    test('excludes cookies for other domains', () => {
        expect(
            cookieHeaderForUrl(
                {
                    cookies: [{ ...bypassCookie, domain: 'other.example.com' }],
                },
                target
            )
        ).toBeUndefined();
    });

    test('does not match a host that only shares a domain suffix', () => {
        expect(
            cookieHeaderForUrl(
                { cookies: [{ ...bypassCookie, domain: '.example.com' }] },
                new URL('https://notexample.com/api/auth/get-session')
            )
        ).toBeUndefined();
    });

    test('matches dot-domain cookies on subdomains', () => {
        expect(
            cookieHeaderForUrl(
                { cookies: [{ ...bypassCookie, domain: '.example.com' }] },
                new URL('https://app.example.com/x')
            )
        ).toBe('_vercel_jwt=dummy-bypass-secret');
    });

    test('applies cookie path prefix matching', () => {
        const state = { cookies: [{ ...bypassCookie, path: '/api' }] };
        expect(
            cookieHeaderForUrl(
                state,
                new URL('https://preview.example.com/api/x')
            )
        ).toBe('_vercel_jwt=dummy-bypass-secret');
        expect(
            cookieHeaderForUrl(
                state,
                new URL('https://preview.example.com/apix')
            )
        ).toBeUndefined();
    });

    test('excludes Secure cookies over http', () => {
        expect(
            cookieHeaderForUrl(
                { cookies: [bypassCookie] },
                new URL('http://preview.example.com/api/auth/get-session')
            )
        ).toBeUndefined();
    });

    test('reads the cookie from a storage-state file path', () => {
        const dir = mkdtempSync(join(tmpdir(), 'gate-state-'));
        try {
            const file = join(dir, 'state.json');
            writeFileSync(
                file,
                JSON.stringify({ cookies: [bypassCookie], origins: [] })
            );
            expect(cookieHeaderForUrl(file, target)).toBe(
                '_vercel_jwt=dummy-bypass-secret'
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('fails clearly when the storage-state file is missing', () => {
        expect(() =>
            cookieHeaderForUrl('/nonexistent/gate-state.json', target)
        ).toThrow(/storage state not readable/);
    });

    test('excludes an expired protection cookie', () => {
        expect(
            cookieHeaderForUrl(
                {
                    cookies: [
                        {
                            ...bypassCookie,
                            expires: Math.floor(Date.now() / 1000) - 60,
                        },
                    ],
                },
                target
            )
        ).toBeUndefined();
    });

    test('keeps a not-yet-expired protection cookie', () => {
        expect(
            cookieHeaderForUrl(
                {
                    cookies: [
                        {
                            ...bypassCookie,
                            expires: Math.floor(Date.now() / 1000) + 3600,
                        },
                    ],
                },
                target
            )
        ).toBe('_vercel_jwt=dummy-bypass-secret');
    });

    test('forwards only protection cookies, never session or nonce cookies', () => {
        const sessionCookie: StorageStateCookie = {
            ...bypassCookie,
            name: 'better-auth.session_token',
            value: 'dummy-session',
        };
        expect(
            cookieHeaderForUrl({ cookies: [sessionCookie] }, target)
        ).toBeUndefined();
        expect(
            cookieHeaderForUrl(
                { cookies: [bypassCookie, sessionCookie] },
                target
            )
        ).toBe('_vercel_jwt=dummy-bypass-secret');
    });
});

describe('probeErrorCode', () => {
    test('extracts an errno-style code from the cause chain', () => {
        const cause = Object.assign(new Error('getaddrinfo ENOTFOUND x'), {
            code: 'ENOTFOUND',
        });
        const error = Object.assign(new TypeError('fetch failed'), { cause });
        expect(probeErrorCode(error)).toBe('ENOTFOUND');
    });

    test('returns TIMEOUT for a TimeoutError DOMException', () => {
        expect(
            probeErrorCode(new DOMException('timed out', 'TimeoutError'))
        ).toBe('TIMEOUT');
    });

    test('never returns message or header-quoting text', () => {
        const error = new TypeError(
            'Headers.append: "_vercel_jwt=DUMMY-BYPASS-SECRET" is an invalid header value.'
        );
        expect(probeErrorCode(error)).toBeUndefined();
    });

    test('rejects codes outside the errno allowlist shape', () => {
        const error = Object.assign(new Error('x'), {
            code: 'has spaces and = signs',
        });
        expect(probeErrorCode(error)).toBeUndefined();
    });

    test('handles non-error throws', () => {
        expect(probeErrorCode('string throw')).toBeUndefined();
        expect(probeErrorCode(undefined)).toBeUndefined();
    });
});

describe('getWithProtectedRedirects', () => {
    const ORIGIN = 'https://preview.example.com';
    const HEADERS = {
        'x-vercel-protection-bypass': 'DUMMY-BYPASS-SECRET',
        'x-vercel-set-bypass-cookie': 'true',
    };
    const START_URL = `${ORIGIN}/`;

    type Hop = { status: number; headers?: Record<string, string> } | Error;

    function fakeGet(steps: Hop[]) {
        const calls: { url: string; headers: Record<string, string> }[] = [];
        const get: BootstrapHopGet = async (url, headers) => {
            calls.push({ url, headers });
            const step = steps[calls.length - 1];
            if (step === undefined) {
                throw new Error(`unexpected hop ${url}`);
            }
            if (step instanceof Error) {
                throw step;
            }
            return { status: step.status, headers: step.headers ?? {} };
        };
        return { calls, get };
    }

    function run(
        get: BootstrapHopGet,
        overrides: { maxRedirects?: number } = {}
    ) {
        return getWithProtectedRedirects({
            startUrl: START_URL,
            protectedOrigin: ORIGIN,
            headers: HEADERS,
            get,
            ...overrides,
        });
    }

    test('returns the final non-redirect response on the protected origin', async () => {
        const { calls, get } = fakeGet([{ status: 200 }]);
        const result = await run(get);
        expect(result.status).toBe(200);
        expect(result.url).toBe(START_URL);
        expect(calls).toEqual([{ url: START_URL, headers: HEADERS }]);
    });

    test('follows a same-origin redirect, sending the bypass headers to each hop', async () => {
        const { calls, get } = fakeGet([
            { status: 302, headers: { location: '/login?next=/' } },
            { status: 200 },
        ]);
        const result = await run(get);
        expect(result.status).toBe(200);
        expect(result.url).toBe(`${ORIGIN}/login?next=/`);
        expect(calls.map(call => call.url)).toEqual([
            START_URL,
            `${ORIGIN}/login?next=/`,
        ]);
        // The secret-bearing headers go to every validated same-origin hop.
        expect(calls[1]?.headers).toEqual(HEADERS);
    });

    test('refuses a cross-origin redirect without sending the secret to it', async () => {
        const { calls, get } = fakeGet([
            {
                status: 302,
                headers: { location: 'https://evil.example.com/x' },
            },
        ]);
        await expect(run(get)).rejects.toThrow(/left the protected origin/);
        // Only the first (protected) hop was ever requested.
        expect(calls).toHaveLength(1);
        expect(calls[0]?.url).toBe(START_URL);
    });

    test('refuses a protocol-relative cross-origin redirect', async () => {
        const { calls, get } = fakeGet([
            { status: 301, headers: { location: '//evil.example.com/' } },
        ]);
        await expect(run(get)).rejects.toThrow(/left the protected origin/);
        expect(calls).toHaveLength(1);
    });

    test('refuses a same-origin redirect carrying userinfo', async () => {
        const { get } = fakeGet([
            {
                status: 302,
                headers: {
                    location: 'https://user:pass@preview.example.com/',
                },
            },
        ]);
        await expect(run(get)).rejects.toThrow(/left the protected origin/);
    });

    test('rejects a redirect response without a Location header', async () => {
        const { get } = fakeGet([{ status: 302, headers: {} }]);
        await expect(run(get)).rejects.toThrow(/no Location header/);
    });

    test('caps the number of followed redirects', async () => {
        const { calls, get } = fakeGet([
            { status: 302, headers: { location: '/a' } },
            { status: 302, headers: { location: '/b' } },
            { status: 302, headers: { location: '/c' } },
        ]);
        await expect(run(get, { maxRedirects: 2 })).rejects.toThrow(
            /exceeded 2 same-origin redirects/
        );
        expect(calls).toHaveLength(3);
    });

    test('replaces transport errors with a sanitized diagnostic', async () => {
        const { get } = fakeGet([
            new Error(
                'request failed: header "x-vercel-protection-bypass: ' +
                    'DUMMY-BYPASS-SECRET" is invalid'
            ),
        ]);
        const failure = await run(get).then(
            () => {
                throw new Error('expected rejection');
            },
            (error: unknown) => error
        );
        expect(failure).toBeInstanceOf(Error);
        const message = (failure as Error).message;
        expect(message).toContain('transport error');
        expect(message).not.toContain('DUMMY-BYPASS-SECRET');
        expect(message).not.toContain('x-vercel-protection-bypass');
    });

    test('rejects a start URL outside the protected origin', async () => {
        const { calls, get } = fakeGet([{ status: 200 }]);
        await expect(
            getWithProtectedRedirects({
                startUrl: 'https://other.example.com/',
                protectedOrigin: ORIGIN,
                headers: HEADERS,
                get,
            })
        ).rejects.toThrow(/not on the protected origin/);
        expect(calls).toHaveLength(0);
    });
});

describe('bypassStorageStateCookies', () => {
    const protectedUrl = new URL('https://preview.example.com/');
    const jwt: StorageStateCookie = {
        name: '_vercel_jwt',
        value: 'dummy-jwt',
        domain: 'preview.example.com',
        path: '/',
        expires: -1,
        httpOnly: true,
        secure: true,
        sameSite: 'None',
    };
    const nowMs = Date.now();

    test('keeps only live _vercel_jwt cookies scoped to the protected origin', () => {
        const sessionCookie: StorageStateCookie = {
            ...jwt,
            name: 'app.session',
            value: 'dummy-session',
        };
        const foreignJwt: StorageStateCookie = {
            ...jwt,
            domain: 'other.example.com',
        };
        const kept = bypassStorageStateCookies(
            [jwt, sessionCookie, foreignJwt],
            protectedUrl,
            nowMs
        );
        expect(kept).toEqual([jwt]);
    });

    test('drops expired protection cookies but keeps session and future ones', () => {
        const expired: StorageStateCookie = {
            ...jwt,
            expires: Math.floor(nowMs / 1000) - 10,
        };
        const future: StorageStateCookie = {
            ...jwt,
            value: 'dummy-jwt-2',
            expires: Math.floor(nowMs / 1000) + 3600,
        };
        expect(
            bypassStorageStateCookies([expired], protectedUrl, nowMs)
        ).toEqual([]);
        expect(
            bypassStorageStateCookies([jwt, future], protectedUrl, nowMs)
        ).toEqual([jwt, future]);
    });

    test('returns an empty list when the bootstrap captured no protection cookie', () => {
        expect(bypassStorageStateCookies(undefined, protectedUrl)).toEqual([]);
        expect(bypassStorageStateCookies([], protectedUrl)).toEqual([]);
    });
});

describe('readProbeJsonBody', () => {
    test('returns the parsed JSON value untouched', async () => {
        await expect(
            readProbeJsonBody(new Response('null', { status: 200 }))
        ).resolves.toBeNull();
        await expect(
            readProbeJsonBody(new Response('{"user":"dummy"}', { status: 200 }))
        ).resolves.toEqual({ user: 'dummy' });
    });

    test('replaces a body-quoting parse error with a fixed diagnostic', async () => {
        const response = new Response(
            '{"email":"person@example.com","token":"DUMMY-SESSION"',
            { status: 200, headers: { 'content-type': 'application/json' } }
        );
        const failure = await readProbeJsonBody(response).then(
            () => {
                throw new Error('expected rejection');
            },
            (error: unknown) => error
        );
        expect(failure).toBeInstanceOf(Error);
        const message = (failure as Error).message;
        expect(message).toContain('not valid JSON');
        expect(message).not.toContain('person@example.com');
        expect(message).not.toContain('DUMMY-SESSION');
        expect(message).not.toContain('email');
        // The replacement error must not chain the original SyntaxError via
        // `cause` — that error's message quotes the body text, so attaching
        // it would re-leak exactly what the fixed diagnostic hides.
        expect(failure).not.toHaveProperty('cause');
    });
});

describe('release-gate storage state file', () => {
    test('removal never deletes a directory this process did not create', () => {
        // A foreign directory occupying the resolved path — e.g. left by a
        // crashed run or planted through a pre-seeded environment before the
        // worker gate — must survive removeReleaseGateStorageStateDir when
        // writeReleaseGateStorageState never proved ownership via its
        // non-recursive mkdir.
        //
        // The non-recursive mkdir below is the SAME ownership proof the
        // module uses: it throws EEXIST when the path is already occupied
        // (e.g. a live gate directory), so this test can never plant inside
        // — or later recursively delete — a directory it did not create.
        // Once it succeeds the dir is provably ours and empty, which is what
        // makes the recursive cleanup in finally safe.
        mkdirSync(RELEASE_GATE_STORAGE_STATE_DIR);
        try {
            writeFileSync(
                join(RELEASE_GATE_STORAGE_STATE_DIR, 'sentinel.txt'),
                'foreign'
            );
            removeReleaseGateStorageStateDir();
            expect(
                existsSync(join(RELEASE_GATE_STORAGE_STATE_DIR, 'sentinel.txt'))
            ).toBe(true);
        } finally {
            rmSync(RELEASE_GATE_STORAGE_STATE_DIR, {
                recursive: true,
                force: true,
            });
        }
    });

    test('writes the scrubbed state with private permissions and removes it', () => {
        try {
            writeReleaseGateStorageState({
                cookies: [
                    {
                        name: '_vercel_jwt',
                        value: 'dummy-jwt',
                        domain: 'preview.example.com',
                        path: '/',
                        expires: -1,
                        httpOnly: true,
                        secure: true,
                        sameSite: 'None',
                    },
                ],
            });
            expect(existsSync(RELEASE_GATE_STORAGE_STATE_PATH)).toBe(true);
            expect(statSync(RELEASE_GATE_STORAGE_STATE_DIR).mode & 0o777).toBe(
                0o700
            );
            expect(statSync(RELEASE_GATE_STORAGE_STATE_PATH).mode & 0o777).toBe(
                0o600
            );
            const persisted = JSON.parse(
                readFileSync(RELEASE_GATE_STORAGE_STATE_PATH, 'utf8')
            ) as { cookies: unknown[]; origins: unknown[] };
            expect(persisted.cookies).toHaveLength(1);
            expect(persisted.origins).toEqual([]);
        } finally {
            removeReleaseGateStorageStateDir();
        }
        expect(existsSync(RELEASE_GATE_STORAGE_STATE_DIR)).toBe(false);
        // Teardown is idempotent: a second removal must not throw.
        expect(() => removeReleaseGateStorageStateDir()).not.toThrow();
    });

    test('publish exports the runner-chosen dir through the environment', () => {
        const previous = process.env[RELEASE_GATE_STORAGE_STATE_DIR_ENV];
        try {
            publishReleaseGateStorageStateDir();
            expect(process.env[RELEASE_GATE_STORAGE_STATE_DIR_ENV]).toBe(
                RELEASE_GATE_STORAGE_STATE_DIR
            );
        } finally {
            if (previous === undefined) {
                delete process.env[RELEASE_GATE_STORAGE_STATE_DIR_ENV];
            } else {
                process.env[RELEASE_GATE_STORAGE_STATE_DIR_ENV] = previous;
            }
        }
    });
});

describe('releaseGateCredentialMode', () => {
    test('the bypass secret wins when both credential modes are set', () => {
        expect(
            releaseGateCredentialMode({
                VERCEL_AUTOMATION_BYPASS_SECRET: 'dummy-secret',
                [RELEASE_GATE_USE_VERCEL_CLI_ENV]: '1',
            })
        ).toBe('bypass-secret');
    });

    test('vercel-cli mode requires the explicit value 1', () => {
        expect(
            releaseGateCredentialMode({
                [RELEASE_GATE_USE_VERCEL_CLI_ENV]: '1',
            })
        ).toBe('vercel-cli');
        for (const value of ['0', 'true', 'yes', '']) {
            expect(
                releaseGateCredentialMode({
                    [RELEASE_GATE_USE_VERCEL_CLI_ENV]: value,
                })
            ).toBe('public');
        }
        expect(releaseGateCredentialMode({})).toBe('public');
    });

    test('the bypass secret alone selects bypass-secret mode', () => {
        expect(
            releaseGateCredentialMode({
                VERCEL_AUTOMATION_BYPASS_SECRET: 'dummy-secret',
            })
        ).toBe('bypass-secret');
        // An empty secret is not a credential — same falsy check the
        // original setup applied.
        expect(
            releaseGateCredentialMode({
                VERCEL_AUTOMATION_BYPASS_SECRET: '',
                [RELEASE_GATE_USE_VERCEL_CLI_ENV]: '1',
            })
        ).toBe('vercel-cli');
    });
});

describe('releaseGateRequiresCredentialState', () => {
    test('is true for either credentialed mode and false for public', () => {
        expect(
            releaseGateRequiresCredentialState({
                VERCEL_AUTOMATION_BYPASS_SECRET: 'dummy-secret',
            })
        ).toBe(true);
        expect(
            releaseGateRequiresCredentialState({
                [RELEASE_GATE_USE_VERCEL_CLI_ENV]: '1',
            })
        ).toBe(true);
        expect(
            releaseGateRequiresCredentialState({
                VERCEL_AUTOMATION_BYPASS_SECRET: 'dummy-secret',
                [RELEASE_GATE_USE_VERCEL_CLI_ENV]: '1',
            })
        ).toBe(true);
        expect(releaseGateRequiresCredentialState({})).toBe(false);
    });
});

describe('parseVercelJwtSetCookies', () => {
    const protectedUrl = new URL('https://preview.example.com/');
    const nowMs = Date.parse('2026-06-01T00:00:00Z');
    const nowSec = Math.floor(nowMs / 1000);

    function headerDump(setCookieLines: string[]): string {
        return [
            'HTTP/2 307',
            'location: /en',
            'x-vercel-id: iad1::dummy',
            ...setCookieLines.map(line => `set-cookie: ${line}`),
            '',
            '',
        ].join('\r\n');
    }

    const validCookie =
        '_vercel_jwt=DUMMY-JWT-TOKEN; Path=/; Secure; HttpOnly; ' +
        'Max-Age=3600; SameSite=Lax';

    test('parses a valid host-only cookie scoped to the deployment hostname', () => {
        const cookies = parseVercelJwtSetCookies(
            headerDump([validCookie]),
            protectedUrl,
            nowMs
        );
        expect(cookies).toEqual([
            {
                name: '_vercel_jwt',
                value: 'DUMMY-JWT-TOKEN',
                domain: 'preview.example.com',
                path: '/',
                expires: nowSec + 3600,
                httpOnly: true,
                secure: true,
                sameSite: 'Lax',
            },
        ]);
    });

    test('accepts an Expires lifetime and prefers Max-Age when both exist', () => {
        const expiresAt = new Date(nowMs + 3_600_000).toUTCString();
        const cookies = parseVercelJwtSetCookies(
            headerDump([
                `_vercel_jwt=DUMMY-JWT-TOKEN; Path=/; Secure; HttpOnly; Expires=${expiresAt}`,
            ]),
            protectedUrl,
            nowMs
        );
        expect(cookies).toHaveLength(1);
        expect(cookies[0]?.expires).toBe(nowSec + 3600);

        const both = parseVercelJwtSetCookies(
            headerDump([
                `_vercel_jwt=DUMMY-JWT-TOKEN; Path=/; Secure; HttpOnly; Max-Age=60; Expires=${expiresAt}`,
            ]),
            protectedUrl,
            nowMs
        );
        expect(both[0]?.expires).toBe(nowSec + 60);
    });

    test('returns an empty list when no _vercel_jwt cookie was minted', () => {
        expect(
            parseVercelJwtSetCookies(headerDump([]), protectedUrl, nowMs)
        ).toEqual([]);
        expect(
            parseVercelJwtSetCookies(
                headerDump(['other=1; Path=/; Secure; HttpOnly; Max-Age=60']),
                protectedUrl,
                nowMs
            )
        ).toEqual([]);
        expect(parseVercelJwtSetCookies('', protectedUrl, nowMs)).toEqual([]);
    });

    test('rejects a Domain attribute that is not host-appropriate', () => {
        expect(
            parseVercelJwtSetCookies(
                headerDump([
                    '_vercel_jwt=DUMMY-JWT-TOKEN; Domain=other.example.com; ' +
                        'Path=/; Secure; HttpOnly; Max-Age=3600',
                ]),
                protectedUrl,
                nowMs
            )
        ).toEqual([]);
        // Parent domains — with or without the leading dot — would widen the
        // credential beyond the immutable deployment host and are rejected.
        for (const parentDomain of ['example.com', '.example.com']) {
            expect(
                parseVercelJwtSetCookies(
                    headerDump([
                        `_vercel_jwt=DUMMY-JWT-TOKEN; Domain=${parentDomain}; ` +
                            'Path=/; Secure; HttpOnly; Max-Age=3600',
                    ]),
                    protectedUrl,
                    nowMs
                )
            ).toEqual([]);
        }
    });

    test('accepts an exact-host Domain attribute', () => {
        const cookies = parseVercelJwtSetCookies(
            headerDump([
                '_vercel_jwt=DUMMY-JWT-TOKEN; Domain=preview.example.com; ' +
                    'Path=/; Secure; HttpOnly; Max-Age=3600',
            ]),
            protectedUrl,
            nowMs
        );
        expect(cookies).toHaveLength(1);
        expect(cookies[0]?.domain).toBe('preview.example.com');
    });

    test('rejects cookies missing Secure or HttpOnly', () => {
        expect(
            parseVercelJwtSetCookies(
                headerDump([
                    '_vercel_jwt=DUMMY-JWT-TOKEN; Path=/; HttpOnly; Max-Age=3600',
                ]),
                protectedUrl,
                nowMs
            )
        ).toEqual([]);
        expect(
            parseVercelJwtSetCookies(
                headerDump([
                    '_vercel_jwt=DUMMY-JWT-TOKEN; Path=/; Secure; Max-Age=3600',
                ]),
                protectedUrl,
                nowMs
            )
        ).toEqual([]);
    });

    test('rejects expired, zero, negative and session cookies', () => {
        const past = new Date(nowMs - 3_600_000).toUTCString();
        for (const lifetime of [
            'Max-Age=0',
            'Max-Age=-10',
            `Expires=${past}`,
            '',
        ]) {
            const attrs = lifetime === '' ? '' : `; ${lifetime}`;
            expect(
                parseVercelJwtSetCookies(
                    headerDump([
                        `_vercel_jwt=DUMMY-JWT-TOKEN; Path=/; Secure; HttpOnly${attrs}`,
                    ]),
                    protectedUrl,
                    nowMs
                )
            ).toEqual([]);
        }
    });

    test('rejects malformed Max-Age and Expires values', () => {
        for (const lifetime of [
            'Max-Age=abc',
            'Max-Age=1.5',
            'Max-Age=',
            'Max-Age=  ',
            'Expires=not-a-date',
            'Expires=',
        ]) {
            expect(
                parseVercelJwtSetCookies(
                    headerDump([
                        `_vercel_jwt=DUMMY-JWT-TOKEN; Path=/; Secure; HttpOnly; ${lifetime}`,
                    ]),
                    protectedUrl,
                    nowMs
                )
            ).toEqual([]);
        }
    });

    test('rejects a cookie path narrower than the whole origin', () => {
        expect(
            parseVercelJwtSetCookies(
                headerDump([
                    '_vercel_jwt=DUMMY-JWT-TOKEN; Path=/api; Secure; HttpOnly; Max-Age=3600',
                ]),
                protectedUrl,
                nowMs
            )
        ).toEqual([]);
        // An absent Path defaults to '/' for a request to the bare origin.
        const cookies = parseVercelJwtSetCookies(
            headerDump([
                '_vercel_jwt=DUMMY-JWT-TOKEN; Secure; HttpOnly; Max-Age=3600',
            ]),
            protectedUrl,
            nowMs
        );
        expect(cookies).toHaveLength(1);
        expect(cookies[0]?.path).toBe('/');
    });

    test('matches Set-Cookie case-insensitively and keeps unrelated cookies out', () => {
        const dump = [
            'HTTP/2 200',
            'SET-COOKIE: session=abc; Path=/; Secure; HttpOnly; Max-Age=60',
            'set-cookie: _vercel_jwt=DUMMY-JWT-TOKEN; Path=/; Secure; HttpOnly; Max-Age=3600',
            '',
        ].join('\n');
        const cookies = parseVercelJwtSetCookies(dump, protectedUrl, nowMs);
        expect(cookies).toHaveLength(1);
        expect(cookies[0]?.name).toBe('_vercel_jwt');
    });
});

// A fake `bunx` on a test-owned PATH: records argv, writes canned header
// and body dumps at the paths it is given, prints marker strings on
// stdout/stderr, and fails loudly if the long-lived bypass secret ever
// reaches the child environment.
const FAKE_BUNX_SCRIPT = `#!/bin/sh
: > "$FAKE_BUNX_ARGV_LOG"
for a in "$@"; do echo "$a" >> "$FAKE_BUNX_ARGV_LOG"; done
if [ -n "\${VERCEL_AUTOMATION_BYPASS_SECRET:-}" ]; then
    echo 'fake-bunx observed VERCEL_AUTOMATION_BYPASS_SECRET' >&2
    exit 42
fi
echo 'fake-bunx stdout DUMMY-STDOUT-MARKER'
echo 'fake-bunx stderr DUMMY-STDERR-MARKER' >&2
if [ "\${FAKE_BUNX_SKIP_DUMP:-}" != '1' ]; then
    prev=''
    for a in "$@"; do
        if [ "$prev" = '--dump-header' ]; then
            printf '%s' "$FAKE_BUNX_HEADERS" > "$a"
        fi
        if [ "$prev" = '--output' ]; then
            printf 'fake-body' > "$a"
        fi
        prev="$a"
    done
fi
exit "\${FAKE_BUNX_EXIT:-0}"
`;

type FakeBunx = {
    env: NodeJS.ProcessEnv;
    argvLogPath: string;
    cleanup: () => void;
};

function installFakeBunx(options: {
    headers?: string;
    exitCode?: string;
    skipDump?: boolean;
}): FakeBunx {
    const root = mkdtempSync(join(tmpdir(), 'aquila-fake-bunx-'));
    const binDir = join(root, 'bin');
    mkdirSync(binDir);
    writeFileSync(join(binDir, 'bunx'), FAKE_BUNX_SCRIPT, { mode: 0o755 });
    const argvLogPath = join(root, 'argv.log');
    const env: NodeJS.ProcessEnv = {
        PATH: `${binDir}:/usr/bin:/bin`,
        FAKE_BUNX_ARGV_LOG: argvLogPath,
        FAKE_BUNX_HEADERS: options.headers ?? '',
        FAKE_BUNX_EXIT: options.exitCode ?? '0',
        ...(options.skipDump ? { FAKE_BUNX_SKIP_DUMP: '1' } : {}),
        // The fake exits 42 if this ever reaches the child: mint must
        // strip the long-lived secret before spawning.
        VERCEL_AUTOMATION_BYPASS_SECRET: 'DUMMY-LONG-LIVED-SECRET',
    };
    return {
        env,
        argvLogPath,
        cleanup: () => rmSync(root, { recursive: true, force: true }),
    };
}

async function withIsolatedRunnerTemp<T>(
    fn: (runnerTemp: string) => Promise<T>
): Promise<T> {
    const runnerTemp = mkdtempSync(join(tmpdir(), 'aquila-cli-test-'));
    const previous = process.env.RUNNER_TEMP;
    process.env.RUNNER_TEMP = runnerTemp;
    try {
        return await fn(runnerTemp);
    } finally {
        if (previous === undefined) {
            delete process.env.RUNNER_TEMP;
        } else {
            process.env.RUNNER_TEMP = previous;
        }
        rmSync(runnerTemp, { recursive: true, force: true });
    }
}

function cliTempDirs(runnerTemp: string): string[] {
    return readdirSync(runnerTemp).filter(name =>
        name.startsWith('aquila-release-gate-cli-')
    );
}

const PROTECTED_URL = new URL('https://preview.example.com/');

const FAKE_VALID_HEADERS = [
    'HTTP/2 307',
    'location: /en',
    'set-cookie: _vercel_jwt=DUMMY-JWT-TOKEN; Path=/; Secure; HttpOnly; Max-Age=3600; SameSite=Lax',
    '',
    '',
].join('\r\n');

describe('mintVercelCliBypassCookies', () => {
    test('returns the minted cookie and invokes the CLI with safe curl args', async () => {
        await withIsolatedRunnerTemp(async runnerTemp => {
            const fake = installFakeBunx({ headers: FAKE_VALID_HEADERS });
            try {
                const cookies = await mintVercelCliBypassCookies({
                    protectedUrl: PROTECTED_URL,
                    env: fake.env,
                });
                expect(cookies).toHaveLength(1);
                expect(cookies[0]).toMatchObject({
                    name: '_vercel_jwt',
                    value: 'DUMMY-JWT-TOKEN',
                    domain: 'preview.example.com',
                    path: '/',
                    httpOnly: true,
                    secure: true,
                    sameSite: 'Lax',
                });
                expect(cookies[0]?.expires).toBeGreaterThan(
                    Math.floor(Date.now() / 1000)
                );

                const argv = readFileSync(fake.argvLogPath, 'utf8')
                    .split('\n')
                    .filter(line => line !== '');
                expect(argv.slice(0, 4)).toEqual([
                    '--bun',
                    'vercel@65.16.0',
                    'curl',
                    'https://preview.example.com/',
                ]);
                const urlIndex = argv.indexOf('https://preview.example.com/');
                const separatorIndex = argv.indexOf('--', urlIndex);
                expect(separatorIndex).toBeGreaterThan(urlIndex);
                const headerIndex = argv.indexOf(
                    'x-vercel-set-bypass-cookie: true'
                );
                expect(argv[headerIndex - 1]).toBe('--header');
                expect(argv).toContain('--dump-header');
                expect(argv).toContain('--output');
                expect(argv).toContain('--max-time');
                // Never follow redirects or smuggle curl config flags.
                for (const forbidden of [
                    '-L',
                    '--location',
                    '--next',
                    '--config',
                    '-K',
                ]) {
                    expect(argv).not.toContain(forbidden);
                }

                // The private header/body scratch dir is removed.
                expect(cliTempDirs(runnerTemp)).toEqual([]);
            } finally {
                fake.cleanup();
            }
        });
    });

    test('fails with a sanitized diagnostic when the CLI exits non-zero', async () => {
        await withIsolatedRunnerTemp(async runnerTemp => {
            const fake = installFakeBunx({
                headers: FAKE_VALID_HEADERS.replace(
                    'DUMMY-JWT-TOKEN',
                    'DUMMY-LEAK-ME-7f3a9c'
                ),
                exitCode: '1',
            });
            try {
                const failure = await mintVercelCliBypassCookies({
                    protectedUrl: PROTECTED_URL,
                    env: fake.env,
                }).then(
                    () => {
                        throw new Error('expected rejection');
                    },
                    (error: unknown) => error
                );
                expect(failure).toBeInstanceOf(Error);
                const message = (failure as Error).message;
                expect(message).toContain('Vercel CLI bootstrap failed');
                expect(message).toContain('code=1');
                expect(message).not.toContain('DUMMY-STDOUT-MARKER');
                expect(message).not.toContain('DUMMY-STDERR-MARKER');
                expect(message).not.toContain('DUMMY-LEAK-ME-7f3a9c');
                expect(message).not.toContain('fake-body');
                expect(cliTempDirs(runnerTemp)).toEqual([]);
            } finally {
                fake.cleanup();
            }
        });
    });

    test('fails with a fixed diagnostic when no usable cookie comes back', async () => {
        await withIsolatedRunnerTemp(async runnerTemp => {
            const fake = installFakeBunx({
                headers: 'HTTP/2 200\r\nx-vercel-id: iad1::dummy\r\n\r\n',
            });
            try {
                await expect(
                    mintVercelCliBypassCookies({
                        protectedUrl: PROTECTED_URL,
                        env: fake.env,
                    })
                ).rejects.toThrow(/did not return a usable _vercel_jwt/);
                expect(cliTempDirs(runnerTemp)).toEqual([]);
            } finally {
                fake.cleanup();
            }
        });
    });

    test('fails with a fixed diagnostic when the header dump is missing', async () => {
        await withIsolatedRunnerTemp(async runnerTemp => {
            const fake = installFakeBunx({ skipDump: true });
            try {
                await expect(
                    mintVercelCliBypassCookies({
                        protectedUrl: PROTECTED_URL,
                        env: fake.env,
                    })
                ).rejects.toThrow(/no header dump/);
                expect(cliTempDirs(runnerTemp)).toEqual([]);
            } finally {
                fake.cleanup();
            }
        });
    });

    test('fails with a fixed diagnostic when bunx cannot be spawned', async () => {
        await withIsolatedRunnerTemp(async runnerTemp => {
            const emptyBin = mkdtempSync(join(tmpdir(), 'aquila-empty-bin-'));
            try {
                await expect(
                    mintVercelCliBypassCookies({
                        protectedUrl: PROTECTED_URL,
                        env: { PATH: emptyBin },
                    })
                ).rejects.toThrow(/could not start/);
                expect(cliTempDirs(runnerTemp)).toEqual([]);
            } finally {
                rmSync(emptyBin, { recursive: true, force: true });
            }
        });
    });
});
