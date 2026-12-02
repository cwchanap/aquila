import { describe, expect, test } from 'bun:test';
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    RELEASE_GATE_STORAGE_STATE_DIR,
    RELEASE_GATE_STORAGE_STATE_DIR_ENV,
    RELEASE_GATE_STORAGE_STATE_PATH,
    RELEASE_GATE_VERCEL_COOKIE_HEADER_FILE_ENV,
    assertReleaseGateCredentialArtifactsSafe,
    bypassStorageStateCookies,
    cookieHeaderForUrl,
    getWithProtectedRedirects,
    parseVercelJwtSetCookies,
    probeErrorCode,
    publishReleaseGateStorageStateDir,
    readProbeJsonBody,
    readVercelJwtCookieHeaderFile,
    releaseGateCredentialMode,
    releaseGateProtocolDebugEnabled,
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
                [RELEASE_GATE_VERCEL_COOKIE_HEADER_FILE_ENV]:
                    '/tmp/headers.txt',
            })
        ).toBe('bypass-secret');
    });

    test('cookie-file mode requires a non-empty header file path', () => {
        expect(
            releaseGateCredentialMode({
                [RELEASE_GATE_VERCEL_COOKIE_HEADER_FILE_ENV]:
                    '/tmp/headers.txt',
            })
        ).toBe('cookie-file');
        // An empty value is not a credential — same falsy check the
        // bypass-secret mode applies. A whitespace path still selects the
        // mode and is then rejected by the file reader's own validation.
        expect(
            releaseGateCredentialMode({
                [RELEASE_GATE_VERCEL_COOKIE_HEADER_FILE_ENV]: '',
            })
        ).toBe('public');
        expect(
            releaseGateCredentialMode({
                [RELEASE_GATE_VERCEL_COOKIE_HEADER_FILE_ENV]: '   ',
            })
        ).toBe('cookie-file');
        expect(releaseGateCredentialMode({})).toBe('public');
    });

    test('the bypass secret alone selects bypass-secret mode', () => {
        expect(
            releaseGateCredentialMode({
                VERCEL_AUTOMATION_BYPASS_SECRET: 'dummy-secret',
            })
        ).toBe('bypass-secret');
        // An empty secret is not a credential — the cookie file then wins.
        expect(
            releaseGateCredentialMode({
                VERCEL_AUTOMATION_BYPASS_SECRET: '',
                [RELEASE_GATE_VERCEL_COOKIE_HEADER_FILE_ENV]:
                    '/tmp/headers.txt',
            })
        ).toBe('cookie-file');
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
                [RELEASE_GATE_VERCEL_COOKIE_HEADER_FILE_ENV]:
                    '/tmp/headers.txt',
            })
        ).toBe(true);
        expect(
            releaseGateRequiresCredentialState({
                VERCEL_AUTOMATION_BYPASS_SECRET: 'dummy-secret',
                [RELEASE_GATE_VERCEL_COOKIE_HEADER_FILE_ENV]:
                    '/tmp/headers.txt',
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

    test('rejects Max-Age values that overflow the safe integer range', () => {
        for (const lifetime of [
            // MAX_SAFE_INTEGER itself: nowSec + maxAge leaves the safe
            // range even though maxAge parses exactly.
            `Max-Age=${Number.MAX_SAFE_INTEGER}`,
            // Beyond safe-integer precision.
            `Max-Age=${Number.MAX_SAFE_INTEGER + 1}`,
            // ~1e30 and Infinity — non-safe-integer and non-finite.
            `Max-Age=${'9'.repeat(30)}`,
            `Max-Age=${'9'.repeat(400)}`,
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

    test('accepts a Max-Age exactly at the safe-integer expiry boundary', () => {
        // expires = nowSec + maxAge must remain a safe integer: the largest
        // accepted Max-Age lands expires on MAX_SAFE_INTEGER itself, and
        // one second more overflows.
        const maxAge = Number.MAX_SAFE_INTEGER - nowSec;
        const cookies = parseVercelJwtSetCookies(
            headerDump([
                `_vercel_jwt=DUMMY-JWT-TOKEN; Path=/; Secure; HttpOnly; Max-Age=${maxAge}`,
            ]),
            protectedUrl,
            nowMs
        );
        expect(cookies).toHaveLength(1);
        expect(cookies[0]?.expires).toBe(Number.MAX_SAFE_INTEGER);

        expect(
            parseVercelJwtSetCookies(
                headerDump([
                    `_vercel_jwt=DUMMY-JWT-TOKEN; Path=/; Secure; HttpOnly; Max-Age=${maxAge + 1}`,
                ]),
                protectedUrl,
                nowMs
            )
        ).toEqual([]);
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

describe('readVercelJwtCookieHeaderFile', () => {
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
    const validDump = headerDump([validCookie]);

    /**
     * Write `contents` to a fresh owner-only file and hand its path to
     * `fn`. The file is a real curl --dump-header-shaped capture; dummy
     * cookie values only — no network, no real secrets.
     */
    function withHeaderFile(
        contents: string,
        fn: (path: string) => void
    ): void {
        const dir = mkdtempSync(join(tmpdir(), 'aquila-cookie-file-'));
        try {
            const path = join(dir, 'headers.txt');
            writeFileSync(path, contents);
            chmodSync(path, 0o600);
            fn(path);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    }

    test('returns the single usable cookie without touching the source file', () => {
        withHeaderFile(validDump, path => {
            const cookie = readVercelJwtCookieHeaderFile({
                headerFilePath: path,
                protectedUrl,
                nowMs,
            });
            expect(cookie).toEqual({
                name: '_vercel_jwt',
                value: 'DUMMY-JWT-TOKEN',
                domain: 'preview.example.com',
                path: '/',
                expires: nowSec + 3600,
                httpOnly: true,
                secure: true,
                sameSite: 'Lax',
            });
            // The operator's capture is read-only input: contents and
            // existence are unchanged afterwards.
            expect(readFileSync(path, 'utf8')).toBe(validDump);
        });
    });

    test('rejects an empty or whitespace-only path', () => {
        for (const headerFilePath of ['', '   ']) {
            expect(() =>
                readVercelJwtCookieHeaderFile({
                    headerFilePath,
                    protectedUrl,
                    nowMs,
                })
            ).toThrow(/is empty/);
        }
    });

    test('rejects a path that cannot be inspected with a fixed diagnostic', () => {
        const failure = (() => {
            try {
                readVercelJwtCookieHeaderFile({
                    headerFilePath: '/nonexistent/headers.txt',
                    protectedUrl,
                    nowMs,
                });
                throw new Error('expected rejection');
            } catch (error) {
                return error;
            }
        })();
        expect(failure).toBeInstanceOf(Error);
        const message = (failure as Error).message;
        expect(message).toContain('could not be inspected');
        expect(message).toContain('/nonexistent/headers.txt');
        expect(message).toContain('ENOENT');
    });

    test('rejects a directory and a symlink', () => {
        const dir = mkdtempSync(join(tmpdir(), 'aquila-cookie-file-'));
        try {
            expect(() =>
                readVercelJwtCookieHeaderFile({
                    headerFilePath: dir,
                    protectedUrl,
                    nowMs,
                })
            ).toThrow(/not a regular file/);

            const target = join(dir, 'target.txt');
            writeFileSync(target, validDump);
            chmodSync(target, 0o600);
            const link = join(dir, 'link.txt');
            try {
                symlinkSync(target, link);
            } catch {
                // Platforms that cannot create symlinks in this environment
                // skip only the link half — the directory check already ran.
                return;
            }
            expect(() =>
                readVercelJwtCookieHeaderFile({
                    headerFilePath: link,
                    protectedUrl,
                    nowMs,
                })
            ).toThrow(/must not be a symbolic link/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    // POSIX-only: stat mode bits are meaningless on Windows, where the
    // implementation deliberately skips the owner-only check.
    const posixOnly = process.platform === 'win32' ? test.skip : test;

    posixOnly(
        'rejects group/other permission bits and accepts owner-only modes',
        () => {
            withHeaderFile(validDump, path => {
                for (const mode of [0o644, 0o604, 0o640, 0o601, 0o460]) {
                    chmodSync(path, mode);
                    expect(() =>
                        readVercelJwtCookieHeaderFile({
                            headerFilePath: path,
                            protectedUrl,
                            nowMs,
                        })
                    ).toThrow(/only by its owner/);
                }
                for (const mode of [0o600, 0o400, 0o700]) {
                    chmodSync(path, mode);
                    expect(
                        readVercelJwtCookieHeaderFile({
                            headerFilePath: path,
                            protectedUrl,
                            nowMs,
                        }).value
                    ).toBe('DUMMY-JWT-TOKEN');
                }
            });
        }
    );

    test('rejects a capture with no usable _vercel_jwt cookie', () => {
        for (const dump of [
            'HTTP/2 200\r\nx-vercel-id: iad1::dummy\r\n\r\n',
            '',
            headerDump([
                'other=1; Path=/; Secure; HttpOnly; Max-Age=60',
                '_vercel_jwt=DUMMY-JWT-TOKEN; Path=/; HttpOnly; Max-Age=60',
            ]),
        ]) {
            withHeaderFile(dump, path => {
                expect(() =>
                    readVercelJwtCookieHeaderFile({
                        headerFilePath: path,
                        protectedUrl,
                        nowMs,
                    })
                ).toThrow(/exactly one usable _vercel_jwt.*found 0/);
            });
        }
    });

    test('rejects an ambiguous capture with two usable cookies', () => {
        // A multi-block dump (e.g. curl --location) can set the cookie
        // once per hop; which credential the run should carry is then
        // ambiguous and must fail closed.
        const dump = [
            'HTTP/2 302',
            'set-cookie: _vercel_jwt=DUMMY-JWT-ONE; Path=/; Secure; HttpOnly; Max-Age=60',
            '',
            'HTTP/2 200',
            'set-cookie: _vercel_jwt=DUMMY-JWT-TWO; Path=/; Secure; HttpOnly; Max-Age=60',
            '',
            '',
        ].join('\r\n');
        withHeaderFile(dump, path => {
            const failure = (() => {
                try {
                    readVercelJwtCookieHeaderFile({
                        headerFilePath: path,
                        protectedUrl,
                        nowMs,
                    });
                    throw new Error('expected rejection');
                } catch (error) {
                    return error;
                }
            })();
            expect(failure).toBeInstanceOf(Error);
            const message = (failure as Error).message;
            expect(message).toContain('exactly one usable _vercel_jwt');
            expect(message).toContain('found 2');
            expect(message).not.toContain('DUMMY-JWT-ONE');
            expect(message).not.toContain('DUMMY-JWT-TWO');
        });
    });

    test('accepts exactly one usable cookie alongside unusable lines', () => {
        // Unusable _vercel_jwt lines (wrong host, missing Secure, expired)
        // are ignored by the parser — only the count of USABLE cookies
        // decides ambiguity.
        const dump = headerDump([
            '_vercel_jwt=DUMMY-JWT-TOKEN; Domain=other.example.com; Path=/; Secure; HttpOnly; Max-Age=60',
            '_vercel_jwt=DUMMY-JWT-TOKEN; Path=/; Secure; HttpOnly; Max-Age=60',
        ]);
        withHeaderFile(dump, path => {
            const cookie = readVercelJwtCookieHeaderFile({
                headerFilePath: path,
                protectedUrl,
                nowMs,
            });
            expect(cookie.value).toBe('DUMMY-JWT-TOKEN');
        });
    });

    test('never leaks file contents or cookie values in errors', () => {
        const marker = 'DUMMY-LEAK-ME-7f3a9c';
        // A _vercel_jwt missing Secure is unusable, so the count error
        // fires — and must not quote the marker or any header text.
        const dump = headerDump([
            `_vercel_jwt=${marker}; Path=/; HttpOnly; Max-Age=60`,
        ]);
        withHeaderFile(dump, path => {
            const failure = (() => {
                try {
                    readVercelJwtCookieHeaderFile({
                        headerFilePath: path,
                        protectedUrl,
                        nowMs,
                    });
                    throw new Error('expected rejection');
                } catch (error) {
                    return error;
                }
            })();
            expect(failure).toBeInstanceOf(Error);
            const message = (failure as Error).message;
            expect(message).toContain('exactly one usable _vercel_jwt');
            expect(message).not.toContain(marker);
            expect(message).not.toContain('set-cookie');
            expect(message).not.toContain('HttpOnly');
        });
    });
});

describe('releaseGateProtocolDebugEnabled', () => {
    test('is false when DEBUG is unset or names unrelated namespaces', () => {
        expect(releaseGateProtocolDebugEnabled({})).toBe(false);
        expect(releaseGateProtocolDebugEnabled({ DEBUG: '' })).toBe(false);
        for (const debug of [
            'pw:api',
            'pw:test',
            'pw:test:protocol',
            'pw:browser',
            'PW:PROTOCOL',
            'pw:protocol:extra',
        ]) {
            expect(releaseGateProtocolDebugEnabled({ DEBUG: debug })).toBe(
                false
            );
        }
    });

    test('is true for positive selectors that enable pw:protocol', () => {
        for (const debug of [
            'pw:protocol',
            'pw:protocol*',
            'pw:*',
            '*',
            'pw:prot*',
            'p*',
            '*protocol*',
            'pw:api,pw:protocol',
            'pw:api pw:protocol',
            '  pw:protocol  ',
        ]) {
            expect(releaseGateProtocolDebugEnabled({ DEBUG: debug })).toBe(
                true
            );
        }
    });

    test('honors skip selectors exactly like the debug package', () => {
        // Skips are checked before names regardless of order, so a matching
        // -pw:protocol disables the namespace even alongside pw:*.
        for (const debug of [
            '-pw:protocol',
            'pw:*, -pw:protocol',
            '-pw:protocol, pw:*',
            'pw:protocol, -pw:protocol',
            '-pw:*',
        ]) {
            expect(releaseGateProtocolDebugEnabled({ DEBUG: debug })).toBe(
                false
            );
        }
        // A skip that does not cover pw:protocol leaves it enabled.
        expect(
            releaseGateProtocolDebugEnabled({
                DEBUG: 'pw:*, -pw:api',
            })
        ).toBe(true);
    });
});

describe('assertReleaseGateCredentialArtifactsSafe', () => {
    const offProjects = [
        { name: 'desktop-chromium', use: { trace: 'off' } },
        { name: 'mobile-chromium', use: { trace: 'off' } },
    ];

    test('accepts selected projects whose resolved trace is off', () => {
        expect(() =>
            assertReleaseGateCredentialArtifactsSafe(offProjects, {})
        ).not.toThrow();
    });

    test('accepts an unset trace — Playwright default is off', () => {
        // harness/state-path.config.ts exercises this path: it reuses the
        // real global setup without configuring trace, and the worker
        // fixture default resolves it to 'off'.
        expect(() =>
            assertReleaseGateCredentialArtifactsSafe(
                [{ name: 'state-path', use: {} }],
                {}
            )
        ).not.toThrow();
    });

    test('rejects any non-off resolved trace on a selected project', () => {
        for (const trace of [
            'on',
            'retain-on-failure',
            'on-first-retry',
            'on-all-retries',
            'retain-on-first-failure',
            'retain-on-failure-and-retries',
            'retry-with-trace',
            // Object form is not the exact string 'off' — rejected even
            // when its mode is off, keeping the contract literal.
            { mode: 'off' },
            { mode: 'on' },
            null,
        ]) {
            expect(() =>
                assertReleaseGateCredentialArtifactsSafe(
                    [{ name: 'desktop-chromium', use: { trace } }],
                    {}
                )
            ).toThrow(/tracing off on every selected project/);
        }
        // The project name identifies the offender.
        expect(() =>
            assertReleaseGateCredentialArtifactsSafe(
                [
                    { name: 'desktop-chromium', use: { trace: 'off' } },
                    { name: 'mobile-chromium', use: { trace: 'on' } },
                ],
                {}
            )
        ).toThrow(/mobile-chromium/);
    });

    test('rejects DEBUG selectors that enable protocol logging', () => {
        for (const debug of ['pw:protocol', 'pw:*', '*']) {
            expect(() =>
                assertReleaseGateCredentialArtifactsSafe(offProjects, {
                    DEBUG: debug,
                })
            ).toThrow(/protocol logging/);
        }
        // Unrelated DEBUG namespaces and honored skips pass.
        expect(() =>
            assertReleaseGateCredentialArtifactsSafe(offProjects, {
                DEBUG: 'pw:api',
            })
        ).not.toThrow();
        expect(() =>
            assertReleaseGateCredentialArtifactsSafe(offProjects, {
                DEBUG: 'pw:*, -pw:protocol',
            })
        ).not.toThrow();
    });
});
