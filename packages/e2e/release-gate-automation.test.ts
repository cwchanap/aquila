import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    cookieHeaderForUrl,
    probeErrorCode,
    resolveAutomationBypassHeaders,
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
