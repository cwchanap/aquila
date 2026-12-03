import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import {
    chmodSync,
    existsSync,
    linkSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    rmSync,
    statSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    RELEASE_GATE_STORAGE_STATE_DIR,
    RELEASE_GATE_STORAGE_STATE_DIR_ENV,
    RELEASE_GATE_STORAGE_STATE_PATH,
    RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV,
    assertReleaseGateCredentialArtifactsSafe,
    assertReleaseGateCredentialPlatformSupported,
    assertReleaseGateStateFileOutsideRoots,
    bypassStorageStateCookies,
    cookieHeaderForUrl,
    getWithProtectedRedirects,
    probeErrorCode,
    publishReleaseGateStorageStateDir,
    readProbeJsonBody,
    readVercelJwtStorageStateFile,
    releaseGateCredentialMode,
    releaseGateCredentialStorageState,
    releaseGateLastRunOutputPaths,
    releaseGatePwNamespaceDebugEnabled,
    releaseGateTeardownStarted,
    releaseGateStateFileServedRoots,
    releaseGateRequiresCredentialState,
    removeReleaseGateStorageStateDir,
    resolveAutomationBypassHeaders,
    writeReleaseGateStorageState,
    type BootstrapHopGet,
    type StorageStateCookie,
} from './release-gate-automation';
import { releaseGateWrapperPreflight } from './run-release-gate';
import releaseGateGlobalTeardown from './release-gate-global-teardown';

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

    test('matches cookie domains case-insensitively', () => {
        expect(
            cookieHeaderForUrl(
                {
                    cookies: [
                        { ...bypassCookie, domain: 'PREVIEW.EXAMPLE.COM' },
                    ],
                },
                target
            )
        ).toBe('_vercel_jwt=dummy-bypass-secret');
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

    test('throws a credential diagnostic for an expired protection cookie', () => {
        expect(() =>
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
        ).toThrow(/expired.*refresh the release-gate credential/);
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

    test('drops _vercel_jwt cookies scoped wider than the deployment host', () => {
        // A parent-domain _vercel_jwt would travel to every sibling
        // subdomain once installed in the context — only the host-pinned
        // cookie may persist, matching the operator-file contract.
        const parentScoped: StorageStateCookie = {
            ...jwt,
            domain: '.example.com',
        };
        const subdomainScoped: StorageStateCookie = {
            ...jwt,
            domain: '.preview.example.com',
        };
        expect(
            bypassStorageStateCookies(
                [jwt, parentScoped, subdomainScoped],
                protectedUrl,
                nowMs
            )
        ).toEqual([jwt]);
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

    test('global teardown marks teardown started before removing state', async () => {
        // The flag is what global setup consults before a late bootstrap
        // write: teardown must set it before touching the state dir.
        await releaseGateGlobalTeardown();
        expect(releaseGateTeardownStarted()).toBe(true);
    });
});

describe('releaseGateCredentialMode', () => {
    test('the bypass secret wins when both credential modes are set', () => {
        expect(
            releaseGateCredentialMode({
                VERCEL_AUTOMATION_BYPASS_SECRET: 'dummy-secret',
                [RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV]: '/tmp/state.json',
            })
        ).toBe('bypass-secret');
    });

    test('cookie-file mode requires a non-empty storage-state file path', () => {
        expect(
            releaseGateCredentialMode({
                [RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV]: '/tmp/state.json',
            })
        ).toBe('cookie-file');
        // An empty value is not a credential — same falsy check the
        // bypass-secret mode applies. A whitespace path still selects the
        // mode and is then rejected by the file reader's own validation.
        expect(
            releaseGateCredentialMode({
                [RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV]: '',
            })
        ).toBe('public');
        expect(
            releaseGateCredentialMode({
                [RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV]: '   ',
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
                [RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV]: '/tmp/state.json',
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
                [RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV]: '/tmp/state.json',
            })
        ).toBe(true);
        expect(
            releaseGateRequiresCredentialState({
                VERCEL_AUTOMATION_BYPASS_SECRET: 'dummy-secret',
                [RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV]: '/tmp/state.json',
            })
        ).toBe(true);
        expect(releaseGateRequiresCredentialState({})).toBe(false);
    });
});

describe('readVercelJwtStorageStateFile', () => {
    const protectedUrl = new URL('https://preview.example.com/');
    const nowMs = Date.parse('2026-06-01T00:00:00Z');
    const nowSec = Math.floor(nowMs / 1000);

    function tempDir(): string {
        return mkdtempSync(join(tmpdir(), 'rg-storage-state-'));
    }

    function writeStateFile(
        dir: string,
        mutate?: (state: Record<string, unknown>) => void
    ): string {
        const state: Record<string, unknown> = {
            cookies: [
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
            ],
            origins: [],
        };
        mutate?.(state);
        const file = join(dir, 'state.json');
        writeFileSync(file, JSON.stringify(state), { mode: 0o600 });
        return file;
    }

    function cookieOf(state: Record<string, unknown>): Record<string, unknown> {
        return (state.cookies as Record<string, unknown>[])[0];
    }

    test('returns the single usable cookie and preserves the source file', () => {
        const dir = tempDir();
        try {
            const file = writeStateFile(dir);
            const before = readFileSync(file, 'utf8');
            const cookie = readVercelJwtStorageStateFile({
                storageStatePath: file,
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
            // The operator's file is read-only input: byte-identical after.
            expect(readFileSync(file, 'utf8')).toBe(before);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('accepts a fractional Playwright expiry and floors it', () => {
        const dir = tempDir();
        try {
            const file = writeStateFile(dir, state => {
                cookieOf(state).expires = nowSec + 3600.873456;
            });
            const cookie = readVercelJwtStorageStateFile({
                storageStatePath: file,
                protectedUrl,
                nowMs,
            });
            expect(cookie.expires).toBe(nowSec + 3600);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('accepts a case-insensitive domain match and emits the canonical host', () => {
        const dir = tempDir();
        try {
            const file = writeStateFile(dir, state => {
                cookieOf(state).domain = 'PREVIEW.Example.COM';
            });
            const cookie = readVercelJwtStorageStateFile({
                storageStatePath: file,
                protectedUrl,
                nowMs,
            });
            expect(cookie.domain).toBe('preview.example.com');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('rejects an empty or whitespace-only path', () => {
        for (const storageStatePath of ['', '   ']) {
            expect(() =>
                readVercelJwtStorageStateFile({
                    storageStatePath,
                    protectedUrl,
                    nowMs,
                })
            ).toThrow(/is empty/);
        }
    });

    test('rejects a missing file with a fixed diagnostic', () => {
        const dir = tempDir();
        try {
            expect(() =>
                readVercelJwtStorageStateFile({
                    storageStatePath: join(dir, 'absent.json'),
                    protectedUrl,
                    nowMs,
                })
            ).toThrow(/could not be opened \(ENOENT\)/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('rejects a directory', () => {
        const dir = tempDir();
        try {
            expect(() =>
                readVercelJwtStorageStateFile({
                    storageStatePath: dir,
                    protectedUrl,
                    nowMs,
                })
            ).toThrow(/not a regular file/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('rejects a symlink without following it', () => {
        const dir = tempDir();
        try {
            const target = writeStateFile(dir);
            const link = join(dir, 'link.json');
            symlinkSync(target, link);
            expect(() =>
                readVercelJwtStorageStateFile({
                    storageStatePath: link,
                    protectedUrl,
                    nowMs,
                })
            ).toThrow(/could not be opened/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('rejects group/other permission bits on POSIX', () => {
        if (process.platform === 'win32') {
            return;
        }
        const dir = tempDir();
        try {
            const file = writeStateFile(dir);
            chmodSync(file, 0o644);
            expect(() =>
                readVercelJwtStorageStateFile({
                    storageStatePath: file,
                    protectedUrl,
                    nowMs,
                })
            ).toThrow(/accessible only by its owner/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('rejects invalid and truncated JSON with a fixed diagnostic', () => {
        const dir = tempDir();
        try {
            for (const content of [
                '{"cookies":[{"name":',
                'not json at all',
                '',
            ]) {
                const file = join(dir, `bad-${content.length}.json`);
                writeFileSync(file, content, { mode: 0o600 });
                expect(() =>
                    readVercelJwtStorageStateFile({
                        storageStatePath: file,
                        protectedUrl,
                        nowMs,
                    })
                ).toThrow(/not valid JSON/);
            }
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('rejects oversized files before parsing', () => {
        const dir = tempDir();
        try {
            const file = join(dir, 'huge.json');
            writeFileSync(file, ' '.repeat(64 * 1024 + 1), {
                mode: 0o600,
            });
            expect(() =>
                readVercelJwtStorageStateFile({
                    storageStatePath: file,
                    protectedUrl,
                    nowMs,
                })
            ).toThrow(/exceeds the 65536-byte limit/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('rejects non-object documents, wrong cookie counts and origins', () => {
        const dir = tempDir();
        try {
            const cases: Array<(state: Record<string, unknown>) => void> = [
                state => {
                    state.cookies = 'nope';
                },
                state => {
                    state.cookies = [];
                },
                state => {
                    (state.cookies as unknown[]).push({
                        name: '_vercel_jwt',
                    });
                },
                state => {
                    state.origins = [{ origin: 'https://x', localStorage: [] }];
                },
                state => {
                    state.origins = 'nope';
                },
            ];
            for (const [index, mutate] of cases.entries()) {
                const file = writeStateFile(dir, mutate);
                expect(() =>
                    readVercelJwtStorageStateFile({
                        storageStatePath: file,
                        protectedUrl,
                        nowMs,
                    })
                ).toThrow(
                    index < 3 ? /exactly one cookie/ : /origins\/localStorage/
                );
            }
            // A top-level array is not a storage-state object.
            const arrayFile = join(dir, 'array.json');
            writeFileSync(arrayFile, '[]', { mode: 0o600 });
            expect(() =>
                readVercelJwtStorageStateFile({
                    storageStatePath: arrayFile,
                    protectedUrl,
                    nowMs,
                })
            ).toThrow(/JSON object/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('rejects wrong name, value, domain, path, secure and httpOnly', () => {
        const dir = tempDir();
        try {
            const mutations: Array<{
                mutate: (state: Record<string, unknown>) => void;
                pattern: RegExp;
            }> = [
                {
                    mutate: s => {
                        cookieOf(s).name = 'session';
                    },
                    pattern: /cookie name/,
                },
                {
                    mutate: s => {
                        cookieOf(s).value = '';
                    },
                    pattern: /non-empty token/,
                },
                {
                    mutate: s => {
                        cookieOf(s).value = 42;
                    },
                    pattern: /non-empty token/,
                },
                {
                    mutate: s => {
                        cookieOf(s).value = 'a;b=c';
                    },
                    pattern: /non-empty token/,
                },
                {
                    mutate: s => {
                        cookieOf(s).domain = 'example.com';
                    },
                    pattern: /hostname exactly/,
                },
                {
                    mutate: s => {
                        cookieOf(s).domain = '.preview.example.com';
                    },
                    pattern: /hostname exactly/,
                },
                {
                    mutate: s => {
                        cookieOf(s).domain = 'app.preview.example.com';
                    },
                    pattern: /hostname exactly/,
                },
                {
                    mutate: s => {
                        cookieOf(s).domain = 'other.example.com';
                    },
                    pattern: /hostname exactly/,
                },
                {
                    mutate: s => {
                        cookieOf(s).path = '/app';
                    },
                    pattern: /path must be/,
                },
                {
                    mutate: s => {
                        cookieOf(s).secure = false;
                    },
                    pattern: /must be Secure/,
                },
                {
                    mutate: s => {
                        cookieOf(s).httpOnly = false;
                    },
                    pattern: /must be HttpOnly/,
                },
            ];
            for (const [index, { mutate, pattern }] of mutations.entries()) {
                const file = join(dir, `case-${index}.json`);
                writeFileSync(
                    file,
                    JSON.stringify(
                        JSON.parse(
                            readFileSync(writeStateFile(dir, mutate), 'utf8')
                        )
                    ),
                    { mode: 0o600 }
                );
                expect(() =>
                    readVercelJwtStorageStateFile({
                        storageStatePath: file,
                        protectedUrl,
                        nowMs,
                    })
                ).toThrow(pattern);
            }
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('rejects session, expired, malformed and unsafe expires', () => {
        const dir = tempDir();
        try {
            const mutations: Array<{
                mutate: (cookie: Record<string, unknown>) => void;
            }> = [
                // Session cookie: expires absent entirely.
                { mutate: c => delete c.expires },
                { mutate: c => (c.expires = -1) },
                { mutate: c => (c.expires = 0) },
                { mutate: c => (c.expires = nowSec - 10) },
                { mutate: c => (c.expires = nowSec + 0.5) },
                { mutate: c => (c.expires = '12345') },
                { mutate: c => (c.expires = null) },
                { mutate: c => (c.expires = Number.MAX_SAFE_INTEGER + 2) },
                // Above the largest expiry Playwright can restore
                // (kMaxCookieExpiresDateInSeconds = 253402300799) — it
                // would pass the safe-integer check yet fail Chromium
                // context creation.
                { mutate: c => (c.expires = 253402300800) },
            ];
            for (const [index, { mutate }] of mutations.entries()) {
                const file = join(dir, `exp-${index}.json`);
                const state: Record<string, unknown> = {
                    cookies: [
                        {
                            name: '_vercel_jwt',
                            value: 'DUMMY-JWT-TOKEN',
                            domain: 'preview.example.com',
                            path: '/',
                            expires: nowSec + 3600,
                            httpOnly: true,
                            secure: true,
                        },
                    ],
                };
                mutate(cookieOf(state));
                writeFileSync(file, JSON.stringify(state), { mode: 0o600 });
                expect(() =>
                    readVercelJwtStorageStateFile({
                        storageStatePath: file,
                        protectedUrl,
                        nowMs,
                    })
                ).toThrow(/finite unix timestamp/);
            }
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('rejects invalid sameSite values', () => {
        const dir = tempDir();
        try {
            for (const sameSite of ['strict', 'lax', 'none', 'bogus', 1]) {
                const file = writeStateFile(dir, state => {
                    cookieOf(state).sameSite = sameSite;
                });
                expect(() =>
                    readVercelJwtStorageStateFile({
                        storageStatePath: file,
                        protectedUrl,
                        nowMs,
                    })
                ).toThrow(/sameSite/);
            }
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('omits sameSite when absent and accepts Strict/None', () => {
        const dir = tempDir();
        try {
            const file = writeStateFile(dir, state => {
                delete cookieOf(state).sameSite;
            });
            const cookie = readVercelJwtStorageStateFile({
                storageStatePath: file,
                protectedUrl,
                nowMs,
            });
            expect(cookie.sameSite).toBeUndefined();
            for (const sameSite of ['Strict', 'None']) {
                const f = writeStateFile(dir, state => {
                    cookieOf(state).sameSite = sameSite;
                });
                expect(
                    readVercelJwtStorageStateFile({
                        storageStatePath: f,
                        protectedUrl,
                        nowMs,
                    }).sameSite
                ).toBe(sameSite);
            }
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('never leaks file contents or cookie values in errors', () => {
        const dir = tempDir();
        try {
            const marker = 'DUMMY-LEAK-MARKER-7f3a';
            const file = writeStateFile(dir, state => {
                cookieOf(state).value = marker;
                state.origins = [{ origin: 'https://x' }];
            });
            let message = '';
            try {
                readVercelJwtStorageStateFile({
                    storageStatePath: file,
                    protectedUrl,
                    nowMs,
                });
            } catch (error) {
                message = String((error as Error).message);
            }
            expect(message).toContain('origins/localStorage');
            expect(message).not.toContain(marker);
            expect(message).not.toContain('preview.example.com');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('releaseGatePwNamespaceDebugEnabled', () => {
    test('is false when DEBUG is unset, empty, or names only non-pw namespaces', () => {
        expect(releaseGatePwNamespaceDebugEnabled({})).toBe(false);
        expect(releaseGatePwNamespaceDebugEnabled({ DEBUG: '' })).toBe(false);
        for (const debug of [
            'api',
            'express*',
            'pwx',
            'pw-',
            'PW:API',
            'mcp:*',
        ]) {
            expect(releaseGatePwNamespaceDebugEnabled({ DEBUG: debug })).toBe(
                false
            );
        }
    });

    test('is true for any positive selector that can reach a pw namespace', () => {
        for (const debug of [
            'pw:protocol',
            'pw:api',
            'pw:channel',
            'pw:test',
            'pw:test:protocol',
            'pw:*',
            'pw',
            'pw:',
            'pw:api*',
            'pw*',
            'p*',
            '*',
            '*pw:*',
            '*abc',
            'pw:api,pw:test',
            'pw:api pw:channel',
            '  pw:api  ',
        ]) {
            expect(releaseGatePwNamespaceDebugEnabled({ DEBUG: debug })).toBe(
                true
            );
        }
    });

    test('negative-only selectors enable nothing and pass', () => {
        for (const debug of ['-pw:*', '-pw:api', '-*', '-pw:api,-pw:*']) {
            expect(releaseGatePwNamespaceDebugEnabled({ DEBUG: debug })).toBe(
                false
            );
        }
    });

    test('a matching skip cannot rescue a pw-capable positive selector', () => {
        // The gate cannot enumerate every pw:* channel a skip would need
        // to cover, so ANY pw-capable positive selector fails the run.
        for (const debug of [
            'pw:*, -pw:protocol',
            'pw:api, -pw:api',
            '-pw:*, pw:api',
            'pw:test:protocol, -pw:*',
        ]) {
            expect(releaseGatePwNamespaceDebugEnabled({ DEBUG: debug })).toBe(
                true
            );
        }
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

    test('rejects DEBUG selectors that can enable any pw namespace', () => {
        for (const debug of [
            'pw:protocol',
            'pw:*',
            '*',
            'pw:api',
            'pw:channel',
            'pw:test',
            'p*',
            'pw:*, -pw:protocol',
        ]) {
            expect(() =>
                assertReleaseGateCredentialArtifactsSafe(offProjects, {
                    DEBUG: debug,
                })
            ).toThrow(/pw debug logging/);
        }
        // Unrelated DEBUG namespaces and negative-only values pass.
        for (const debug of ['api', 'express*', '-pw:*', '-pw:api']) {
            expect(() =>
                assertReleaseGateCredentialArtifactsSafe(offProjects, {
                    DEBUG: debug,
                })
            ).not.toThrow();
        }
    });

    test('rejects credentialed UI/test-server argv shapes', () => {
        for (const argv of [
            ['node', 'cli.js', 'test', '--ui'],
            ['node', 'cli.js', 'test', '--ui-host', '0.0.0.0'],
            ['node', 'cli.js', 'test', '--ui-port=1234'],
            ['node', 'cli.js', 'test-server'],
            ['node', 'cli.js', 'test-server', '--port', '0'],
        ]) {
            expect(() =>
                assertReleaseGateCredentialArtifactsSafe(offProjects, {}, argv)
            ).toThrow(/UI\/test-server/);
        }
    });

    test('accepts a normal playwright test argv', () => {
        expect(() =>
            assertReleaseGateCredentialArtifactsSafe(offProjects, {}, [
                'node',
                'cli.js',
                'test',
                '--config',
                'playwright.release-gate.config.ts',
            ])
        ).not.toThrow();
        // 'test-server' as a positional test filter is not the subcommand.
        expect(() =>
            assertReleaseGateCredentialArtifactsSafe(offProjects, {}, [
                'node',
                'cli.js',
                'test',
                'test-server',
            ])
        ).not.toThrow();
    });
});

describe('assertReleaseGateCredentialPlatformSupported', () => {
    test('refuses credentialed modes on Windows only', () => {
        for (const mode of ['bypass-secret', 'cookie-file'] as const) {
            expect(() =>
                assertReleaseGateCredentialPlatformSupported(mode, 'win32')
            ).toThrow(/POSIX owner-only permission bits/);
            for (const platform of ['linux', 'darwin'] as const) {
                expect(() =>
                    assertReleaseGateCredentialPlatformSupported(mode, platform)
                ).not.toThrow();
            }
        }
        // Public runs stay platform-neutral.
        expect(() =>
            assertReleaseGateCredentialPlatformSupported('public', 'win32')
        ).not.toThrow();
    });
});

describe('readVercelJwtStorageStateFile platform seams', () => {
    const protectedUrl = new URL('https://preview.example.com/');

    function validFile(dir: string): string {
        const file = join(dir, 'state.json');
        writeFileSync(
            file,
            JSON.stringify({
                cookies: [
                    {
                        name: '_vercel_jwt',
                        value: 'DUMMY-JWT-TOKEN',
                        domain: 'preview.example.com',
                        path: '/',
                        expires: Math.floor(Date.now() / 1000) + 3600,
                        httpOnly: true,
                        secure: true,
                    },
                ],
                origins: [],
            }),
            { mode: 0o600 }
        );
        return file;
    }

    test('refuses Windows and missing O_NOFOLLOW via injected seams', () => {
        const dir = mkdtempSync(join(tmpdir(), 'rg-platform-'));
        try {
            const file = validFile(dir);
            expect(() =>
                readVercelJwtStorageStateFile({
                    storageStatePath: file,
                    protectedUrl,
                    platform: 'win32',
                })
            ).toThrow(/POSIX owner-only permission bits/);
            expect(() =>
                readVercelJwtStorageStateFile({
                    storageStatePath: file,
                    protectedUrl,
                    noFollowSupported: false,
                })
            ).toThrow(/O_NOFOLLOW/);
            // Explicitly supported seams still read the file.
            expect(
                readVercelJwtStorageStateFile({
                    storageStatePath: file,
                    protectedUrl,
                    platform: 'linux',
                    noFollowSupported: true,
                }).name
            ).toBe('_vercel_jwt');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('releaseGateStateFileServedRoots / outside-roots guard', () => {
    function fixture(): { cwd: string; configDir: string; outside: string } {
        // realpath the root: the helpers canonicalize their paths, so a
        // TMPDIR that is itself a symlink (macOS /tmp -> /private/tmp)
        // would otherwise split expected and actual onto different
        // spellings of the same directory.
        const root = realpathSync(mkdtempSync(join(tmpdir(), 'rg-roots-')));
        const cwd = join(root, 'repo');
        const configDir = join(cwd, 'packages', 'e2e');
        const outside = join(root, 'operator');
        mkdirSync(configDir, { recursive: true });
        mkdirSync(outside, { recursive: true });
        return { cwd, configDir, outside };
    }

    function stateFile(dir: string, name = 'state.json'): string {
        mkdirSync(dir, { recursive: true });
        const file = join(dir, name);
        writeFileSync(file, '{}', { mode: 0o600 });
        return file;
    }

    test('lists cwd, config dir, test dir and default output/report roots', () => {
        const { cwd, configDir } = fixture();
        const roots = releaseGateStateFileServedRoots({
            cwd,
            configDir,
            testDir: 'tests',
        });
        for (const expected of [
            cwd,
            configDir,
            join(configDir, 'tests'),
            join(configDir, 'test-results'),
            join(configDir, 'playwright-report'),
        ]) {
            expect(roots).toContain(expected);
        }
    });

    test('rejects a state file inside any served or cleaned root', () => {
        const { cwd, configDir, outside } = fixture();
        const cases: Array<{
            file: string;
            argv?: string[];
            env?: Record<string, string>;
            outputDir?: string;
        }> = [
            // Directly inside cwd and configDir.
            { file: stateFile(cwd) },
            { file: stateFile(configDir) },
            // Default output and report dirs.
            {
                file: stateFile(join(configDir, 'test-results')),
            },
            {
                file: stateFile(join(cwd, 'playwright-report')),
            },
            // testDir (an allowed TestServer file root).
            { file: stateFile(join(configDir, 'tests')) },
            // --output overrides resolved against both bases.
            {
                file: stateFile(join(cwd, 'custom-out')),
                argv: ['test', '--output', 'custom-out'],
            },
            {
                file: stateFile(join(configDir, 'eq-out')),
                argv: ['test', '--output=eq-out'],
            },
            // HTML report env overrides.
            {
                file: stateFile(join(cwd, 'html-out')),
                env: { PLAYWRIGHT_HTML_OUTPUT_DIR: 'html-out' },
            },
            {
                file: stateFile(join(configDir, 'html-report')),
                env: { PLAYWRIGHT_HTML_REPORT: 'html-report' },
            },
            // A served/cleaned root AT the filesystem root contains
            // every operator file — the old startsWith(root + sep)
            // check missed this ('/' + sep never prefixes anything).
            {
                file: stateFile(outside),
                argv: ['test', '--output=/'],
            },
            // A configured outputDir is cleared by Playwright before the
            // run — it is a cleaned root like every --output spelling.
            {
                file: stateFile(join(configDir, 'harness-out')),
                outputDir: 'harness-out',
            },
        ];
        for (const { file, argv, env, outputDir } of cases) {
            expect(() =>
                assertReleaseGateStateFileOutsideRoots({
                    storageStatePath: file,
                    cwd,
                    configDir,
                    testDir: 'tests',
                    outputDir,
                    argv,
                    env,
                })
            ).toThrow(/inside/);
        }
        // A file outside every root — the required production shape —
        // passes, as does a path under an unrelated sibling directory.
        expect(() =>
            assertReleaseGateStateFileOutsideRoots({
                storageStatePath: stateFile(outside),
                cwd,
                configDir,
                testDir: 'tests',
                argv: ['test', '--output', 'custom-out'],
                env: { PLAYWRIGHT_HTML_OUTPUT_DIR: 'html-out' },
            })
        ).not.toThrow();
    });

    test('rejects an operator file that IS the last-run output path', () => {
        const { cwd, configDir, outside } = fixture();
        const operatorFile = stateFile(outside, 'operator-state.json');
        const base = {
            storageStatePath: operatorFile,
            cwd,
            configDir,
            testDir: 'tests',
        };
        // Every spelling Playwright accepts must be caught: separate and
        // = argv forms, the env override, and a relative argv value that
        // canonicalizes onto the operator file.
        const collisions: Array<{
            argv?: string[];
            env?: Record<string, string>;
        }> = [
            { argv: ['test', '--last-failed-file', operatorFile] },
            { argv: ['test', `--last-failed-file=${operatorFile}`] },
            {
                env: { PLAYWRIGHT_LAST_RUN_OUTPUT_FILE: operatorFile },
            },
            // Relative argv value resolved against cwd: ../operator from
            // <root>/repo lands on <root>/operator.
            {
                argv: [
                    'test',
                    '--last-failed-file',
                    '../operator/operator-state.json',
                ],
            },
        ];
        for (const { argv, env } of collisions) {
            expect(() =>
                assertReleaseGateStateFileOutsideRoots({ ...base, argv, env })
            ).toThrow(/last-run/);
        }
        // A hard link gives the operator file a second canonical name —
        // device+inode identity must catch the collision a string
        // comparison cannot see.
        const linkedLastRun = join(outside, 'linked-last-run.json');
        linkSync(operatorFile, linkedLastRun);
        expect(() =>
            assertReleaseGateStateFileOutsideRoots({
                ...base,
                argv: ['test', '--last-failed-file', linkedLastRun],
            })
        ).toThrow(/last-run/);
        // A last-run target in the SAME directory but a different name is
        // unrelated — file equality, never directory containment.
        expect(() =>
            assertReleaseGateStateFileOutsideRoots({
                ...base,
                argv: [
                    'test',
                    '--last-failed-file',
                    join(outside, 'other.json'),
                ],
            })
        ).not.toThrow();
        // A last-run target inside a served root is Playwright's own
        // output — allowed (the operator file is outside it anyway).
        expect(() =>
            assertReleaseGateStateFileOutsideRoots({
                ...base,
                argv: [
                    'test',
                    '--last-failed-file',
                    join(cwd, 'test-results', '.last-run.json'),
                ],
            })
        ).not.toThrow();
    });

    test('releaseGateLastRunOutputPaths resolves argv and env candidates', () => {
        const { cwd, configDir, outside } = fixture();
        const abs = join(outside, 'lr.json');
        const paths = releaseGateLastRunOutputPaths({
            cwd,
            configDir,
            argv: [
                'test',
                '--last-failed-file',
                'rel-run.json',
                '--last-failed-file=eq-run.json',
            ],
            env: { PLAYWRIGHT_LAST_RUN_OUTPUT_FILE: abs },
        });
        // Absolute env value plus both plausible bases for each relative
        // argv form — five candidates total.
        expect(paths).toHaveLength(5);
        expect(paths).toContain(abs);
        for (const base of [cwd, configDir]) {
            expect(paths).toContain(join(base, 'rel-run.json'));
            expect(paths).toContain(join(base, 'eq-run.json'));
        }
    });
});

describe('releaseGateCredentialStorageState', () => {
    test('returns the private state path only when credentialed', () => {
        expect(
            releaseGateCredentialStorageState({
                VERCEL_AUTOMATION_BYPASS_SECRET: 'dummy',
            })
        ).toEqual({ storageState: RELEASE_GATE_STORAGE_STATE_PATH });
        expect(
            releaseGateCredentialStorageState({
                [RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV]: '/tmp/s.json',
            })
        ).toEqual({ storageState: RELEASE_GATE_STORAGE_STATE_PATH });
        expect(releaseGateCredentialStorageState({})).toEqual({});
    });
});

describe('releaseGateWrapperPreflight', () => {
    const secretEnv = { VERCEL_AUTOMATION_BYPASS_SECRET: 'dummy' };
    const fileEnv = {
        [RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV]: '/tmp/state.json',
    };

    test('is inert for public runs but still pins the config', () => {
        expect(releaseGateWrapperPreflight({ args: [], env: {} })).toBeNull();
        // Public runs may use UI mode — no credential to protect.
        expect(
            releaseGateWrapperPreflight({ args: ['--ui'], env: {} })
        ).toBeNull();
        // --config substitution is refused in every mode.
        expect(
            releaseGateWrapperPreflight({
                args: ['--config', 'other.config.ts'],
                env: {},
            })
        ).toMatch(/always uses/);
        expect(
            releaseGateWrapperPreflight({
                args: ['--config=other.config.ts'],
                env: secretEnv,
            })
        ).toMatch(/always uses/);
    });

    test('refuses every -c config override form, attached and clustered', () => {
        // Commander parses -c with an attached value (-cfoo, -c=foo)
        // and inside short-option clusters (-ucfoo) — exact cluster
        // semantics depend on preceding option arity, so the wrapper
        // fails closed on ANY single-dash token containing 'c'.
        for (const args of [
            ['-c', 'other.config.ts'],
            ['-c=other.config.ts'],
            ['-cplaywright.config.ts'],
            ['-cOTHER'],
            ['-uc', 'other.config.ts'],
            ['-ucother.config.ts'],
            // Even '-gc' — where commander MIGHT read 'c' as -g's
            // attached grep value — is refused: ambiguity fails closed.
            ['-gc'],
            // '-config' is '-c' with attached value 'onfig'.
            ['-config'],
        ]) {
            for (const env of [{}, secretEnv]) {
                expect(releaseGateWrapperPreflight({ args, env })).toMatch(
                    /always uses/
                );
            }
        }
        // Short tokens WITHOUT 'c' still pass the config pin.
        expect(
            releaseGateWrapperPreflight({ args: ['-g', 'smoke'], env: {} })
        ).toBeNull();
        expect(
            releaseGateWrapperPreflight({ args: ['-gx'], env: {} })
        ).toBeNull();
        // Long options are unaffected — '--grep=c' is a grep pattern.
        expect(
            releaseGateWrapperPreflight({
                args: ['--grep=c'],
                env: {},
            })
        ).toBeNull();
    });

    test('refuses UI/test-server args for credentialed runs', () => {
        for (const env of [secretEnv, fileEnv]) {
            for (const args of [
                ['--ui'],
                ['test', '--ui'],
                ['--ui-host', '0.0.0.0'],
                ['--ui-port=1234'],
                ['test-server'],
            ]) {
                expect(releaseGateWrapperPreflight({ args, env })).toMatch(
                    /UI\/test-server/
                );
            }
        }
    });

    test('refuses pw-capable DEBUG and Windows for credentialed runs', () => {
        expect(
            releaseGateWrapperPreflight({
                args: [],
                env: { ...secretEnv, DEBUG: 'pw:api' },
            })
        ).toMatch(/pw debug logging/);
        expect(
            releaseGateWrapperPreflight({
                args: [],
                env: { ...secretEnv, DEBUG: 'api' },
                platform: 'win32',
            })
        ).toMatch(/POSIX owner-only/);
        expect(
            releaseGateWrapperPreflight({
                args: [],
                env: secretEnv,
                platform: 'linux',
            })
        ).toBeNull();
        expect(
            releaseGateWrapperPreflight({
                args: [],
                env: secretEnv,
                platform: 'darwin',
            })
        ).toBeNull();
    });

    test('refuses cookie-file mode without O_NOFOLLOW support', () => {
        expect(
            releaseGateWrapperPreflight({
                args: [],
                env: fileEnv,
                noFollowSupported: false,
            })
        ).toMatch(/O_NOFOLLOW/);
        expect(
            releaseGateWrapperPreflight({
                args: [],
                env: fileEnv,
                noFollowSupported: true,
                platform: 'linux',
            })
        ).toBeNull();
        // bypass-secret mode does not read the operator file — the seam
        // does not apply to it.
        expect(
            releaseGateWrapperPreflight({
                args: [],
                env: secretEnv,
                noFollowSupported: false,
            })
        ).toBeNull();
    });

    test('passes clean credentialed invocations', () => {
        expect(
            releaseGateWrapperPreflight({
                args: ['visual-novel-deployed.spec.ts', '--grep', 'smoke'],
                env: secretEnv,
            })
        ).toBeNull();
        expect(
            releaseGateWrapperPreflight({ args: [], env: fileEnv })
        ).toBeNull();
    });
});

describe('playwright.release-gate.config outside-roots wiring', () => {
    test('validates a configured operator path even when bypass-secret wins', async () => {
        const keys = [
            'BASE_URL',
            'VERCEL_AUTOMATION_BYPASS_SECRET',
            RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV,
        ] as const;
        const saved = new Map(keys.map(key => [key, process.env[key]]));
        const restore = () => {
            for (const key of keys) {
                const value = saved.get(key);
                if (value === undefined) {
                    delete process.env[key];
                } else {
                    process.env[key] = value;
                }
            }
        };
        try {
            process.env.BASE_URL = 'https://gate.example.com';
            // bypass-secret takes credential-mode precedence, but an
            // explicitly configured operator path must STILL be refused
            // when it sits inside a served/cleaned root.
            process.env.VERCEL_AUTOMATION_BYPASS_SECRET = 'dummy';
            process.env[RELEASE_GATE_VERCEL_STORAGE_STATE_FILE_ENV] = join(
                process.cwd(),
                'release-gate-automation.ts'
            );
            let message = '';
            try {
                await import('./playwright.release-gate.config.ts');
            } catch (error) {
                message =
                    error instanceof Error ? error.message : String(error);
            }
            expect(message).toContain('inside');
        } finally {
            restore();
        }
    });

    test('rejects loopback base URLs in equivalent spellings', () => {
        // The config validates BASE_URL at module evaluation, and an
        // errored evaluation is cached — so each spelling is checked in a
        // fresh subprocess, exactly how the gate itself loads the config.
        const e2eDir = dirname(fileURLToPath(import.meta.url));
        // [::ffff:7f00:1] IS 127.0.0.1 — the bracketed IPv6 form must not
        // slip past the IPv4 loopback checks. A terminal DNS root dot does
        // not make localhost non-local either; [::ffff:808:808] (8.8.8.8)
        // and ordinary root-dot deployment names stay valid.
        const cases: Array<{ baseUrl: string; rejected: boolean }> = [
            { baseUrl: 'https://[::ffff:7f00:1]', rejected: true },
            { baseUrl: 'https://[::ffff:0:0]', rejected: true },
            { baseUrl: 'https://[::1]', rejected: true },
            { baseUrl: 'https://localhost.', rejected: true },
            { baseUrl: 'https://app.localhost.', rejected: true },
            { baseUrl: 'https://[::ffff:808:808]', rejected: false },
            { baseUrl: 'https://example.com.', rejected: false },
        ];
        for (const { baseUrl, rejected } of cases) {
            const result = spawnSync(
                process.execPath,
                [
                    '-e',
                    'try { await import("./playwright.release-gate.config.ts"); ' +
                        'console.log("ACCEPTED"); } catch (error) { ' +
                        'console.log("REJECTED: " + error.message); }',
                ],
                {
                    cwd: e2eDir,
                    env: { PATH: process.env.PATH ?? '', BASE_URL: baseUrl },
                    encoding: 'utf8',
                }
            );
            const output = `${result.stdout}${result.stderr}`;
            if (rejected) {
                expect(output).toContain('must be a deployed origin');
            } else {
                expect(output).toContain('ACCEPTED');
            }
        }
    }, 30_000);
});
