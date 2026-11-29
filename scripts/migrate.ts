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

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
