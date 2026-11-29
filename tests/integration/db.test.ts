import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as health } from "@/app/api/health/route";
import { loadConfig } from "@/lib/config";
import { closeDb, createDb, type DbHandle } from "@/lib/db/client";

const testUrl = loadConfig().TEST_DATABASE_URL;

describe.skipIf(!testUrl)("database transactions", () => {
  let handle: DbHandle;

  const count = async () => {
    const result = await handle.db.execute<{ n: string }>(sql`select count(*) as n from t13_probe`);
    return Number(result.rows[0].n);
  };

  beforeAll(async () => {
    handle = createDb(testUrl!);
    await handle.db.execute(sql`drop table if exists t13_probe`);
    await handle.db.execute(sql`create table t13_probe (id int primary key)`);
  });

  afterAll(async () => {
    await handle.db.execute(sql`drop table if exists t13_probe`);
    await handle.pool.end();
    await closeDb();
  });

  it("commits a successful transaction", async () => {
    await handle.db.transaction(async (tx) => {
      await tx.execute(sql`insert into t13_probe (id) values (1)`);
    });
    expect(await count()).toBe(1);
  });

  it("rolls back when the callback throws", async () => {
    await expect(
      handle.db.transaction(async (tx) => {
        await tx.execute(sql`insert into t13_probe (id) values (2)`);
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await count()).toBe(1);
  });

  it("rolls back every statement when a later one fails", async () => {
    await expect(
      handle.db.transaction(async (tx) => {
        await tx.execute(sql`insert into t13_probe (id) values (3)`);
        await tx.execute(sql`insert into t13_probe (id) values (1)`); // duplicate key
      }),
    ).rejects.toThrow();
    expect(await count()).toBe(1);
  });

  it("GET /api/health reads the database inside a transaction", async () => {
    const response = await health();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { ok: true } });
  });
});

describe("GET /api/health when the database is unreachable", () => {
  it("returns a generic 503 without connection details", async () => {
    await closeDb();
    const globals = globalThis as unknown as { __ugffDb?: DbHandle };
    globals.__ugffDb = createDb("postgresql://nobody:hunter2@127.0.0.1:1/nothing");
    try {
      const response = await health();
      const text = await response.text();
      expect(response.status).toBe(503);
      expect(JSON.parse(text).error.code).toBe("db_unavailable");
      expect(text).not.toContain("hunter2");
      expect(text).not.toContain("127.0.0.1");
    } finally {
      await closeDb();
    }
  });
});
