import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { GET as getRoute, PUT as putRoute } from "@/app/api/settings/opening-balance/route";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { closeDb, createDb, type DbHandle } from "@/lib/db/client";
import { auditLog, cashEntries, members } from "@/lib/db/schema";
import { fundBalance } from "@/lib/fund";
import { getOpeningBalance, setOpeningBalance } from "@/lib/services/cashbook";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const ORIGIN = "http://ugff.test";
// 1 Dec 2026, 10:00 UTC = 15:30 IST.
const NOW = new Date("2026-12-01T10:00:00.000Z");

describe.skipIf(!testUrl)("opening balance", () => {
  let handle: DbHandle;
  let ownerId: string;

  const set = (cashPaise: number, bankPaise: number) =>
    handle.db.transaction((tx) =>
      setOpeningBalance(tx, { cashPaise, bankPaise, actorId: ownerId, now: NOW }),
    );
  const entries = () => handle.db.select().from(cashEntries);

  beforeEach(async () => {
    await handle?.pool.end();
    await closeDb();
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    [{ id: ownerId }] = await handle.db
      .insert(members)
      .values({ name: "Chairman", phone: "+919811111111", role: "chairman", status: "active" })
      .returning({ id: members.id });
  });

  afterAll(async () => {
    await handle?.pool.end();
    await closeDb();
  });

  it("starts not set, with zero amounts", async () => {
    expect(await getOpeningBalance(handle.db)).toEqual({
      set: false,
      cashPaise: 0,
      bankPaise: 0,
      entryDate: null,
    });
  });

  it("writes one opening 'in' entry per account and makes the fund equal the total", async () => {
    await set(2_500_000, 7_500_050);
    const rows = await entries();
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row).toMatchObject({
        direction: "in",
        category: "opening",
        entryDate: "2026-12-01",
        createdBy: ownerId,
        sourceType: null,
        sourceId: null,
      });
    }
    expect(rows.find((r) => r.account === "cash")!.amountPaise).toBe(2_500_000);
    expect(rows.find((r) => r.account === "bank")!.amountPaise).toBe(7_500_050);
    expect(await fundBalance(handle.db)).toBe(10_000_050);
    expect(await getOpeningBalance(handle.db)).toEqual({
      set: true,
      cashPaise: 2_500_000,
      bankPaise: 7_500_050,
      entryDate: "2026-12-01",
    });
  });

  it("writes only the account that has money", async () => {
    await set(0, 100_000);
    const rows = await entries();
    expect(rows).toHaveLength(1);
    expect(rows[0].account).toBe("bank");
  });

  it("refuses a second attempt, even with the same amounts", async () => {
    await set(100_000, 0);
    await expect(set(100_000, 0)).rejects.toMatchObject({ code: "wrong_state" });
    await expect(set(5, 5)).rejects.toMatchObject({ code: "wrong_state" });
    expect(await entries()).toHaveLength(1);
  });

  it("refuses once any other cash entry exists", async () => {
    await handle.db.insert(cashEntries).values({
      account: "cash",
      direction: "in",
      amountPaise: 50_000,
      category: "adjustment",
      entryDate: "2026-12-01",
    });
    await expect(set(100_000, 0)).rejects.toMatchObject({ code: "wrong_state" });
    expect(await entries()).toHaveLength(1);
  });

  it("lets only one of several parallel attempts win", async () => {
    const results = await Promise.allSettled([
      set(1000, 0),
      set(2000, 0),
      set(0, 3000),
      set(4000, 0),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await entries()).toHaveLength(1);
  });

  it("audits the change with who set it", async () => {
    await set(100_000, 200_000);
    const row = (await handle.db.select().from(auditLog)).find(
      (r) => r.action === "opening_balance.set",
    )!;
    expect(row.actorId).toBe(ownerId);
    expect(row.after).toEqual({ cashPaise: 100_000, bankPaise: 200_000, entryDate: "2026-12-01" });
  });

  describe("routes", () => {
    const cookieFor = async (id: string) =>
      `${SESSION_COOKIE}=${(await createSession(handle.db, id)).token}`;
    const call = (method: "GET" | "PUT", cookie?: string, body?: unknown) => {
      const req = new Request(`${ORIGIN}/api/settings/opening-balance`, {
        method,
        headers: {
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...(method === "PUT" ? { origin: ORIGIN } : {}),
          ...(cookie ? { cookie } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return method === "GET" ? getRoute(req) : putRoute(req);
    };

    it("lets the Chairman set it once; the second PUT is a 409", async () => {
      const cookie = await cookieFor(ownerId);
      const first = await call("PUT", cookie, { cashPaise: 100_000, bankPaise: 0 });
      expect(first.status).toBe(200);
      const second = await call("PUT", cookie, { cashPaise: 100_000, bankPaise: 0 });
      expect(second.status).toBe(409);
      const read = await call("GET", cookie);
      const { data } = (await read.json()) as { data: { openingBalance: { set: boolean } } };
      expect(data.openingBalance.set).toBe(true);
    });

    it("refuses everyone but the Chairman, and a visitor", async () => {
      const [{ id }] = await handle.db
        .insert(members)
        .values({ name: "Cash", phone: "+919822222222", role: "cashier", status: "active" })
        .returning({ id: members.id });
      const cookie = await cookieFor(id);
      expect((await call("PUT", cookie, { cashPaise: 1, bankPaise: 0 })).status).toBe(403);
      expect((await call("GET", cookie)).status).toBe(403);
      expect((await call("PUT", undefined, { cashPaise: 1, bankPaise: 0 })).status).toBe(401);
      expect(await entries()).toHaveLength(0);
    });

    it("rejects bad amounts with a 400 and writes nothing", async () => {
      const cookie = await cookieFor(ownerId);
      for (const body of [
        {},
        { cashPaise: 0, bankPaise: 0 },
        { cashPaise: -1, bankPaise: 0 },
        { cashPaise: 1.5, bankPaise: 0 },
        { cashPaise: "100", bankPaise: 0 },
        { cashPaise: 1, bankPaise: 0, extra: 1 },
      ]) {
        expect((await call("PUT", cookie, body)).status, JSON.stringify(body)).toBe(400);
      }
      expect(await entries()).toHaveLength(0);
    });
  });
});
