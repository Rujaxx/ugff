import { and, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { auditLog, cashEntries, members } from "@/lib/db/schema";
import { checkFund, fundBalance } from "@/lib/fund";
import { setOpeningBalance } from "@/lib/services/cashbook";
import { recordIncome, recordTransfer } from "@/lib/services/cash-moves";
import { decideCorrection, requestCorrection } from "@/lib/services/corrections";
import type { Viewer } from "@/lib/services/dues";
import { fundPositionReport } from "@/lib/services/reports";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
// 8 Dec 2026, 10:00 IST.
const NOW = new Date("2026-12-08T04:30:00.000Z");

describe.skipIf(!testUrl)("other income and cash/bank transfers (AT-18)", () => {
  let handle: DbHandle;
  let chairman: Viewer;
  let vice_chairman: Viewer;
  let cashier: Viewer;
  let asha: Viewer;
  let phone = 0;

  const add = async (name: string, role: Viewer["role"]) => {
    const [row] = await handle.db
      .insert(members)
      .values({
        name,
        phone: `+9198693${String(++phone).padStart(5, "0")}`,
        role,
        status: "active",
        joinedOn: "2026-12-01",
      })
      .returning({ id: members.id });
    return { id: row!.id, role };
  };
  const tx = <T>(fn: (t: Tx) => Promise<T>) => handle.db.transaction(fn);
  const income = (actor: Viewer, data: Partial<Parameters<typeof recordIncome>[1]["data"]> = {}) =>
    tx((t) =>
      recordIncome(t, {
        actor,
        now: NOW,
        data: {
          kind: "interest",
          source: "Savings account",
          account: "bank",
          amountPaise: 5000,
          ...data,
        },
      }),
    );
  const move = (
    actor: Viewer,
    from: "cash" | "bank",
    to: "cash" | "bank",
    amountPaise: number,
    date?: string,
  ) => tx((t) => recordTransfer(t, { actor, now: NOW, data: { from, to, amountPaise, date } }));
  const balance = async (account: "cash" | "bank") => {
    const rows = await handle.db.select().from(cashEntries).where(eq(cashEntries.account, account));
    return rows.reduce((n, r) => n + (r.direction === "in" ? r.amountPaise : -r.amountPaise), 0);
  };
  const correct = async (id: string) => {
    const c = await tx((t) =>
      requestCorrection(t, {
        actor: cashier,
        data: { targetType: "cash_entry", targetId: id, reason: "Entered by mistake" },
      }),
    );
    return tx((t) =>
      decideCorrection(t, {
        actor: vice_chairman,
        correctionId: c.id,
        now: NOW,
        data: { decision: "approve" },
      }),
    );
  };

  beforeAll(async () => {
    handle = createDb(testUrl!);
  });

  beforeEach(async () => {
    await resetDatabase(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    chairman = await add("Olive", "chairman");
    vice_chairman = await add("Priya", "vice_chairman");
    cashier = await add("Chetan", "cashier");
    asha = await add("Asha", "member");
    await tx((t) =>
      setOpeningBalance(t, { actorId: chairman.id, cashPaise: 100000, bankPaise: 50000, now: NOW }),
    );
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  describe("income", () => {
    it("adds one 'in' entry, audits it and raises the fund", async () => {
      const { id } = await income(cashier);
      const [row] = await handle.db.select().from(cashEntries).where(eq(cashEntries.id, id));
      expect(row).toMatchObject({
        account: "bank",
        direction: "in",
        category: "income",
        amountPaise: 5000,
        entryDate: "2026-12-08",
        narration: "Interest: Savings account",
        sourceType: null,
      });
      expect(await fundBalance(handle.db)).toBe(155000);
      const [log] = await handle.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, "cashbook.income"), eq(auditLog.entityId, id)));
      expect(log).toBeTruthy();
      expect((await checkFund(handle.db)).problems).toEqual([]);
    });

    it("is open to Chairman, Vice Chairman and Cashier, not to a member", async () => {
      for (const who of [chairman, vice_chairman, cashier]) await income(who);
      await expect(income(asha)).rejects.toMatchObject({ code: "forbidden" });
    });

    it("refuses a future date, and accepts today and the past", async () => {
      await expect(income(cashier, { date: "2026-12-09" })).rejects.toMatchObject({
        code: "invalid_input",
      });
      await income(cashier, { date: "2026-12-08" });
      await income(cashier, { date: "2026-11-30" });
    });

    it("shows in the fund position as money in", async () => {
      await income(cashier, { amountPaise: 7000 });
      const report = await fundPositionReport(handle.db, { viewer: chairman });
      expect(report.categories).toContainEqual({ category: "income", netPaise: 7000 });
      expect(report.closingPaise).toBe(157000);
    });

    it("is taken back by a correction", async () => {
      const { id } = await income(cashier, { amountPaise: 9000 });
      await correct(id);
      expect(await fundBalance(handle.db)).toBe(150000);
      expect((await checkFund(handle.db)).problems).toEqual([]);
    });
  });

  describe("transfers", () => {
    it("writes two linked entries, moves money between accounts, keeps the fund", async () => {
      const { transferId, outId, inId } = await move(cashier, "cash", "bank", 40000);
      const legs = await handle.db
        .select()
        .from(cashEntries)
        .where(eq(cashEntries.sourceId, transferId));
      expect(legs).toHaveLength(2);
      expect(legs.find((l) => l.id === outId)).toMatchObject({
        account: "cash",
        direction: "out",
        category: "transfer",
        sourceType: "transfer",
        entryDate: "2026-12-08",
      });
      expect(legs.find((l) => l.id === inId)).toMatchObject({ account: "bank", direction: "in" });
      expect(await balance("cash")).toBe(60000);
      expect(await balance("bank")).toBe(90000);
      expect(await fundBalance(handle.db)).toBe(150000);
      const logs = await handle.db.select().from(auditLog).where(eq(auditLog.entityId, transferId));
      expect(logs).toHaveLength(1);
      expect((await checkFund(handle.db)).problems).toEqual([]);
    });

    it("does not count as money in or out in the fund position", async () => {
      await move(cashier, "cash", "bank", 40000);
      const report = await fundPositionReport(handle.db, { viewer: chairman });
      expect(report.inPaise).toBe(150000);
      expect(report.outPaise).toBe(0);
      expect(report.cashPaise).toBe(60000);
      expect(report.bankPaise).toBe(90000);
      expect(report.closingPaise).toBe(150000);
    });

    it("needs the source account's own balance, not the fund total", async () => {
      await expect(move(cashier, "bank", "cash", 50001)).rejects.toMatchObject({
        code: "insufficient_funds",
      });
      await move(cashier, "bank", "cash", 50000);
      expect(await balance("bank")).toBe(0);
      expect(await move(cashier, "cash", "bank", 150000)).toBeTruthy();
    });

    it("refuses a future date and a member", async () => {
      await expect(move(cashier, "cash", "bank", 100, "2026-12-09")).rejects.toMatchObject({
        code: "invalid_input",
      });
      await expect(move(asha, "cash", "bank", 100)).rejects.toMatchObject({ code: "forbidden" });
    });

    it("lets only as many parallel transfers through as the account can cover", async () => {
      const results = await Promise.allSettled([
        move(cashier, "cash", "bank", 60000),
        move(chairman, "cash", "bank", 60000),
        move(vice_chairman, "cash", "bank", 60000),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(await balance("cash")).toBe(40000);
    });

    it("is reversed through a correction, both legs together", async () => {
      const { transferId, outId } = await move(cashier, "cash", "bank", 40000);
      await correct(outId);
      const legs = await handle.db
        .select()
        .from(cashEntries)
        .where(eq(cashEntries.sourceId, transferId));
      expect(legs).toHaveLength(4);
      expect(legs.filter((l) => l.reversesEntryId)).toHaveLength(2);
      expect(await balance("cash")).toBe(100000);
      expect(await balance("bank")).toBe(50000);
      expect((await checkFund(handle.db)).problems).toEqual([]);
    });

    it("cannot be reversed once the money has moved on from the destination", async () => {
      const first = await move(cashier, "cash", "bank", 40000);
      await move(cashier, "bank", "cash", 80000);
      await expect(correct(first.outId)).rejects.toMatchObject({ code: "insufficient_funds" });
      const legs = await handle.db
        .select()
        .from(cashEntries)
        .where(eq(cashEntries.sourceId, first.transferId));
      expect(legs).toHaveLength(2);
    });
  });
});
