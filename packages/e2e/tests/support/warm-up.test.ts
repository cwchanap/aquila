import { describe, expect, test } from 'bun:test';
import {
    remainingBudget,
    WARM_UP_TOTAL_MS,
    warmUpDecision,
} from '../global-setup';
import { isCiEnabled } from './ci';

describe('warmUpDecision', () => {
    test('runs in CI against the localhost origin', () => {
        expect(
            warmUpDecision({ CI: 'true', baseURL: 'http://localhost:5090' })
        ).toEqual({ run: true, origin: 'http://localhost:5090' });
    });

    test('accepts a trailing slash via origin comparison', () => {
        expect(
            warmUpDecision({ CI: 'true', baseURL: 'http://localhost:5090/' })
        ).toEqual({ run: true, origin: 'http://localhost:5090' });
    });

    test('accepts another loopback origin', () => {
        expect(
            warmUpDecision({ CI: 'true', baseURL: 'http://127.0.0.1:3000' })
        ).toEqual({ run: true, origin: 'http://127.0.0.1:3000' });
    });

    test('accepts IPv6 and HTTPS loopback origins', () => {
        for (const baseURL of ['http://[::1]:5090', 'https://localhost:5090']) {
            expect(warmUpDecision({ CI: 'true', baseURL })).toEqual({
                run: true,
                origin: baseURL,
            });
        }
    });

    test('rejects malformed URLs and non-HTTP schemes', () => {
        for (const baseURL of [
            'not a url',
            'file:///tmp',
            'ftp://localhost:5090',
        ]) {
            expect(warmUpDecision({ CI: 'true', baseURL })).toEqual({
                run: false,
                reason: 'base URL is not a loopback http(s) origin',
            });
        }
    });

    test('skips when CI is unset', () => {
        expect(warmUpDecision({ baseURL: 'http://localhost:5090' })).toEqual({
            run: false,
            reason: 'not CI',
        });
    });

    test('refuses any other origin', () => {
        expect(
            warmUpDecision({
                CI: 'true',
                baseURL: 'https://aquila-example.vercel.app',
            })
        ).toEqual({
            run: false,
            reason: 'base URL is not a loopback http(s) origin',
        });
    });

    test('treats false-like CI values as local mode', () => {
        for (const CI of ['false', '0', 'FALSE']) {
            expect(
                warmUpDecision({ CI, baseURL: 'http://localhost:5090' })
            ).toEqual({ run: false, reason: 'not CI' });
        }
    });

    test('skips when there is no base URL', () => {
        expect(warmUpDecision({ CI: 'true' })).toEqual({
            run: false,
            reason: 'no base URL',
        });
    });
});

describe('isCiEnabled', () => {
    test('accepts normal CI values', () => {
        for (const value of ['true', '1', 'ci']) {
            expect(isCiEnabled(value)).toBe(true);
        }
    });

    test('rejects unset, empty and false-like values', () => {
        for (const value of [
            undefined,
            '',
            ' ',
            '0',
            'false',
            ' false ',
            'no',
            'off',
        ]) {
            expect(isCiEnabled(value)).toBe(false);
        }
    });
});

describe('remainingBudget', () => {
    test('uses the warm-up budget as its default', () => {
        expect(remainingBudget(1000, 15000)).toBe(WARM_UP_TOTAL_MS - 14_000);
    });

    test('goes negative once the warm-up budget is spent', () => {
        expect(remainingBudget(1000, 1000 + WARM_UP_TOTAL_MS + 1)).toBe(-1);
    });

    test('goto and readiness draw from one shared budget', () => {
        // goto and readiness each get a fresh slice of the SAME budget — never two full budgets
        expect(remainingBudget(1000, 31000)).toBe(WARM_UP_TOTAL_MS - 30_000);
        expect(remainingBudget(1000, 1000 + WARM_UP_TOTAL_MS)).toBe(0);
    });

    test('subtracts elapsed time from an explicit budget', () => {
        expect(remainingBudget(1000, 1500, 1000)).toBe(500);
    });

    test('treats a sub-millisecond remainder as exhausted', () => {
        expect(remainingBudget(1000, 1999.5, 1000)).toBe(0);
    });
});
