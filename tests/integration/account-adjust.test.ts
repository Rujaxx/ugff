import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import {
  auditLog,
  cashEntries,
  memberAdjustments,
  members,
  notifications,
  payments,
} from "@/lib/db/schema";
import { checkFund } from "@/lib/fund";
import { listDues, type Viewer } from "@/lib/services/dues";
import { adjustAccount, listAdjustments } from "@/lib/services/member-account";
import { amendPayment, deletePayment } from "@/lib/services/payment-amend";
import { recordPayment } from "@/lib/services/payments";
import { getPaymentDetail } from "@/lib/services/payment-queries";
import { setOpeningBalance } from "@/lib/services/cashbook";
import { updateSettings } from "@/lib/services/settings";
import type { RecordPaymentInput } from "@/lib/validation/payment.schema";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-04T04:30:00.000Z");

describe.skipIf(!testUrl)("account adjustments and payment edits (AT-31)", () => {
  let handle: DbHandle;
  let chairman: Viewer;
  let vice: Viewer;
  let cashier: Viewer;
  let asha: Viewer;
  let phone = 0;

  const add = async (name: string, role: Viewer["role"]) => {
    const [row] = await handle.db
      .insert(members)
      .values({
        name,
        phone: `+9198710${String(++phone).padStart(5, "0")}`,
        role,
        status: "active",
      })
      .returning({ id: members.id });
    return { id: row!.id, role };
  };
  const pay = (over: Partial<RecordPaymentInput> = {}) =>
    handle.db.transaction((t) =>
      recordPayment(t, {
        actorId: cashier.id,
        now: NOW,
        data: {
          memberId: asha.id,
          amountPaise: 100000,
          method: "cash",
          paidOn: "2026-12-03",
          ...over,
        } as RecordPaymentInput,
      }),
    );
  const balance = async () => (await checkFund(handle.db)).balancePaise;
  const december = async () =>
    (await listDues(handle.db, { viewer: chairman, period: "2026-12", now: NOW })).find(
      (d) => d.memberId === asha.id,
    )!;

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    await seedContributionRules(handle.db);
    chairman = await add("Olive", "chairman");
    vice = await add("Vikram", "vice_chairman");
    cashier = await add("Chetan", "cashier");
    asha = await add("Asha", "member");
    await handle.db.transaction((t) =>
      updateSettings(t, { actorId: chairman.id, changes: { requireMemberConfirmation: false } }),
    );
    await handle.db.transaction((t) =>
      setOpeningBalance(t, { actorId: chairman.id, cashPaise: 1_000_000, bankPaise: 0 }),
    );
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  describe("account adjustments", () => {
    it("adds to a member's account: one cash entry in, audited, told, listed", async () => {
      const before = await balance();
      const row = await handle.db.transaction((t) =>
        adjustAccount(t, {
          actor: chairman,
          memberId: asha.id,
          data: {
            direction: "credit",
            amountPaise: 50000,
            account: "cash",
            reason: "Cash handed in",
          },
          now: NOW,
        }),
      );
      expect(row).toMatchObject({ direction: "credit", amountPaise: 50000 });
      const [entry] = await handle.db
        .select()
        .from(cashEntries)
        .where(eq(cashEntries.id, row.cashEntryId));
      expect(entry).toMatchObject({
        direction: "in",
        category: "adjustment",
        sourceType: "member_adjustment",
        sourceId: row.id,
      });
      expect(await balance()).toBe(before + 50000);
      const told = await handle.db
        .select()
        .from(notifications)
        .where(eq(notifications.memberId, asha.id));
      expect(told.map((n) => n.type)).toContain("account_credited");
      const log = await handle.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "account.credit"));
      expect(log).toHaveLength(1);
      const listed = await listAdjustments(handle.db, { viewer: asha, memberId: asha.id });
      expect(listed.map((a) => a.id)).toEqual([row.id]);
      expect((await checkFund(handle.db)).problems).toEqual([]);
    });

    it("deducts, and refuses more than the fund holds", async () => {
      const before = await balance();
      await handle.db.transaction((t) =>
        adjustAccount(t, {
          actor: vice,
          memberId: asha.id,
          data: {
            direction: "debit",
            amountPaise: 20000,
            account: "cash",
            reason: "Charged twice",
          },
          now: NOW,
        }),
      );
      expect(await balance()).toBe(before - 20000);
      await expect(
        handle.db.transaction((t) =>
          adjustAccount(t, {
            actor: chairman,
            memberId: asha.id,
            data: {
              direction: "debit",
              amountPaise: before + 1,
              account: "cash",
              reason: "Too much",
            },
            now: NOW,
          }),
        ),
      ).rejects.toMatchObject({ code: "insufficient_funds" });
    });

    it("is for the Chairman and Vice Chairman, and rows cannot be changed or removed", async () => {
      for (const actor of [cashier, asha]) {
        await expect(
          handle.db.transaction((t) =>
            adjustAccount(t, {
              actor,
              memberId: asha.id,
              data: { direction: "credit", amountPaise: 100, account: "cash", reason: "x" },
            }),
          ),
        ).rejects.toMatchObject({ code: "forbidden" });
      }
      await expect(handle.db.update(memberAdjustments).set({ reason: "edited" })).rejects.toThrow();
      await expect(handle.db.delete(memberAdjustments)).rejects.toThrow();
      await expect(
        listAdjustments(handle.db, { viewer: cashier, memberId: cashier.id }),
      ).resolves.toEqual([]);
    });
  });

  describe("payment edit, adjust and delete", () => {
    it("edits a payment: the old one is reversed, a linked new one replaces it, history stays", async () => {
      const start = await balance();
      const { payment } = await pay({ method: "upi", reference: "UPI-1" });
      expect(await balance()).toBe(start + 100000);
      const { replaced, payment: fresh } = await handle.db.transaction((t) =>
        amendPayment(t, {
          actor: chairman,
          paymentId: payment.id,
          data: { amountPaise: 80000, reason: "Member paid 800, not 1,000" },
          now: NOW,
        }),
      );
      expect(replaced.status).toBe("reversed");
      expect(fresh).toMatchObject({
        status: "verified",
        amountPaise: 80000,
        method: "upi",
        reference: "UPI-1",
        replacesPaymentId: payment.id,
        verifiedVia: "staff",
      });
      expect(await balance()).toBe(start + 80000);
      expect(await december()).toMatchObject({ paidPaise: 80000, balancePaise: 20000 });
      // Nothing was removed: the original, its reversal and the replacement are all there.
      const rows = await handle.db.select().from(payments).where(eq(payments.memberId, asha.id));
      expect(rows.map((r) => r.status).sort()).toEqual(["reversed", "reversed", "verified"]);
      const detail = await getPaymentDetail(handle.db, chairman, payment.id);
      expect(detail).toMatchObject({ replacedById: fresh.id });
      expect((await getPaymentDetail(handle.db, chairman, fresh.id)).replacesPaymentId).toBe(
        payment.id,
      );
      const log = await handle.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "payment.amend"));
      expect(log[0]!.after).toMatchObject({
        replacedBy: fresh.id,
        reason: "Member paid 800, not 1,000",
      });
      expect((await checkFund(handle.db)).problems).toEqual([]);
    });

    it("deletes a payment: it drops out of the totals and stays in the history", async () => {
      const start = await balance();
      const { payment } = await pay({ amountPaise: 30000, paidOn: "2026-12-04" });
      const done = await handle.db.transaction((t) =>
        deletePayment(t, {
          actor: chairman,
          paymentId: payment.id,
          data: { reason: "Recorded for the wrong member" },
          now: NOW,
        }),
      );
      expect(done.status).toBe("reversed");
      expect(await balance()).toBe(start);
      const [row] = await handle.db.select().from(payments).where(eq(payments.id, payment.id));
      expect(row).toBeDefined();
      const log = await handle.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "payment.delete"));
      expect(log[0]!.after).toMatchObject({ reason: "Recorded for the wrong member" });
      await expect(
        handle.db.transaction((t) =>
          deletePayment(t, {
            actor: chairman,
            paymentId: payment.id,
            data: { reason: "again" },
            now: NOW,
          }),
        ),
      ).rejects.toMatchObject({ code: "wrong_state" });
      expect((await checkFund(handle.db)).problems).toEqual([]);
    });

    it("is not for the Cashier, and not for a payment still waiting", async () => {
      const { payment } = await pay({ amountPaise: 10000 });
      await expect(
        handle.db.transaction((t) =>
          deletePayment(t, {
            actor: cashier,
            paymentId: payment.id,
            data: { reason: "x" },
            now: NOW,
          }),
        ),
      ).rejects.toMatchObject({ code: "forbidden" });
      await handle.db.transaction((t) =>
        updateSettings(t, { actorId: chairman.id, changes: { requireMemberConfirmation: true } }),
      );
      const { payment: waiting } = await pay({ amountPaise: 10000 });
      expect(waiting.status).toBe("pending_verification");
      await expect(
        handle.db.transaction((t) =>
          amendPayment(t, {
            actor: chairman,
            paymentId: waiting.id,
            data: { amountPaise: 5000, reason: "x" },
            now: NOW,
          }),
        ),
      ).rejects.toMatchObject({ code: "wrong_state" });
    });
  });
});
