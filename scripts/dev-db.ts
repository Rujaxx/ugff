/**
 * Local development database: an embedded PostgreSQL 17 on its own port, so it never
 * touches any other Postgres on this machine. Data lives in .dev-db/ (git-ignored).
 * Run: npm run db:dev   (keeps running; Ctrl+C stops it)
 */
import { existsSync } from "node:fs";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";

const PORT = 54329;
const USER = "ugff";
const PASSWORD = "ugff-dev";
const DATABASES = ["ugff_dev", "ugff_test"];

async function main() {
  const dataDir = path.join(process.cwd(), ".dev-db", "data");
  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: USER,
    password: PASSWORD,
    port: PORT,
    persistent: true,
    autoRehydrateSymlinks: true,
  });

  if (!existsSync(path.join(dataDir, "PG_VERSION"))) {
    await pg.initialise();
  }
  await pg.start();

  for (const name of DATABASES) {
    try {
      await pg.createDatabase(name);
    } catch {
      // already exists
    }
  }

  const base = `postgresql://${USER}:${PASSWORD}@localhost:${PORT}`;
  console.log(`Local Postgres ready on port ${PORT}`);
  console.log(`DATABASE_URL=${base}/ugff_dev`);
  console.log(`TEST_DATABASE_URL=${base}/ugff_test`);

  const stop = async () => {
    await pg.stop();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
