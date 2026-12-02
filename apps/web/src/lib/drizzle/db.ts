import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { getSecret } from 'astro:env/server';
import * as schema from './schema.js';
import { resolveConnectionString, resolveSsl } from './connection.js';

// Lazy-load db instance to avoid loading before env vars are available
let _db: NodePgDatabase<typeof schema> | null = null;

function getDb() {
    if (!_db) {
        // DATABASE_URL fallback goes through astro:env/server's getSecret
        // (runtime process.env in production builds, loaded env incl. .env
        // files in dev) — never import.meta.env, whose private keys Astro 7
        // embeds into the SSR bundle at build time.
        const connectionString =
            resolveConnectionString() ?? getSecret('DATABASE_URL');

        if (!connectionString) {
            throw new Error('DATABASE_URL environment variable is not set');
        }

        const poolMaxEnv = process.env.DB_POOL_MAX;
        const parsedPoolMax = poolMaxEnv
            ? Number.parseInt(poolMaxEnv, 10)
            : NaN;
        const poolMax =
            !Number.isNaN(parsedPoolMax) && parsedPoolMax > 0
                ? parsedPoolMax
                : 10;

        // Create PostgreSQL connection pool
        const pool = new Pool({
            connectionString,
            ssl: resolveSsl(connectionString),
            max: poolMax,
        });

        // Create Drizzle DB instance
        _db = drizzle(pool, { schema });
    }

    return _db;
}

// Export db instance via getter
export const db = new Proxy({} as NodePgDatabase<typeof schema>, {
    get(_, prop) {
        const dbInstance = getDb();
        return dbInstance[prop as keyof typeof dbInstance];
    },
});

// Type export
export type DrizzleDB = NodePgDatabase<typeof schema>;
