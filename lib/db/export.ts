import { sql } from "drizzle-orm";
import type { Db } from "@/lib/db/client";

export interface DatabaseExport {
  exportedAt: string;
  /** Row counts per table, so a restore can be checked at a glance. */
  counts: Record<string, number>;
  tables: Record<string, unknown[]>;
}

/** Every table in the public schema, found from the catalogue so a new table is never missed. */
export async function listTables(db: Pick<Db, "execute">): Promise<string[]> {
  const result = await db.execute(
    sql`select table_name from information_schema.tables
        where table_schema = 'public' and table_type = 'BASE TABLE'
        order by table_name`,
  );
  return (result.rows as { table_name: string }[]).map((row) => row.table_name);
}

/**
 * Read every table inside one repeatable-read transaction, so the export is a consistent
 * snapshot even while the app is running. Rows are ordered by the first column (id, key or year).
 */
export async function exportAllTables(db: Db, now = new Date()): Promise<DatabaseExport> {
  return db.transaction(
    async (tx) => {
      const tables: Record<string, unknown[]> = {};
      const counts: Record<string, number> = {};
      for (const name of await listTables(tx)) {
        const result = await tx.execute(sql`select * from ${sql.identifier(name)} order by 1`);
        tables[name] = result.rows;
        counts[name] = result.rows.length;
      }
      return { exportedAt: now.toISOString(), counts, tables };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
