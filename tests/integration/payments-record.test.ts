import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as paymentsRoute } from "@/app/api/payments/route";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { closeDb, createDb, type DbHandle } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import {
  auditLog,
  cashEntries,
  dues,
  members,
  notifications,
  paymentAllocations,
  payments,
} from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { istDate } from "@/lib/services/dues";
import { recordPayment } from "@/lib/services/payments";
import { formatReceiptNo } from "@/lib/services/receipts";
import { updateSettings } from "@/lib/services/settings";
import type { RecordPaymentInput } from "@/lib/validation/payment.schema";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
/** 4 Dec 2026, 10:00 IST. Dues are Rs 1,000 a month: Dec 2026 to Mar 2027 are open. */
const NOW = new Date("2026-12-04T04:30:00.000Z");

it("formats receipt numbers as UGFF-YYYY-NNNN", () => {
  expect(formatReceiptNo(2026, 1)).toBe("UGFF-2026-0001");
  expect(formatReceiptNo(2027, 12345)).toBe("UGFF-2027-12345");
});

describe.skipIf(!testUrl)("record payment (AT-05)", () => {
  let handle: DbHandle;
  let ownerId: string;
  let cashier: string;
  let phoneSeq = 0;
  let refSeq = 0;

  const add = async (name: string, role = "member", status = "active") => {
    const [row] = await handle.db
      .insert(members)
      .values({ name, phone: `+9198500${String(++phoneSeq).padStart(5, "0")}`, role, status })
      .returning({ id: members.id });
    return row.id;
  };
  const setConfirmation = (on: boolean) =>
    handle.db.transaction((tx) =>
      updateSettings(tx, { actorId: ownerId, changes: { requireMemberConfirmation: on } }),
    );
  const record = (memberId: string, over: Partial<RecordPaymentInput> = {}) =>
    handle.db.transaction((tx) =>
      recordPayment(tx, {
        actorId: cashier,
        now: NOW,
        data: {
          memberId,
          amountPaise: 100000,
          method: "cash",
          paidOn: "2026-12-03",
          ...over,
        } as RecordPaymentInput,
      }),
    );
  const ref = () => `REF-${++refSeq}`;
  const dueRows = (memberId: string) =>
    handle.db.select().from(dues).where(eq(dues.memberId, memberId)).orderBy(dues.period);
  const allocsOf = (paymentId: string) =>
    handle.db.select().from(paymentAllocations).where(eq(paymentAllocations.paymentId, paymentId));
  const entriesOf = (paymentId: string) =>
    handle.db.select().from(cashEntries).where(eq(cashEntries.sourceId, paymentId));
  const fail = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return e as AppError;
    }
    throw new Error("expected an error");
  };

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    await seedContributionRules(handle.db);
    ownerId = await add("Chairman", "chairman");
    cashier = await add("Cleo Cashier", "cashier");
  });
  afterAll(async () => {
    await handle?.pool.end();
    await closeDb();
  });

  describe("confirmation ON (the default)", () => {
    it("stores it as pending and changes nothing else (AT-05)", async () => {
      const asha = await add("Asha");
      const { payment, allocations } = await record(asha);
      expect(payment.status).toBe("pending_verification");
      expect(payment.recordedBy).toBe(cashier);
      expect(payment.receiptNo).toBeNull();
      expect(payment.verifiedVia).toBeNull();
      expect(allocations).toEqual([]);
      expect(await allocsOf(payment.id)).toHaveLength(0);
      expect(await entriesOf(payment.id)).toHaveLength(0);
      // The dues exist but nothing is paid against them.
      const open = await dueRows(asha);
      expect(open.length).toBeGreaterThan(0);
    });

    it("audits it and tells the member, in the same transaction", async () => {
      const ravi = await add("Ravi");
      const { payment } = await record(ravi, { method: "upi", reference: ref() });
      const [log] = await handle.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.entityId, payment.id));
      expect(log.action).toBe("payment.record");
      expect(log.actorId).toBe(cashier);
      const notes = await handle.db
        .select()
        .from(notifications)
        .where(eq(notifications.memberId, ravi));
      expect(notes).toHaveLength(1);
      expect(notes[0].type).toBe("payment_recorded");
      expect(notes[0].params).toMatchObject({ amountPaise: 100000, method: "upi" });
      expect(notes[0].link).toBe(`/payments/${payment.id}`);
    });

    it("keeps the recorder's explicit split for verification, and refuses a bad one now", async () => {
      const mia = await add("Mia");
      const open = await dueRows(mia).then(async (rows) =>
        rows.length ? rows : (await record(mia, { amountPaise: 100 }), dueRows(mia)),
      );
      const second = open[1];
      const { payment } = await record(mia, {
        amountPaise: 50000,
        allocations: [{ dueId: second.id, amountPaise: 50000 }],
      });
      expect(payment.plannedAllocations).toEqual([{ dueId: second.id, amountPaise: 50000 }]);
      const tooMuch = await fail(
        record(mia, {
          amountPaise: 150000,
          allocations: [{ dueId: second.id, amountPaise: 150000 }],
        }),
      );
      expect(tooMuch.code).toBe("limit_exceeded");
    });
  });

  describe("confirmation OFF", () => {
    beforeAll(async () => {
      await setConfirmation(false);
    });
    afterAll(async () => {
      await setConfirmation(true);
    });

    it("verifies at once with a receipt, allocations and one cash entry", async () => {
      const nina = await add("Nina");
      const { payment, allocations } = await record(nina);
      expect(payment.status).toBe("verified");
      expect(payment.verifiedVia).toBe("auto");
      expect(payment.verifiedAt).not.toBeNull();
      expect(payment.verifiedBy).toBeNull();
      expect(payment.receiptNo).toMatch(/^UGFF-2026-\d{4}$/);

      const rows = await dueRows(nina);
      expect(allocations).toEqual([{ dueId: rows[0].id, amountPaise: 100000 }]); // oldest first
      expect(await allocsOf(payment.id)).toHaveLength(1);

      const entries = await entriesOf(payment.id);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        account: "cash",
        direction: "in",
        amountPaise: 100000,
        category: "contribution",
        sourceType: "payment",
        entryDate: "2026-12-03",
        createdBy: cashier,
      });
      const [note] = await handle.db
        .select()
        .from(notifications)
        .where(eq(notifications.memberId, nina));
      expect(note.type).toBe("payment_verified");
      expect(note.params).toMatchObject({ receiptNo: payment.receiptNo });
    });

    it("gives each payment its own receipt number, in order", async () => {
      const oli = await add("Oli");
      const a = await record(oli, { amountPaise: 10000 });
      const b = await record(oli, { amountPaise: 10000 });
      const n = (r: string | null) => Number(r!.slice(-4));
      expect(n(b.payment.receiptNo)).toBe(n(a.payment.receiptNo) + 1);
    });

    it("books UPI and bank payments to the bank account", async () => {
      const pia = await add("Pia");
      const { payment } = await record(pia, { method: "upi", reference: ref() });
      expect((await entriesOf(payment.id))[0].account).toBe("bank");
    });

    it("spreads a larger payment over the next months, up to 3 ahead", async () => {
      const quin = await add("Quin");
      const { allocations } = await record(quin, { amountPaise: 400000 });
      expect(allocations).toHaveLength(4);
      const periods = await dueRows(quin);
      expect(periods.map((d) => d.period)).toEqual(["2026-12", "2027-01", "2027-02", "2027-03"]);
      expect(allocations.map((a) => a.dueId)).toEqual(periods.map((d) => d.id));
    });

    it("refuses more than is owed up to 3 months ahead, and saves nothing (422)", async () => {
      const rhea = await add("Rhea");
      const before = await handle.db.select().from(payments);
      const e = await fail(record(rhea, { amountPaise: 400100 }));
      expect(e.code).toBe("limit_exceeded");
      expect(e.status).toBe(422);
      expect(await handle.db.select().from(payments)).toHaveLength(before.length);
    });

    it("honours an explicit split", async () => {
      const sam = await add("Sam");
      await record(sam, { amountPaise: 100 }); // makes the dues exist
      const rows = await dueRows(sam);
      const { allocations } = await record(sam, {
        amountPaise: 50000,
        allocations: [{ dueId: rows[2].id, amountPaise: 50000 }],
      });
      expect(allocations).toEqual([{ dueId: rows[2].id, amountPaise: 50000 }]);
    });
  });

  describe("rules", () => {
    it("the setting change does not touch existing rows", async () => {
      await setConfirmation(true);
      const tia = await add("Tia");
      const { payment } = await record(tia);
      await setConfirmation(false);
      await setConfirmation(true);
      const [after] = await handle.db.select().from(payments).where(eq(payments.id, payment.id));
      expect(after.status).toBe("pending_verification");
      expect(await entriesOf(payment.id)).toHaveLength(0);
    });

    it("refuses the same method and reference twice (409), but not a different method", async () => {
      const uma = await add("Uma");
      const r = ref();
      await record(uma, { method: "upi", reference: r });
      const dup = await fail(record(uma, { method: "upi", reference: r }));
      expect(dup.code).toBe("duplicate_payment");
      expect(dup.status).toBe(409);
      await record(uma, { method: "bank", reference: r });
    });

    it("lets only one of two parallel duplicates through", async () => {
      const vik = await add("Vik");
      const r = ref();
      const results = await Promise.allSettled([
        record(vik, { method: "upi", reference: r }),
        record(vik, { method: "upi", reference: r }),
      ]);
      expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      const lost = results.find((x) => x.status === "rejected") as PromiseRejectedResult;
      expect((lost.reason as AppError).code).toBe("duplicate_payment");
    });

    it("refuses a date in the future, but allows today", async () => {
      const wes = await add("Wes");
      const e = await fail(record(wes, { paidOn: "2026-12-05" }));
      expect(e.code).toBe("invalid_input");
      expect(e.field).toBe("paidOn");
      await record(wes, { paidOn: "2026-12-04" });
    });

    it("needs an existing, active member", async () => {
      const gone = await add("Gone", "member", "inactive");
      const invited = await add("Pending", "member", "invited");
      expect((await fail(record(gone))).code).toBe("wrong_state");
      expect((await fail(record(invited))).code).toBe("wrong_state");
      const e = await fail(record("00000000-0000-4000-8000-000000000000"));
      expect(e.code).toBe("not_found");
    });
  });

  describe("POST /api/payments", () => {
    const tokens: Record<string, string> = {};
    const today = istDate(new Date());
    const post = (who: string, body: unknown) =>
      paymentsRoute(
        new Request("http://localhost:3000/api/payments", {
          method: "POST",
          headers: {
            cookie: `${SESSION_COOKIE}=${tokens[who]}`,
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify(body),
        }),
      );

    it("lets the Cashier record, and refuses a member", async () => {
      const zed = await add("Zed");
      tokens.cashier = (await createSession(handle.db, cashier)).token;
      tokens.zed = (await createSession(handle.db, zed)).token;
      const ok = await post("cashier", {
        memberId: zed,
        amountPaise: 100000,
        method: "cash",
        paidOn: today,
      });
      expect(ok.status).toBe(201);
      const json = await ok.json();
      expect(json.data.payment.memberId).toBe(zed);
      expect(
        (await post("zed", { memberId: zed, amountPaise: 100000, method: "cash", paidOn: today }))
          .status,
      ).toBe(403);
    });

    it("needs a reference for UPI and bank, and rejects bad amounts", async () => {
      const zoe = await add("Zoe");
      const base = { memberId: zoe, amountPaise: 100000, paidOn: today };
      const noRef = await post("cashier", { ...base, method: "upi" });
      expect(noRef.status).toBe(400);
      expect((await noRef.json()).error.field).toBe("reference");
      expect((await post("cashier", { ...base, method: "cash", amountPaise: 0 })).status).toBe(400);
      expect((await post("cashier", { ...base, method: "cash", amountPaise: 10.5 })).status).toBe(
        400,
      );
      expect((await post("cashier", { ...base, method: "cheque" })).status).toBe(400);
    });

    it("maps a duplicate to 409 and too much money to 422", async () => {
      const abe = await add("Abe");
      const r = ref();
      const body = {
        memberId: abe,
        amountPaise: 100000,
        method: "upi",
        reference: r,
        paidOn: today,
      };
      expect((await post("cashier", body)).status).toBe(201);
      expect((await post("cashier", body)).status).toBe(409);
      const big = await post("cashier", { ...body, reference: ref(), amountPaise: 900000000 });
      expect(big.status).toBe(422);
    });
  });
});
