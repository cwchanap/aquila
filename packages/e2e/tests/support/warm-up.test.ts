import { describe, expect, test } from 'bun:test';
import { remainingBudget, warmUpDecision } from '../global-setup';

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
            reason: 'base URL is not http://localhost:5090',
        });
    });

    test('skips when there is no base URL', () => {
        expect(warmUpDecision({ CI: 'true' })).toEqual({
            run: false,
            reason: 'no base URL',
        });
    });
});

describe('remainingBudget', () => {
    test('returns the time left within the budget', () => {
        expect(remainingBudget(1000, 15000)).toBe(46000);
    });

    test('goes negative once the budget is spent', () => {
        expect(remainingBudget(1000, 61001)).toBe(-1);
    });
});
