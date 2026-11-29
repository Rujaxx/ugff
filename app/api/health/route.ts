import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";

// Always run on request: this proves the live database is reachable.
export const dynamic = "force-dynamic";

/**
 * Health check. Runs a real transaction so it proves the driver supports them.
 * Never returns connection details or error internals.
 */
export async function GET() {
  try {
    await getDb().transaction(async (tx) => {
      await tx.execute(sql`select 1`);
    });
    return Response.json({ data: { ok: true } });
  } catch {
    return Response.json(
      { error: { code: "db_unavailable", message: "The database is not reachable." } },
      { status: 503 },
    );
  }
}
