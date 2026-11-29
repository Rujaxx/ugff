import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle } from "@/lib/db/client";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;

describe.skipIf(!testUrl)("resetDatabase helper", () => {
  let handle: DbHandle;

  beforeAll(() => {
    handle = createDb(testUrl!);
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("removes tables left by a previous run", async () => {
    await handle.db.execute(sql`create table if not exists t14_leftover (id int)`);
    await resetDatabase(testUrl!);
    const result = await handle.db.execute<{ n: string }>(
      sql`select count(*) as n from information_schema.tables where table_name = 't14_leftover'`,
    );
    expect(Number(result.rows[0].n)).toBe(0);
  });

  it("leaves a usable, empty public schema", async () => {
    await handle.db.execute(sql`create table t14_after (id int)`);
    await handle.db.execute(sql`insert into t14_after (id) values (1)`);
    const result = await handle.db.execute<{ n: string }>(sql`select count(*) as n from t14_after`);
    expect(Number(result.rows[0].n)).toBe(1);
    await resetDatabase(testUrl!);
  });
});
