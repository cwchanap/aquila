import { vi, beforeEach } from 'vitest';
// Wire jest-dom's matchers into vitest's `Assertion` type (and register
// them on vitest's expect at setup time): every component test asserts
// with toBeInTheDocument/toHaveAttribute/… — without this module the
// typecheck is red project-wide with "Property does not exist on type
// 'Assertion'" for each call site.
import '@testing-library/jest-dom/vitest';
import { readerState } from '@/lib/reader-state.svelte';

if (typeof window !== 'undefined' && typeof window.alert !== 'function') {
    Object.defineProperty(window, 'alert', {
        value: vi.fn(),
        writable: true,
        configurable: true,
    });
}

if (
    typeof Element !== 'undefined' &&
    typeof Element.prototype.scrollTo !== 'function'
) {
    Object.defineProperty(Element.prototype, 'scrollTo', {
        value: () => {},
        writable: true,
        configurable: true,
    });
}

if (typeof localStorage === 'undefined') {
    const store: Record<string, string> = {};
    const storageMock = {
        getItem: (key: string) => store[key] ?? null,
        setItem: (key: string, value: string) => {
            store[key] = String(value);
        },
        removeItem: (key: string) => {
            delete store[key];
        },
        clear: () => {
            Object.keys(store).forEach(k => delete store[k]);
        },
        get length() {
            return Object.keys(store).length;
        },
        key: (i: number) => Object.keys(store)[i] ?? null,
    };
    Object.defineProperty(globalThis, 'localStorage', {
        value: storageMock,
        writable: true,
        configurable: true,
    });
}

// Mock crypto.randomUUID for consistent test results
Object.defineProperty(global, 'crypto', {
    value: {
        randomUUID: vi.fn(() => 'test-uuid-123'),
        getRandomValues: vi.fn((arr: Uint8Array) => {
            for (let i = 0; i < arr.length; i++) {
                arr[i] = i % 256;
            }
            return arr;
        }),
    },
});

// Mock Date.now for consistent timestamps
const mockNow = new Date('2024-01-01T00:00:00.000Z');
vi.useFakeTimers();
vi.setSystemTime(mockNow);

/**
 * Opt-in helper for tests that call @testing-library/dom's `waitFor` on
 * non-DOM conditions under Vitest fake timers: aliasing `jest` to `vi` lets
 * `waitFor` detect the faked clock and advance timers each poll instead of
 * waiting only on DOM mutations. Kept opt-in so unrelated suites do not
 * advance app timers during assertions.
 */
export function useFakeTimerWaitFor(): void {
    vi.stubGlobal('jest', vi);
}

// Mock environment variables
process.env.BETTER_AUTH_URL = 'http://localhost:5090';
process.env.BETTER_AUTH_SECRET = 'test-secret';

// Scrub OAuth credentials so the static `import { auth } from '../auth'`
// (evaluated at module-load in auth.test.ts) reliably sees the no-creds
// branch of the socialProviders IIFE. Tests that need credentials present
// (e.g. auth.test.ts "configures the Google social provider") stub them
// explicitly via vi.stubEnv + vi.resetModules + dynamic import, so they
// are independent of this scrub. This prevents CI breakage when a test
// job inherits GOOGLE_CLIENT_ID/SECRET from the surrounding environment.
delete process.env.GOOGLE_CLIENT_ID;
delete process.env.GOOGLE_CLIENT_SECRET;

// Mock better-auth
vi.mock('better-auth', () => ({
    betterAuth: vi.fn(() => ({
        handler: vi.fn(),
        api: {
            getSession: vi.fn(),
            listSessions: vi.fn(),
            revokeSession: vi.fn(),
            revokeSessions: vi.fn(),
            signOut: vi.fn(),
        },
        $Infer: {
            Session: {
                user: {
                    id: 'string',
                    email: 'string',
                    name: 'string',
                    username: 'string',
                },
            },
        },
    })),
}));

vi.mock('better-auth/client', () => ({
    createAuthClient: vi.fn(() => ({
        signIn: vi.fn(),
        signOut: vi.fn(),
        useSession: vi.fn(),
        getSession: vi.fn(async () => ({ data: null, error: null })),
    })),
}));

// Mock Drizzle DB instance used in tests
type DbMockChain = {
    select: ReturnType<typeof vi.fn>;
    insert: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
    from: ReturnType<typeof vi.fn>;
    into: ReturnType<typeof vi.fn>;
    values: ReturnType<typeof vi.fn>;
    set: ReturnType<typeof vi.fn>;
    where: ReturnType<typeof vi.fn>;
    andWhere: ReturnType<typeof vi.fn>;
    innerJoin: ReturnType<typeof vi.fn>;
    limit: ReturnType<typeof vi.fn>;
    offset: ReturnType<typeof vi.fn>;
    orderBy: ReturnType<typeof vi.fn>;
    returning: ReturnType<typeof vi.fn>;
    execute: ReturnType<typeof vi.fn>;
    executeTakeFirst: ReturnType<typeof vi.fn>;
    executeTakeFirstOrThrow: ReturnType<typeof vi.fn>;
};

const createDbMock = (): DbMockChain => {
    const chain = {} as DbMockChain;

    chain.select = vi.fn(() => chain);
    chain.insert = vi.fn(() => chain);
    chain.update = vi.fn(() => chain);
    chain.delete = vi.fn(() => chain);
    chain.from = vi.fn(() => chain);
    chain.into = vi.fn(() => chain);
    chain.values = vi.fn(() => chain);
    chain.set = vi.fn(() => chain);
    chain.where = vi.fn(() => chain);
    chain.andWhere = vi.fn(() => chain);
    chain.innerJoin = vi.fn(() => chain);
    chain.limit = vi.fn(() => chain);
    chain.offset = vi.fn(() => chain);
    chain.orderBy = vi.fn(() => chain);
    chain.returning = vi.fn(() => chain);
    chain.execute = vi.fn(async () => []);
    chain.executeTakeFirst = vi.fn(async () => undefined);
    chain.executeTakeFirstOrThrow = vi.fn(async () => {
        throw new Error('No rows found');
    });

    return chain;
};

// Export factory function for tests that need isolated mocks
export const createFreshDbMock = createDbMock;

/**
 * Database Mock Usage Patterns:
 *
 * 1. Global Shared Mock (default):
 *    - All tests share the same dbMockInstance
 *    - Automatically reset between tests via global beforeEach
 *    - Suitable for most tests that don't modify mock behavior extensively
 *
 * 2. Isolated Mock per Test:
 *    - Import createFreshDbMock and use it in individual tests
 *    - Completely isolated - no state sharing between tests
 *    - Suitable for tests that need specific mock behaviors or heavy customization
 *
 * Example usage for isolated mocks:
 * ```typescript
 * import { createFreshDbMock } from '../test-setup';
 *
 * describe('My Test', () => {
 *   it('should work with isolated mock', () => {
 *     const db = createFreshDbMock();
 *     // Configure db mock for this specific test
 *     db.select.mockReturnValue(db);
 *     db.execute.mockResolvedValue([{ id: '1' }]);
 *
 *     // Use db in your test
 *   });
 * });
 * ```
 */

// Create shared instance for backward compatibility, but provide reset mechanism
const dbMockInstance = createDbMock();

// Reset function to restore default behaviors
export const resetDbMock = () => {
    const chainReturningMethods: Array<keyof DbMockChain> = [
        'select',
        'insert',
        'update',
        'delete',
        'from',
        'into',
        'values',
        'set',
        'where',
        'andWhere',
        'innerJoin',
        'limit',
        'offset',
        'orderBy',
        'returning',
    ];

    chainReturningMethods.forEach(method => {
        dbMockInstance[method].mockReset();
        dbMockInstance[method].mockReturnValue(dbMockInstance);
    });

    dbMockInstance.execute.mockReset();
    dbMockInstance.execute.mockResolvedValue([]);

    dbMockInstance.executeTakeFirst.mockReset();
    dbMockInstance.executeTakeFirst.mockResolvedValue(undefined);

    dbMockInstance.executeTakeFirstOrThrow.mockReset();
    dbMockInstance.executeTakeFirstOrThrow.mockImplementation(async () => {
        throw new Error('No rows found');
    });
};

// Global beforeEach to reset database mock between tests
// This prevents state leakage between tests that use the shared dbMockInstance
beforeEach(() => {
    resetDbMock();
    readerState.reset();
});

vi.mock('@/lib/drizzle/db.js', () => ({
    db: dbMockInstance,
}));

/**
 * Mock API request type for testing.
 * Compatible with Astro API route request objects.
 */
export interface MockApiRequest {
    headers: { get: (name: string) => string | null };
    json?: () => Promise<Record<string, unknown>>;
}

/**
 * Creates a mock request object for API route testing.
 * This helper is used across multiple test files to simulate Astro request objects.
 *
 * @param cookie - Optional cookie string to set in the request headers
 * @param json - Optional function that returns a Promise with JSON body data
 * @returns A mock request object compatible with Astro API routes
 *
 * @example
 * ```typescript
 * // Simple request without auth
 * const request = makeRequest();
 *
 * // Request with session cookie
 * const request = makeRequest('session=abc123');
 *
 * // Request with JSON body
 * const request = makeRequest('session=abc123', () =>
 *   Promise.resolve({ title: 'My Story' })
 * );
 * ```
 */
export const makeRequest = (
    cookie?: string,
    json?: () => Promise<Record<string, unknown>>
): MockApiRequest => ({
    headers: {
        // Case-insensitive header lookup to match real Headers behavior
        get: (name: string) =>
            name.toLowerCase() === 'cookie' ? (cookie ?? null) : null,
    },
    json,
});
