import { describe, expect, test } from 'bun:test';
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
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
    bypassStorageStateCookies,
    cookieHeaderForUrl,
    getWithProtectedRedirects,
    probeErrorCode,
    publishReleaseGateStorageStateDir,
    readProbeJsonBody,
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
