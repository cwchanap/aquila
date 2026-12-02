import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { getSecret } from 'astro:env/server';
import { db } from './drizzle/db.js';
import {
    resolveBaseURL,
    resolveTrustedOrigins,
    type AuthConfigEnv,
} from './auth-config.js';

// Private env vars must be read via astro:env/server's getSecret, never via
// import.meta.env: Astro 7's vite-plugin-import-meta-env embeds the build-time
// value of any private key named in this module into the SSR bundle (and that
// baked value then wins over the runtime process.env). getSecret compiles to
// runtime process.env lookups in production builds and reads the loaded env
// (including .env files) in dev. Only standard/PUBLIC_ keys may use
// import.meta.env, with direct member access.
const isProduction = Boolean(
    import.meta.env.PROD || process.env.NODE_ENV === 'production'
);

// Both the base URL and the trusted origins are deduced from the request
// hostname on Vercel (VERCEL_* system vars), so neither BETTER_AUTH_URL nor
// TRUSTED_ORIGINS needs to be set by hand in production. Explicit values still
// win as overrides for local dev and non-Vercel hosts.
const authConfigEnv: AuthConfigEnv = {
    BETTER_AUTH_URL: getSecret('BETTER_AUTH_URL'),
    TRUSTED_ORIGINS: getSecret('TRUSTED_ORIGINS'),
    VERCEL_PROJECT_PRODUCTION_URL: getSecret('VERCEL_PROJECT_PRODUCTION_URL'),
    VERCEL_URL: getSecret('VERCEL_URL'),
    VERCEL_BRANCH_URL: getSecret('VERCEL_BRANCH_URL'),
};

export const auth = betterAuth({
    baseURL: resolveBaseURL(authConfigEnv, isProduction),
    database: drizzleAdapter(db, {
        provider: 'pg',
    }),
    // Map core models to our pluralized table names
    user: {
        modelName: 'users',
    },
    session: {
        modelName: 'sessions',
        expiresIn: 60 * 60 * 24 * 7, // 7 days
    },
    account: {
        modelName: 'accounts',
    },
    verification: {
        modelName: 'verificationTokens',
    },
    trustedOrigins: resolveTrustedOrigins(authConfigEnv, isProduction),
    secret: (() => {
        const secret = process.env.BETTER_AUTH_SECRET;
        if (!secret && process.env.NODE_ENV === 'production') {
            throw new Error(
                'BETTER_AUTH_SECRET must be set in production environment'
            );
        }
        return secret || 'development-only-secret-do-not-use-in-prod';
    })(),
    socialProviders: (() => {
        const clientId = getSecret('GOOGLE_CLIENT_ID');
        const clientSecret = getSecret('GOOGLE_CLIENT_SECRET');

        if (isProduction && !clientId) {
            throw new Error(
                'GOOGLE_CLIENT_ID must be set in production environment'
            );
        }
        if (isProduction && !clientSecret) {
            throw new Error(
                'GOOGLE_CLIENT_SECRET must be set in production environment'
            );
        }

        // Only register the google provider when both credentials are
        // present. In non-production (local dev) without credentials, omitting
        // the provider prevents a broken sign-in path (better-auth returns a
        // clear "provider not configured" error instead of redirecting to
        // Google with empty values).
        //
        // Note: `isProduction` is true on Vercel preview builds too, because
        // Vercel sets NODE_ENV=production for all builds. So a preview deploy
        // missing GOOGLE_CLIENT_* hits the throw above at module load — it
        // does NOT reach this fallback. The throw is caught by getSessionUser
        // (auth-utils.ts), which logs via logger.error and returns null,
        // rendering pages logged-out. Preview deploys therefore require the
        // Google credentials to be present in the preview environment.
        if (!clientId || !clientSecret) {
            return {};
        }

        return {
            google: {
                clientId,
                clientSecret,
            },
        };
    })(),
});

export type Session = typeof auth.$Infer.Session;
export type User = typeof auth.$Infer.Session.user;
