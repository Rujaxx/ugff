import { sql, TransactionRollbackError } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { exportAllTables, listTables } from "@/lib/db/export";
import { SEED_CONTRIBUTION_RULES, seedContributionRules } from "@/lib/db/seed";
import { checkFund, fundBalance } from "@/lib/fund";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;

describe.skipIf(!testUrl)("seed, export and fund check", () => {
  let handle: DbHandle;
  let memberId: string;

  const idOf = (result: { rows: unknown[] }) => (result.rows[0] as { id: string }).id;

  /** Run `fn` in a transaction that is always rolled back (cash entries cannot be deleted). */
  const inRollback = async <T>(fn: (tx: Tx) => Promise<T>): Promise<T> => {
    let result: T | undefined;
    try {
      await handle.db.transaction(async (tx) => {
        result = await fn(tx);
        tx.rollback();
      });
    } catch (error) {
      if (!(error instanceof TransactionRollbackError)) throw error;
    }
    return result as T;
  };

  const entry = (
    tx: Tx,
    f: {
      account?: string;
      direction?: string;
      amount: number;
      category?: string;
      sourceType?: string | null;
      sourceId?: string | null;
      reverses?: string | null;
    },
  ) =>
    tx.execute(
      sql`insert into cash_entries (account, direction, amount_paise, category, source_type,
                                    source_id, entry_date, created_by, reverses_entry_id)
          values (${f.account ?? "cash"}, ${f.direction ?? "in"}, ${f.amount},
                  ${f.category ?? "contribution"}, ${f.sourceType ?? null},
                  ${f.sourceId ?? null}, '2025-03-02', ${memberId}, ${f.reverses ?? null})
          returning id`,
    );

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    memberId = idOf(
      await handle.db.execute(
        sql`insert into members (name, phone) values ('M', '+919811111111') returning id`,
      ),
    );
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  describe("seed", () => {
    it("adds the two group-default rules: Rs 500 then Rs 1,000 from Oct 2024", async () => {
      expect(await seedContributionRules(handle.db)).toBe(SEED_CONTRIBUTION_RULES.length);
      const rows = await handle.db.execute(
        sql`select amount_paise, effective_from::text as effective_from, member_id
            from contribution_rules order by effective_from`,
      );
      expect(rows.rows).toEqual([
        { amount_paise: 50000, effective_from: "2000-01-01", member_id: null },
        { amount_paise: 100000, effective_from: "2024-10-01", member_id: null },
      ]);
    });

    it("is safe to run again", async () => {
      expect(await seedContributionRules(handle.db)).toBe(0);
      const count = await handle.db.execute(sql`select count(*)::int as n from contribution_rules`);
      expect(count.rows[0]).toMatchObject({ n: 2 });
    });
  });

  describe("export", () => {
    it("includes every table, found from the catalogue", async () => {
      const data = await exportAllTables(handle.db, new Date("2026-11-30T10:00:00Z"));
      const tables = await listTables(handle.db);
      // Grows with each Release 2 table; the point is that the export follows the catalogue.
      expect(tables.length).toBeGreaterThanOrEqual(19);
      expect(Object.keys(data.tables).sort()).toEqual(tables);
      expect(data.exportedAt).toBe("2026-11-30T10:00:00.000Z");
    });

    it("holds the rows and their counts, and survives JSON round-trip", async () => {
      const data = await exportAllTables(handle.db);
      expect(data.counts.members).toBe(1);
      expect(data.counts.contribution_rules).toBe(2);
      expect(data.counts.cash_entries).toBe(0);
      const copy = JSON.parse(JSON.stringify(data)) as typeof data;
      expect((copy.tables.members[0] as { phone: string }).phone).toBe("+919811111111");
      expect(copy.tables.settings.length).toBe(data.counts.settings);
    });

    it("sees one consistent snapshot and writes nothing", async () => {
      const before = await handle.db.execute(sql`select count(*)::int as n from members`);
      await exportAllTables(handle.db);
      const after = await handle.db.execute(sql`select count(*)::int as n from members`);
      expect(after.rows[0]).toEqual(before.rows[0]);
    });
  });

  describe("fund check", () => {
    it("reports zero and no drift for an empty cash book", async () => {
      expect(await checkFund(handle.db)).toEqual({
        openingPaise: 0,
        inPaise: 0,
        outPaise: 0,
        balancePaise: 0,
        cashPaise: 0,
        bankPaise: 0,
        problems: [],
      });
    });

    it("computes opening + in - out, split by account", async () => {
      const report = await inRollback(async (tx) => {
        await entry(tx, { amount: 1_000_000, category: "opening" });
        await entry(tx, { account: "bank", amount: 500_000, category: "opening" });
        await entry(tx, { amount: 100_000 });
        await entry(tx, {
          account: "bank",
          direction: "out",
          amount: 250_000,
          category: "expense",
        });
        return { report: await checkFund(tx), balance: await fundBalance(tx) };
      });
      expect(report.report).toMatchObject({
        openingPaise: 1_500_000,
        inPaise: 1_600_000,
        outPaise: 250_000,
        balancePaise: 1_350_000,
        cashPaise: 1_100_000,
        bankPaise: 250_000,
        problems: [],
      });
      expect(report.balance).toBe(1_350_000);
    });

    it("accepts opening balances that match settings", async () => {
      const report = await inRollback(async (tx) => {
        await tx.execute(
          sql`insert into settings (key, value) values ('opening_cash_paise', '1000000'::jsonb),
                                                       ('opening_bank_paise', '500000'::jsonb)`,
        );
        await entry(tx, { amount: 1_000_000, category: "opening" });
        await entry(tx, { account: "bank", amount: 500_000, category: "opening" });
        return checkFund(tx);
      });
      expect(report.problems).toEqual([]);
    });

    it("flags opening entries that disagree with settings", async () => {
      const report = await inRollback(async (tx) => {
        await tx.execute(
          sql`insert into settings (key, value) values ('opening_cash_paise', '1000000'::jsonb)`,
        );
        await entry(tx, { amount: 900_000, category: "opening" });
        return checkFund(tx);
      });
      expect(report.problems).toHaveLength(1);
      expect(report.problems[0]).toMatch(/opening_cash_paise.*1000000.*900000/);
    });

    it("flags an entry whose source row does not exist", async () => {
      const report = await inRollback(async (tx) => {
        const ghost = idOf(await tx.execute(sql`select gen_random_uuid() as id`));
        await entry(tx, { amount: 5000, sourceType: "payment", sourceId: ghost });
        return checkFund(tx);
      });
      expect(report.problems).toEqual(["1 cash entries point at a missing payment"]);
    });

    it("accepts an entry whose source row exists", async () => {
      const report = await inRollback(async (tx) => {
        const payment = idOf(
          await tx.execute(
            sql`insert into payments (member_id, amount_paise, method, paid_on, recorded_by)
                values (${memberId}, 5000, 'cash', '2025-03-02', ${memberId}) returning id`,
          ),
        );
        await entry(tx, { amount: 5000, sourceType: "payment", sourceId: payment });
        return checkFund(tx);
      });
      expect(report.problems).toEqual([]);
    });

    it("flags an unknown source type", async () => {
      const report = await inRollback(async (tx) => {
        const id = idOf(await tx.execute(sql`select gen_random_uuid() as id`));
        await entry(tx, { amount: 5000, sourceType: "magic", sourceId: id });
        return checkFund(tx);
      });
      expect(report.problems).toEqual(["1 cash entries have an unknown source type"]);
    });

    it("accepts a reversal that mirrors its original", async () => {
      const report = await inRollback(async (tx) => {
        const original = idOf(await entry(tx, { amount: 7000 }));
        await entry(tx, { direction: "out", amount: 7000, reverses: original });
        return checkFund(tx);
      });
      expect(report.problems).toEqual([]);
      expect(report.balancePaise).toBe(0);
    });

    it("flags a reversal with the wrong amount, account or direction", async () => {
      const report = await inRollback(async (tx) => {
        const a = idOf(await entry(tx, { amount: 7000 }));
        const b = idOf(await entry(tx, { amount: 7000 }));
        const c = idOf(await entry(tx, { amount: 7000 }));
        await entry(tx, { direction: "out", amount: 6000, reverses: a });
        await entry(tx, { direction: "out", account: "bank", amount: 7000, reverses: b });
        await entry(tx, { direction: "in", amount: 7000, reverses: c });
        return checkFund(tx);
      });
      expect(report.problems).toContain("3 reversing entries do not mirror the entry they reverse");
    });

    it("flags a negative fund", async () => {
      const report = await inRollback(async (tx) => {
        await entry(tx, { direction: "out", amount: 100, category: "expense" });
        return checkFund(tx);
      });
      expect(report.problems).toEqual(["the fund balance is negative (-100 paise)"]);
    });
  });
});
