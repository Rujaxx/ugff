import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { getConfig } from "@/lib/config";

/**
 * Database access. One driver everywhere (node-postgres over the pooled connection
 * string) so local, test and production behave the same, with real interactive
 * transactions. Services take a `Tx` and never open their own connection.
 */

export type Db = NodePgDatabase;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface DbHandle {
  db: Db;
  pool: Pool;
}

/** Create a pool-backed Drizzle instance. Serverless-friendly: small pool, short idle time. */
export function createDb(connectionString: string): DbHandle {
  const pool = new Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 10_000,
    // Neon scales to zero; the first connection after idle can be slow.
    connectionTimeoutMillis: 15_000,
  });
  // An idle client can error (for example when the server restarts). Do not crash the process.
  pool.on("error", (error) => {
    console.error("database pool error:", error.message);
  });
  return { db: drizzle({ client: pool }), pool };
}

// Keep one handle per process, including across dev hot reloads.
const globalForDb = globalThis as unknown as { __ugffDb?: DbHandle };

export function getDb(): Db {
  globalForDb.__ugffDb ??= createDb(getConfig().DATABASE_URL);
  return globalForDb.__ugffDb.db;
}

/** Close the shared pool (tests and scripts). */
export async function closeDb(): Promise<void> {
  const handle = globalForDb.__ugffDb;
  globalForDb.__ugffDb = undefined;
  await handle?.pool.end();
}
