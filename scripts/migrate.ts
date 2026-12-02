import { migrate } from "drizzle-orm/node-postgres/migrator";
import { getConfig } from "@/lib/config";
import { createDb } from "@/lib/db/client";

/** Apply pending migrations. `--test` targets TEST_DATABASE_URL instead of DATABASE_URL. */
async function main() {
  const config = getConfig();
  const useTest = process.argv.includes("--test");
  const url = useTest ? config.TEST_DATABASE_URL : config.DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL is not set");
  const { db, pool } = createDb(url);
  try {
    await migrate(db, { migrationsFolder: "lib/db/migrations" });
    console.log(`migrations applied (${useTest ? "test" : "app"} database)`);
  } finally {
    await pool.end();
  }
}

/** Every error code in an error, its cause chain and AggregateError parts. */
function codesOf(error: unknown, depth = 0): string[] {
  if (!error || typeof error !== "object" || depth > 4) return [];
  const e = error as { code?: unknown; cause?: unknown; errors?: unknown };
  const own = typeof e.code === "string" ? [e.code] : [];
  const parts = Array.isArray(e.errors) ? e.errors : [];
  return [...own, ...codesOf(e.cause, depth + 1), ...parts.flatMap((x) => codesOf(x, depth + 1))];
}

main().catch((error: unknown) => {
  const codes = codesOf(error);
  if (
    codes.includes("ECONNREFUSED") ||
    codes.includes("ENOTFOUND") ||
    codes.includes("ETIMEDOUT")
  ) {
    console.error(
      "Cannot reach the database. Is it running? Start it with: npm run db:dev (leave that window open), then run this again.",
    );
  } else {
    console.error(error instanceof Error ? error.message : error);
    if (codes.length > 0) console.error(`Cause: ${[...new Set(codes)].join(", ")}`);
  }
  process.exit(1);
});
