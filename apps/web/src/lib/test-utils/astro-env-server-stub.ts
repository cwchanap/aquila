/**
 * Test double for Astro's `astro:env/server` virtual module.
 *
 * Production builds resolve getSecret to a live `process.env[key]` lookup, so
 * the stub mirrors that: tests manipulate process.env (directly or via
 * vi.stubEnv) and getSecret observes the current value at call time.
 */
export const getSecret = (key: string): string | undefined => process.env[key];
