import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import { auditLog, cashEntries, members, notifications, periodClosings } from "@/lib/db/schema";
import { checkFund } from "@/lib/fund";
import { recordAdjustment, recordIncome, recordTransfer } from "@/lib/services/cash-moves";
import {
  confirmClosing,
  getClosing,
  listClosings,
  prepareClosing,
  submitClosing,
} from "@/lib/services/closing";
import { requestCorrection } from "@/lib/services/corrections";
import type { Viewer } from "@/lib/services/dues";
import { recordPayment } from "@/lib/services/payments";
import { updateSettings } from "@/lib/services/settings";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
// 8 Dec 2026, 10:00 IST: November is over, December is open.
const NOW = new Date("2026-12-08T04:30:00.000Z");
const NOV = "2026-11";

describe.skipIf(!testUrl)("monthly closing (AT-19)", () => {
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
        phone: `+9198694${String(++phone).padStart(5, "0")}`,
        role,
        status: "active",
        joinedOn: "2026-10-01",
      })
      .returning({ id: members.id });
    return { id: row!.id, role };
  };
  const tx = <T>(fn: (t: Tx) => Promise<T>) => handle.db.transaction(fn);

  const income = (date: string, amountPaise: number, account: "cash" | "bank" = "cash") =>
    tx((t) =>
      recordIncome(t, {
        actor: cashier,
        now: NOW,
        data: { kind: "donation", source: "Well-wisher", account, amountPaise, date },
      }),
    );
  const pay = (paidOn: string, amountPaise = 100000) =>
    tx((t) =>
      recordPayment(t, {
        actorId: cashier.id,
        now: NOW,
        data: { memberId: asha.id, amountPaise, method: "cash", paidOn },
      }),
    );
  const prepare = (actor: Viewer, cash: number, bank: number, note?: string) =>
    tx((t) =>
      prepareClosing(t, {
        actor,
        period: NOV,
        now: NOW,
        data: { countedCashPaise: cash, countedBankPaise: bank, note },
      }),
    );
  const submit = (actor: Viewer) => tx((t) => submitClosing(t, { actor, period: NOV, now: NOW }));
  const confirm = (actor: Viewer) => tx((t) => confirmClosing(t, { actor, period: NOV, now: NOW }));

  /** Books for November: opening 1,000.00 cash and 500.00 bank, then a mix of movements. */
  async function seedNovember() {
    await handle.db.insert(cashEntries).values([
      {
        account: "cash",
        direction: "in",
        amountPaise: 100000,
        category: "opening",
        entryDate: "2026-11-01",
      },
      {
        account: "bank",
        direction: "in",
        amountPaise: 50000,
        category: "opening",
        entryDate: "2026-11-01",
      },
    ]);
    await pay("2026-11-05", 100000); // cash in
    await income("2026-11-10", 20000, "bank"); // bank in
    await tx((t) =>
      recordTransfer(t, {
        actor: cashier,
        now: NOW,
        data: { from: "cash", to: "bank", amountPaise: 30000, date: "2026-11-12" },
      }),
    );
  }
  // cash: 100000 + 100000 - 30000 = 170000; bank: 50000 + 20000 + 30000 = 100000

  beforeAll(async () => {
    handle = createDb(testUrl!);
  });

  beforeEach(async () => {
    await resetDatabase(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    await seedContributionRules(handle.db);
    chairman = await add("Olive", "chairman");
    vice_chairman = await add("Priya", "vice_chairman");
    cashier = await add("Chetan", "cashier");
    asha = await add("Asha", "member");
    await tx((t) =>
      updateSettings(t, { actorId: chairman.id, changes: { requireMemberConfirmation: false } }),
    );
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("works out opening + receipts − payments = expected, per account, transfers aside", async () => {
    await seedNovember();
    const closing = await getClosing(handle.db, { viewer: cashier, period: NOV, now: NOW });
    expect(closing.status).toBe("none");
    expect(closing.ended).toBe(true);
    expect(closing.figures).toMatchObject({
      openingCashPaise: 100000,
      openingBankPaise: 50000,
      inCashPaise: 100000,
      outCashPaise: 30000,
      inBankPaise: 50000, // 20000 income + 30000 transfer in
      outBankPaise: 0,
      expectedCashPaise: 170000,
      expectedBankPaise: 100000,
      receiptsPaise: 120000, // the transfer is not a receipt
      paymentsPaise: 0,
    });
    expect(
      closing.openingPaise + closing.figures.receiptsPaise - closing.figures.paymentsPaise,
    ).toBe(closing.expectedPaise);
  });

  it("lists the months from the first entry, newest first", async () => {
    await seedNovember();
    const list = await listClosings(handle.db, { viewer: cashier, now: NOW });
    expect(list.map((p) => p.period)).toEqual(["2026-12", "2026-11"]);
    expect(list[0]).toMatchObject({ status: "none", ended: false });
    expect(list[1]).toMatchObject({ status: "none", ended: true });
  });

  it("is staff only", async () => {
    await expect(
      getClosing(handle.db, { viewer: asha, period: NOV, now: NOW }),
    ).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(prepare(asha, 1, 1)).rejects.toMatchObject({ code: "forbidden" });
  });

  it("will not prepare a month that has not ended", async () => {
    await seedNovember();
    await expect(
      tx((t) =>
        prepareClosing(t, {
          actor: cashier,
          period: "2026-12",
          now: NOW,
          data: { countedCashPaise: 0, countedBankPaise: 0 },
        }),
      ),
    ).rejects.toMatchObject({ code: "wrong_state" });
  });

  it("needs a note for a difference, and none when the count matches", async () => {
    await seedNovember();
    const draft = await prepare(cashier, 169000, 100000);
    expect(draft).toMatchObject({
      status: "draft",
      cashDifferencePaise: -1000,
      bankDifferencePaise: 0,
    });
    await expect(submit(cashier)).rejects.toMatchObject({ code: "invalid_input" });
    await prepare(cashier, 169000, 100000, "A note was misplaced");
    expect((await submit(cashier)).status).toBe("submitted");
    // A match needs no note.
    await prepare(cashier, 170000, 100000);
    expect((await submit(cashier)).status).toBe("submitted");
  });

  it("is confirmed by the Chairman or Vice Chairman, never the one who prepared it", async () => {
    await seedNovember();
    await prepare(chairman, 170000, 100000);
    await submit(chairman);
    await expect(confirm(chairman)).rejects.toMatchObject({ code: "self_approval" });
    await expect(confirm(cashier)).rejects.toMatchObject({ code: "forbidden" });
    const closed = await confirm(vice_chairman);
    expect(closed).toMatchObject({ status: "closed", reviewedBy: { id: vice_chairman.id } });
    expect(closed.closedAt).not.toBeNull();
  });

  it("tells the Chairman, Vice Chairman and Cashier when it closes, and the deciders when it is submitted", async () => {
    await seedNovember();
    await prepare(cashier, 170000, 100000);
    await submit(cashier);
    const types = async (id: string) =>
      (await handle.db.select().from(notifications).where(eq(notifications.memberId, id))).map(
        (n) => n.type,
      );
    expect(await types(chairman.id)).toContain("closing_submitted");
    expect(await types(vice_chairman.id)).toContain("closing_submitted");
    await confirm(vice_chairman);
    expect(await types(chairman.id)).toContain("closing_complete");
    expect(await types(cashier.id)).toContain("closing_complete");
  });

  it("refuses to close if the month's entries changed after it was submitted", async () => {
    await seedNovember();
    await prepare(cashier, 170000, 100000);
    await submit(cashier);
    await income("2026-11-20", 5000);
    await expect(confirm(vice_chairman)).rejects.toMatchObject({ code: "wrong_state" });
  });

  describe("once closed", () => {
    beforeEach(async () => {
      await seedNovember();
      await prepare(cashier, 170000, 100000);
      await submit(cashier);
      await confirm(vice_chairman);
    });

    it("refuses new entries dated in the month", async () => {
      await expect(pay("2026-11-20")).rejects.toMatchObject({ code: "period_closed" });
      await expect(income("2026-11-30", 100)).rejects.toMatchObject({ code: "period_closed" });
      // December is still open.
      await income("2026-12-01", 100);
    });

    it("is also refused by the database itself", async () => {
      await expect(
        handle.db.insert(cashEntries).values({
          account: "cash",
          direction: "in",
          amountPaise: 1,
          category: "adjustment",
          entryDate: "2026-11-15",
        }),
      ).rejects.toThrow();
    });

    it("refuses to correct something dated in the month, and keeps the closing as it was", async () => {
      const [payment] = await handle.db
        .execute(sql`select id from payments where paid_on = '2026-11-05'`)
        .then((r) => r.rows as { id: string }[]);
      await expect(
        tx((t) =>
          requestCorrection(t, {
            actor: cashier,
            data: { targetType: "payment", targetId: payment!.id, reason: "Wrong" },
          }),
        ),
      ).rejects.toMatchObject({ code: "period_closed" });
      await expect(
        handle.db.update(periodClosings).set({ differenceNote: "edited" }),
      ).rejects.toThrow();
      await expect(handle.db.delete(periodClosings)).rejects.toThrow();
    });

    it("is put right with an adjustment dated in the open month, with a reason", async () => {
      const { id } = await tx((t) =>
        recordAdjustment(t, {
          actor: vice_chairman,
          now: NOW,
          data: { account: "cash", direction: "out", amountPaise: 1000, reason: "Count was short" },
        }),
      );
      const [row] = await handle.db.select().from(cashEntries).where(eq(cashEntries.id, id));
      expect(row).toMatchObject({
        category: "adjustment",
        direction: "out",
        entryDate: "2026-12-08",
        narration: "Adjustment: Count was short",
      });
      await expect(
        tx((t) =>
          recordAdjustment(t, {
            actor: cashier,
            now: NOW,
            data: { account: "cash", direction: "in", amountPaise: 1, reason: "x" },
          }),
        ),
      ).rejects.toMatchObject({ code: "forbidden" });
      expect((await checkFund(handle.db)).problems).toEqual([]);
    });

    it("keeps the figures it closed with and audits each step", async () => {
      const closing = await getClosing(handle.db, { viewer: cashier, period: NOV, now: NOW });
      expect(closing.status).toBe("closed");
      expect(closing.figures.expectedCashPaise).toBe(170000);
      const actions = (await handle.db.select({ action: auditLog.action }).from(auditLog)).map(
        (r) => r.action,
      );
      expect(actions).toEqual(
        expect.arrayContaining(["closing.prepare", "closing.submit", "closing.confirm"]),
      );
    });
  });
});
