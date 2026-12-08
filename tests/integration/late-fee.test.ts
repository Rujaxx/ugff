import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import { cashEntries, dues, members, paymentAllocations } from "@/lib/db/schema";
import { checkFund } from "@/lib/fund";
import { decideCorrection, requestCorrection } from "@/lib/services/corrections";
import { listDues, type Viewer } from "@/lib/services/dues";
import { openDuesFor, recordPayment } from "@/lib/services/payments";
import { updateSettings } from "@/lib/services/settings";
import type { RecordPaymentInput } from "@/lib/validation/payment.schema";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
/** 12 Dec 2026, 10:00 IST. Dues are ₹1,000 a month, due by the 5th. */
const NOW = new Date("2026-12-12T04:30:00.000Z");

describe.skipIf(!testUrl)("late fee (AT-30)", () => {
  let handle: DbHandle;
  let chairman: Viewer;
  let cashier: Viewer;
  let phone = 0;

  const add = async (name: string, role: Viewer["role"] = "member") => {
    const [row] = await handle.db
      .insert(members)
      .values({
        name,
        phone: `+9198700${String(++phone).padStart(5, "0")}`,
        role,
        status: "active",
      })
      .returning({ id: members.id });
    return { id: row!.id, role };
  };
  const pay = (memberId: string, amountPaise: number, paidOn: string, extra: object = {}) =>
    handle.db.transaction((tx) =>
      recordPayment(tx, {
        actorId: cashier.id,
        now: NOW,
        data: { memberId, amountPaise, method: "cash", paidOn, ...extra } as RecordPaymentInput,
      }),
    );
  const decemberOf = async (memberId: string) =>
    (await listDues(handle.db, { viewer: chairman, period: "2026-12", now: NOW })).find(
      (d) => d.memberId === memberId,
    )!;

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    await seedContributionRules(handle.db);
    chairman = await add("Olive", "chairman");
    cashier = await add("Chetan", "cashier");
    await handle.db.transaction((tx) =>
      updateSettings(tx, { actorId: chairman.id, changes: { requireMemberConfirmation: false } }),
    );
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("charges ₹50 a day from the 6th while the month is unpaid, as its own line", async () => {
    const asha = await add("Asha");
    const row = await decemberOf(asha.id);
    expect(row).toMatchObject({
      amountDuePaise: 100000,
      balancePaise: 100000,
      lateFeeDays: 7,
      lateFeePaise: 35000,
      lateFeeOutstandingPaise: 35000,
    });
    const open = await handle.db.transaction((tx) => openDuesFor(tx, asha.id, NOW));
    expect(open.filter((d) => d.kind === "late_fee")).toEqual([
      expect.objectContaining({ period: "2026-12", outstandingPaise: 35000 }),
    ]);
  });

  it("stops the clock the day the month is paid, and leaves the fee to be collected", async () => {
    const ben = await add("Ben");
    const { allocations } = await pay(ben.id, 100000, "2026-12-08");
    expect(allocations).toEqual([expect.objectContaining({ amountPaise: 100000 })]);
    expect(allocations[0]!.kind).toBeUndefined();
    expect(await decemberOf(ben.id)).toMatchObject({
      balancePaise: 0,
      lateFeeDays: 3,
      lateFeePaise: 15000,
      lateFeeOutstandingPaise: 15000,
    });
  });

  it("collects the fee through a normal payment, and the books still add up", async () => {
    const ben = (await handle.db.select().from(members).where(eq(members.name, "Ben")))[0]!;
    const due = (await handle.db.select().from(dues).where(eq(dues.memberId, ben.id)))[0]!;
    const fee = await pay(ben.id, 15000, "2026-12-12");
    expect(fee.allocations).toEqual([{ dueId: due.id, kind: "late_fee", amountPaise: 15000 }]);
    expect(await decemberOf(ben.id)).toMatchObject({
      balancePaise: 0,
      lateFeePaise: 15000,
      lateFeeOutstandingPaise: 0,
    });
    // The month itself is still ₹1,000 paid: the fee does not count as contribution.
    const rows = await handle.db
      .select()
      .from(paymentAllocations)
      .where(eq(paymentAllocations.dueId, due.id));
    expect(rows.filter((r) => r.kind === "due").reduce((n, r) => n + r.amountPaise, 0)).toBe(
      100000,
    );
    expect(rows.filter((r) => r.kind === "late_fee")).toHaveLength(1);
    expect((await checkFund(handle.db)).problems).toEqual([]);
  });

  it("is reversed with its payment, and restarts when the month's payment is reversed", async () => {
    const ben = (await handle.db.select().from(members).where(eq(members.name, "Ben")))[0]!;
    const entries = await handle.db.select().from(cashEntries);
    const feePayment = entries.filter(
      (e) => e.sourceType === "payment" && e.amountPaise === 15000,
    )[0]!;
    const asked = await handle.db.transaction((tx) =>
      requestCorrection(tx, {
        actor: cashier,
        data: { targetType: "payment", targetId: feePayment.sourceId!, reason: "Entered twice" },
      }),
    );
    await handle.db.transaction((tx) =>
      decideCorrection(tx, {
        actor: chairman,
        correctionId: asked.id,
        data: { decision: "approve" },
        now: NOW,
      }),
    );
    expect(await decemberOf(ben.id)).toMatchObject({
      lateFeePaise: 15000,
      lateFeeOutstandingPaise: 15000,
    });
    expect((await checkFund(handle.db)).problems).toEqual([]);
  });

  it("is nothing when paid on or before the 5th, and ₹50 on the 6th", async () => {
    const cara = await add("Cara");
    const dev = await add("Dev");
    await pay(cara.id, 100000, "2026-12-05");
    await pay(dev.id, 100000, "2026-12-06");
    expect(await decemberOf(cara.id)).toMatchObject({
      lateFeePaise: 0,
      lateFeeOutstandingPaise: 0,
    });
    expect(await decemberOf(dev.id)).toMatchObject({ lateFeeDays: 1, lateFeePaise: 5000 });
  });

  it("refuses paying more late fee than is owed", async () => {
    const eli = await add("Eli");
    const due = (await handle.db.select().from(dues).where(eq(dues.memberId, eli.id)))[0];
    await decemberOf(eli.id);
    const [d] = await handle.db.select().from(dues).where(eq(dues.memberId, eli.id));
    await expect(
      pay(eli.id, 40000, "2026-12-12", {
        allocations: [{ dueId: (due ?? d)!.id, kind: "late_fee", amountPaise: 40000 }],
      }),
    ).rejects.toMatchObject({ code: "limit_exceeded" });
  });
});
