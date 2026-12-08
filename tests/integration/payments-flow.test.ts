import { and, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as confirmRoute } from "@/app/api/payments/[id]/confirm/route";
import { POST as disputeRoute } from "@/app/api/payments/[id]/dispute/route";
import { POST as rejectRoute } from "@/app/api/payments/[id]/reject/route";
import { POST as verifyRoute } from "@/app/api/payments/[id]/verify/route";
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
import { getPaymentDetail } from "@/lib/services/payment-queries";
import {
  clearDispute,
  confirmPayment,
  disputePayment,
  rejectPayment,
  verifyPayment,
  type Actor,
} from "@/lib/services/payment-flow";
import { recordPayment } from "@/lib/services/payments";
import { paidByDue } from "@/lib/services/members";
import { updateSettings } from "@/lib/services/settings";
import type { RecordPaymentInput } from "@/lib/validation/payment.schema";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
/** 4 Dec 2026, 10:00 IST. Dues are Rs 1,000 a month: Dec 2026 to Mar 2027 are open. */
const NOW = new Date("2026-12-04T04:30:00.000Z");

describe.skipIf(!testUrl)("payment flow (AT-06, AT-07)", () => {
  let handle: DbHandle;
  let chairman: Actor;
  let vice_chairman: Actor;
  let cashier: Actor;
  let phoneSeq = 0;

  const add = async (name: string, role = "member") => {
    const [row] = await handle.db
      .insert(members)
      .values({
        name,
        phone: `+9198600${String(++phoneSeq).padStart(5, "0")}`,
        role,
        status: "active",
      })
      .returning({ id: members.id });
    return { id: row.id, role: role as Actor["role"] };
  };
  const tx = <T>(
    fn: (t: Parameters<Parameters<typeof handle.db.transaction>[0]>[0]) => Promise<T>,
  ) => handle.db.transaction(fn);
  const setConfirmation = (on: boolean) =>
    tx((t) =>
      updateSettings(t, { actorId: chairman.id, changes: { requireMemberConfirmation: on } }),
    );
  const record = async (
    memberId: string,
    over: Partial<RecordPaymentInput> = {},
    by: Actor = cashier,
  ) =>
    (
      await tx((t) =>
        recordPayment(t, {
          actorId: by.id,
          now: NOW,
          data: {
            memberId,
            amountPaise: 100000,
            method: "cash",
            paidOn: "2026-12-03",
            ...over,
          } as RecordPaymentInput,
        }),
      )
    ).payment;
  const confirm = (paymentId: string, actor: Actor) =>
    tx((t) => confirmPayment(t, { paymentId, actor, now: NOW }));
  const verify = (paymentId: string, actor: Actor) =>
    tx((t) => verifyPayment(t, { paymentId, actor, now: NOW }));
  const reject = (paymentId: string, actor: Actor, reason = "No such transfer") =>
    tx((t) => rejectPayment(t, { paymentId, actor, reason, now: NOW }));
  const dispute = (paymentId: string, actor: Actor, note = "I did not pay this") =>
    tx((t) => disputePayment(t, { paymentId, actor, note, now: NOW }));
  const row = async (id: string) =>
    (await handle.db.select().from(payments).where(eq(payments.id, id)))[0];
  const entriesOf = (id: string) =>
    handle.db.select().from(cashEntries).where(eq(cashEntries.sourceId, id));
  const allocsOf = (id: string) =>
    handle.db.select().from(paymentAllocations).where(eq(paymentAllocations.paymentId, id));
  const notesFor = (memberId: string, type: string) =>
    handle.db
      .select()
      .from(notifications)
      .where(and(eq(notifications.memberId, memberId), eq(notifications.type, type)));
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
    chairman = await add("Chairman", "chairman");
    vice_chairman = await add("Pres", "vice_chairman");
    cashier = await add("Cleo", "cashier");
  });
  afterAll(async () => {
    await handle?.pool.end();
    await closeDb();
  });

  describe("member confirms (AT-06)", () => {
    it("verifies, numbers the receipt, reduces the due and writes one cash entry", async () => {
      const asha = await add("Asha");
      const p = await record(asha.id);
      const { payment, allocations } = await confirm(p.id, asha);
      expect(payment.status).toBe("verified");
      expect(payment.verifiedVia).toBe("member");
      expect(payment.verifiedBy).toBe(asha.id);
      expect(payment.memberResponse).toBe("confirmed");
      expect(payment.receiptNo).toMatch(/^UGFF-2026-\d{4}$/);
      expect(allocations).toHaveLength(1);

      const paid = await paidByDue(handle.db, [allocations[0].dueId]);
      expect(paid.get(allocations[0].dueId)).toBe(100000);
      const entries = await entriesOf(p.id);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ direction: "in", account: "cash", amountPaise: 100000 });

      const [log] = await handle.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.entityId, p.id), eq(auditLog.action, "payment.confirm")));
      expect(log.actorId).toBe(asha.id);
      expect(await notesFor(cashier.id, "payment_confirmed")).not.toHaveLength(0);
    });

    it("is only for the member's own payment, and only once", async () => {
      const ben = await add("Ben");
      const other = await add("Other");
      const p = await record(ben.id);
      expect((await fail(confirm(p.id, other))).code).toBe("forbidden");
      expect((await fail(confirm(p.id, cashier))).code).toBe("forbidden");
      await confirm(p.id, ben);
      const again = await fail(confirm(p.id, ben));
      expect(again.code).toBe("wrong_state");
      expect(again.status).toBe(409);
      expect(await entriesOf(p.id)).toHaveLength(1);
    });

    it("uses the recorder's explicit split when it still fits", async () => {
      const cy = await add("Cy");
      await record(cy.id, { amountPaise: 100 }); // makes the dues exist
      const open = await handle.db
        .select()
        .from(dues)
        .where(eq(dues.memberId, cy.id))
        .orderBy(dues.period);
      const p = await record(cy.id, {
        amountPaise: 50000,
        allocations: [{ dueId: open[2].id, amountPaise: 50000 }],
      });
      const { allocations } = await confirm(p.id, cy);
      expect(allocations).toEqual([{ dueId: open[2].id, amountPaise: 50000 }]);
    });

    it("falls back to oldest first when the plan no longer fits", async () => {
      const di = await add("Di");
      await record(di.id, { amountPaise: 100 });
      const open = await handle.db
        .select()
        .from(dues)
        .where(eq(dues.memberId, di.id))
        .orderBy(dues.period);
      const planned = await record(di.id, {
        amountPaise: 100000,
        allocations: [{ dueId: open[1].id, amountPaise: 100000 }],
      });
      // Another payment fills that month first.
      const filler = await record(di.id, {
        amountPaise: 100000,
        allocations: [{ dueId: open[1].id, amountPaise: 100000 }],
      });
      await confirm(filler.id, di);
      const { allocations } = await confirm(planned.id, di);
      expect(allocations.some((a) => a.dueId === open[1].id)).toBe(false);
      expect(allocations.reduce((n, a) => n + a.amountPaise, 0)).toBe(100000);
    });
  });

  describe("Chairman or Vice Chairman verifies", () => {
    it("lets the Chairman verify, and tells the member and the recorder", async () => {
      const eli = await add("Eli");
      const p = await record(eli.id);
      const { payment } = await verify(p.id, chairman);
      expect(payment).toMatchObject({
        status: "verified",
        verifiedVia: "staff",
        verifiedBy: chairman.id,
      });
      expect(payment.receiptNo).not.toBeNull();
      expect(await entriesOf(p.id)).toHaveLength(1);
      expect(await notesFor(eli.id, "payment_verified")).toHaveLength(1);
      expect(await notesFor(cashier.id, "payment_verified")).not.toHaveLength(0);
    });

    it("refuses the Cashier and a plain member (403)", async () => {
      const fay = await add("Fay");
      const p = await record(fay.id);
      expect((await fail(verify(p.id, cashier))).code).toBe("forbidden");
      expect((await fail(verify(p.id, fay))).code).toBe("forbidden");
      expect((await row(p.id)).status).toBe("pending_verification");
    });

    it("refuses verifying your own entry while confirmation is ON (ROLE-04), allows it when OFF", async () => {
      const gus = await add("Gus");
      const p = await record(gus.id, {}, vice_chairman);
      const e = await fail(verify(p.id, vice_chairman));
      expect(e.code).toBe("self_approval");
      expect(e.status).toBe(422);
      expect((await row(p.id)).status).toBe("pending_verification");
      // The Chairman may.
      await verify(p.id, chairman);

      const hal = await add("Hal");
      const q = await record(hal.id, {}, vice_chairman);
      await setConfirmation(false);
      try {
        await verify(q.id, vice_chairman);
      } finally {
        await setConfirmation(true);
      }
      expect((await row(q.id)).status).toBe("verified");
    });

    it("cannot verify twice or after a rejection (409)", async () => {
      const ian = await add("Ian");
      const p = await record(ian.id);
      await verify(p.id, chairman);
      expect((await fail(verify(p.id, vice_chairman))).code).toBe("wrong_state");
      const q = await record(ian.id);
      await reject(q.id, chairman);
      expect((await fail(verify(q.id, chairman))).code).toBe("wrong_state");
    });

    it("does not blow the due when two payments of one member are verified at once", async () => {
      const jo = await add("Jo");
      const a = await record(jo.id);
      const b = await record(jo.id);
      const results = await Promise.allSettled([
        verify(a.id, chairman),
        verify(b.id, vice_chairman),
      ]);
      expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
      const dueIds = [...(await allocsOf(a.id)), ...(await allocsOf(b.id))].map((x) => x.dueId);
      expect(new Set(dueIds).size).toBe(2); // two different months, not the same one twice
    });
  });

  describe("two decisions at the same moment (AT-07)", () => {
    it("two parallel verifies make exactly one cash entry; the loser gets 409", async () => {
      const kai = await add("Kai");
      const p = await record(kai.id);
      const results = await Promise.allSettled([
        verify(p.id, chairman),
        verify(p.id, vice_chairman),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect((lost.reason as AppError).code).toBe("wrong_state");
      expect((lost.reason as AppError).status).toBe(409);
      expect(await entriesOf(p.id)).toHaveLength(1);
      expect(await allocsOf(p.id)).toHaveLength(1);
    });

    it("a confirm racing a verify, or a reject, also decides once", async () => {
      const lia = await add("Lia");
      const p = await record(lia.id);
      const r1 = await Promise.allSettled([confirm(p.id, lia), verify(p.id, chairman)]);
      expect(r1.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(await entriesOf(p.id)).toHaveLength(1);

      const q = await record(lia.id);
      const r2 = await Promise.allSettled([reject(q.id, chairman), verify(q.id, vice_chairman)]);
      expect(r2.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const status = (await row(q.id)).status;
      expect(await entriesOf(q.id)).toHaveLength(status === "verified" ? 1 : 0);
    });
  });

  describe("reject", () => {
    it("rejects with a reason, changes no money, and tells the member and the recorder", async () => {
      const max = await add("Max");
      const p = await record(max.id);
      const { payment } = await reject(p.id, vice_chairman, "Wrong amount");
      expect(payment.status).toBe("rejected");
      expect(payment.receiptNo).toBeNull();
      expect(await allocsOf(p.id)).toHaveLength(0);
      expect(await entriesOf(p.id)).toHaveLength(0);
      const [note] = await notesFor(max.id, "payment_rejected");
      expect(note.params).toMatchObject({ reason: "Wrong amount" });
      expect(await notesFor(cashier.id, "payment_rejected")).not.toHaveLength(0);
      const [log] = await handle.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.entityId, p.id), eq(auditLog.action, "payment.reject")));
      expect(log.after).toMatchObject({ reason: "Wrong amount" });
    });

    it("is for the Chairman and Vice Chairman only", async () => {
      const nia = await add("Nia");
      const p = await record(nia.id);
      expect((await fail(reject(p.id, cashier))).code).toBe("forbidden");
      expect((await fail(reject(p.id, nia))).code).toBe("forbidden");
    });
  });

  describe("dispute", () => {
    it("flags a pending payment and tells the Chairman, Vice Chairman and recorder", async () => {
      const oz = await add("Oz");
      const p = await record(oz.id);
      const { payment } = await dispute(p.id, oz, "Never paid this");
      expect(payment).toMatchObject({
        status: "pending_verification",
        memberResponse: "disputed",
        disputeNote: "Never paid this",
      });
      for (const who of [chairman, vice_chairman, cashier]) {
        expect(await notesFor(who.id, "payment_disputed")).not.toHaveLength(0);
      }
      expect(await notesFor(oz.id, "payment_disputed")).toHaveLength(0);
    });

    it("flags a verified payment but it stays counted", async () => {
      const pam = await add("Pam");
      const p = await record(pam.id);
      const { allocations } = await confirm(p.id, pam);
      const { payment } = await dispute(p.id, pam, "Amount looks wrong");
      expect(payment.status).toBe("verified");
      expect(payment.memberResponse).toBe("disputed");
      expect((await paidByDue(handle.db, [allocations[0].dueId])).get(allocations[0].dueId)).toBe(
        100000,
      );
      expect(await entriesOf(p.id)).toHaveLength(1);
    });

    it("is only for your own payment, once, and not after a rejection", async () => {
      const raj = await add("Raj");
      const other = await add("Someone");
      const p = await record(raj.id);
      expect((await fail(dispute(p.id, other))).code).toBe("forbidden");
      expect((await fail(dispute(p.id, chairman))).code).toBe("forbidden");
      await dispute(p.id, raj);
      expect((await fail(dispute(p.id, raj))).code).toBe("wrong_state");
      const q = await record(raj.id);
      await reject(q.id, chairman);
      expect((await fail(dispute(q.id, raj))).code).toBe("wrong_state");
    });

    it("an unknown payment is 404", async () => {
      const e = await fail(dispute("00000000-0000-4000-8000-000000000000", chairman));
      expect(e.code).toBe("not_found");
    });
  });

  describe("clearing a dispute", () => {
    const clear = (paymentId: string, actor: Actor, note = "Checked the bank statement") =>
      tx((t) => clearDispute(t, { paymentId, actor, note, now: NOW }));

    it("keeps the money counted, tells the member, audits it, and allows a new dispute", async () => {
      const una = await add("Una");
      const p = await record(una.id);
      await confirm(p.id, una);
      await dispute(p.id, una);
      await clear(p.id, vice_chairman);

      expect(await row(p.id)).toMatchObject({
        status: "verified",
        memberResponse: "confirmed",
        disputeNote: null,
      });
      expect(await entriesOf(p.id)).toHaveLength(1);
      expect(await notesFor(una.id, "payment_dispute_cleared")).toHaveLength(1);
      const entries = await handle.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.entityId, p.id), eq(auditLog.action, "payment.clear_dispute")));
      expect(entries[0]!.after).toMatchObject({ note: "Checked the bank statement" });

      const detail = await getPaymentDetail(handle.db, una, p.id);
      expect(detail.disputeCleared).toMatchObject({ by: "Pres" });
      await dispute(p.id, una, "Still wrong");
      expect((await getPaymentDetail(handle.db, una, p.id)).disputeCleared).toBeNull();
    });

    it("needs a verified, disputed payment and a decider who did not record it", async () => {
      const vic = await add("Vic");
      const pending = await record(vic.id);
      await dispute(pending.id, vic);
      expect((await fail(clear(pending.id, chairman))).code).toBe("wrong_state");

      const own = await record(vic.id, {}, vice_chairman);
      await verify(own.id, chairman);
      await dispute(own.id, vic);
      expect((await fail(clear(own.id, cashier))).code).toBe("forbidden");
      expect((await fail(clear(own.id, vice_chairman))).code).toBe("self_approval");
      await clear(own.id, chairman);
      expect((await fail(clear(own.id, chairman))).code).toBe("wrong_state");
    });

    it("a rejected payment carries its reason", async () => {
      const wes = await add("Wes");
      const p = await record(wes.id);
      await reject(p.id, chairman, "Wrong amount");
      expect((await getPaymentDetail(handle.db, wes, p.id)).rejectReason).toBe("Wrong amount");
    });
  });

  describe("over HTTP", () => {
    const tokens: Record<string, string> = {};
    const call = (route: typeof verifyRoute, who: string, id: string, body?: unknown) =>
      route(
        new Request(`http://localhost:3000/api/payments/${id}/x`, {
          method: "POST",
          headers: {
            cookie: `${SESSION_COOKIE}=${tokens[who]}`,
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify(body ?? {}),
        }),
        { params: Promise.resolve({ id }) },
      );

    it("confirm, dispute, verify and reject work for the right people", async () => {
      const tom = await add("Tom");
      tokens.tom = (await createSession(handle.db, tom.id)).token;
      tokens.chairman = (await createSession(handle.db, chairman.id)).token;
      tokens.cashier = (await createSession(handle.db, cashier.id)).token;

      const a = await record(tom.id);
      expect((await call(confirmRoute, "tom", a.id)).status).toBe(200);
      expect((await call(disputeRoute, "tom", a.id, {})).status).toBe(400); // note needed
      expect((await call(disputeRoute, "tom", a.id, { note: "Hmm" })).status).toBe(200);

      const b = await record(tom.id);
      expect((await call(verifyRoute, "cashier", b.id)).status).toBe(403);
      expect((await call(verifyRoute, "chairman", b.id)).status).toBe(200);
      expect((await call(verifyRoute, "chairman", b.id)).status).toBe(409);

      const c = await record(tom.id);
      expect((await call(rejectRoute, "chairman", c.id, {})).status).toBe(400); // reason needed
      expect((await call(rejectRoute, "chairman", c.id, { reason: "Duplicate" })).status).toBe(200);
      expect((await call(verifyRoute, "chairman", "nope")).status).toBe(400);
    });
  });
});
