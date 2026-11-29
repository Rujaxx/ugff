import { createDb } from "@/lib/db/client";

/**
 * Give an integration test file a clean database: drops and recreates the public schema.
 * Only ever call this with the TEST database URL.
 */
export async function resetDatabase(url: string): Promise<void> {
  const { pool } = createDb(url);
  try {
    await pool.query(
      "drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;",
    );
  } finally {
    await pool.end();
  }
}
