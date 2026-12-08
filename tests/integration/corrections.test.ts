import { and, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import {
  auditLog,
  cashEntries,
  loanRepayments,
  members,
  notifications,
  paymentAllocations,
  payments,
} from "@/lib/db/schema";
import { fileChargeOf } from "@/lib/loan-fee";
import { equalSplit } from "@/lib/loan-schedule";
import { checkFund, fundBalance } from "@/lib/fund";
import { getOpeningBalance, setOpeningBalance } from "@/lib/services/cashbook";
import {
  decideCorrection,
  getCorrection,
  listCorrections,
  requestCorrection,
} from "@/lib/services/corrections";
import { listDues, type Viewer } from "@/lib/services/dues";
import {
  decideExpense,
  getExpense,
  listExpenses,
  payExpense,
  submitExpense,
} from "@/lib/services/expenses";
import { recordRepayment } from "@/lib/services/loan-repayments";
import { decideLoan, disburseLoan, getLoanDetail, requestLoan } from "@/lib/services/loans";
import { recordPayment } from "@/lib/services/payments";
import { updateSettings } from "@/lib/services/settings";
import type { CorrectionTarget } from "@/lib/validation/correction.schema";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-08T04:30:00.000Z");
const OPENING = 1_000_000;

describe.skipIf(!testUrl)("corrections (AT-11)", () => {
  let handle: DbHandle;
  let chairman: Viewer;
  let vice_chairman: Viewer;
  let cashier: Viewer;
  let asha: Viewer;
  let ben: Viewer;
  let phone = 0;

  const add = async (name: string, role: Viewer["role"]) => {
    const [row] = await handle.db
      .insert(members)
      .values({
        name,
        phone: `+9198692${String(++phone).padStart(5, "0")}`,
        role,
        status: "active",
        joinedOn: "2026-12-01",
      })
      .returning({ id: members.id });
    return { id: row!.id, role };
  };
  const tx = <T>(fn: (t: Tx) => Promise<T>) => handle.db.transaction(fn);

  const pay = async (member: Viewer, amountPaise = 100000, reference?: string) =>
    (
      await tx((t) =>
        recordPayment(t, {
          actorId: cashier.id,
          now: NOW,
          data: {
            memberId: member.id,
            amountPaise,
            method: reference ? "upi" : "cash",
            reference,
            paidOn: "2026-12-08",
          },
        }),
      )
    ).payment.id;

  const loanFor = async (who: Viewer, amount: number) => {
    const { id } = await tx((t) =>
      requestLoan(t, {
        actor: who,
        data: { requestedPaise: amount, purpose: "Repairs", installmentsRequested: 2 },
      }),
    );
    const approver = who.role === "vice_chairman" ? chairman : vice_chairman;
    await tx((t) =>
      decideLoan(t, {
        actor: approver,
        loanId: id,
        now: NOW,
        data: {
          decision: "approve",
          approvedPaise: amount,
          installments: equalSplit(amount - fileChargeOf(amount), 2, "2027-01-05"),
        },
      }),
    );
    await tx((t) =>
      disburseLoan(t, {
        actor: cashier,
        loanId: id,
        now: NOW,
        data: { method: "cash", disbursedOn: "2026-12-08" },
      }),
    );
    return id;
  };

  const repay = async (loanId: string, amountPaise: number) =>
    (
      await tx((t) =>
        recordRepayment(t, {
          actor: cashier,
          loanId,
          now: NOW,
          data: { amountPaise, method: "cash", paidOn: "2026-12-08" },
        }),
      )
    ).repayment.id;

  const spend = async (who: Viewer, amountPaise: number) => {
    const { id } = await tx((t) =>
      submitExpense(t, { actor: who, data: { category: "Meeting", amountPaise, purpose: "Tea" } }),
    );
    const approver = who.role === "vice_chairman" ? chairman : vice_chairman;
    await tx((t) =>
      decideExpense(t, { actor: approver, expenseId: id, now: NOW, data: { decision: "approve" } }),
    );
    await tx((t) =>
      payExpense(t, {
        actor: cashier,
        expenseId: id,
        now: NOW,
        data: { method: "cash", paidOn: "2026-12-08" },
      }),
    );
    return id;
  };

  const ask = (actor: Viewer, targetType: CorrectionTarget, targetId: string) =>
    tx((t) =>
      requestCorrection(t, { actor, data: { targetType, targetId, reason: "Wrong amount" } }),
    );
  const approve = (actor: Viewer, correctionId: string) =>
    tx((t) =>
      decideCorrection(t, { actor, correctionId, now: NOW, data: { decision: "approve" } }),
    );

  /** The cash book lines of one record, oldest first. */
  const linesOf = (sourceId: string) =>
    handle.db.select().from(cashEntries).where(eq(cashEntries.sourceId, sourceId));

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
    ben = await add("Ben", "member");
    await tx((t) =>
      updateSettings(t, { actorId: chairman.id, changes: { requireMemberConfirmation: false } }),
    );
    await tx((t) =>
      setOpeningBalance(t, { actorId: chairman.id, cashPaise: OPENING, bankPaise: 0, now: NOW }),
    );
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("reverses a payment: new rows, original amounts unchanged, dues owed again", async () => {
    const id = await pay(asha);
    const paidDues = async () =>
      (await listDues(handle.db, { viewer: asha, now: NOW })).reduce((n, d) => n + d.paidPaise, 0);
    expect(await paidDues()).toBe(100000);

    const correction = await ask(cashier, "payment", id);
    expect(await fundBalance(handle.db)).toBe(OPENING + 100000);
    await approve(vice_chairman, correction.id);

    const [original] = await handle.db.select().from(payments).where(eq(payments.id, id));
    expect(original).toMatchObject({ status: "reversed", amountPaise: 100000 });
    const [reversal] = await handle.db
      .select()
      .from(payments)
      .where(eq(payments.reversesPaymentId, id));
    expect(reversal).toMatchObject({
      status: "reversed",
      amountPaise: 100000,
      memberId: asha.id,
      reference: null,
      receiptNo: null,
    });
    const lines = await linesOf(id);
    expect(lines).toHaveLength(2);
    const first = lines.find((l) => !l.reversesEntryId)!;
    expect(lines.find((l) => l.reversesEntryId)).toMatchObject({
      reversesEntryId: first.id,
      direction: "out",
      amountPaise: 100000,
      account: first.account,
      category: "contribution",
    });
    expect(await paidDues()).toBe(0);
    // The allocation rows stay, marked reversed by this correction.
    const kept = await handle.db
      .select()
      .from(paymentAllocations)
      .where(eq(paymentAllocations.paymentId, id));
    expect(kept.length).toBeGreaterThan(0);
    for (const row of kept) {
      expect(row.reversedAt).not.toBeNull();
      expect(row.reversedByCorrectionId).not.toBeNull();
    }
    // What was applied stays readable in the audit log.
    const [log] = await handle.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "payment.reverse"), eq(auditLog.entityId, id)));
    expect(JSON.stringify(log!.before)).toContain("allocations");
    expect(await fundBalance(handle.db)).toBe(OPENING);
    expect((await checkFund(handle.db)).problems).toEqual([]);

    // The right entry is then recorded as a normal new one, on the same month.
    await pay(asha, 50000);
    expect(await paidDues()).toBe(50000);
  });

  it("only reverses a verified entry, once, with one request waiting at a time", async () => {
    await tx((t) =>
      updateSettings(t, { actorId: chairman.id, changes: { requireMemberConfirmation: true } }),
    );
    const pending = await pay(asha);
    await expect(ask(cashier, "payment", pending)).rejects.toMatchObject({ code: "wrong_state" });
    await tx((t) =>
      updateSettings(t, { actorId: chairman.id, changes: { requireMemberConfirmation: false } }),
    );
    const id = await pay(ben);
    const correction = await ask(cashier, "payment", id);
    await expect(ask(cashier, "payment", id)).rejects.toMatchObject({ code: "wrong_state" });
    const both = await Promise.allSettled([
      approve(vice_chairman, correction.id),
      approve(vice_chairman, correction.id),
    ]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await linesOf(id)).toHaveLength(2);
    await expect(ask(cashier, "payment", id)).rejects.toMatchObject({ code: "wrong_state" });
    const [reversal] = await handle.db
      .select()
      .from(payments)
      .where(eq(payments.reversesPaymentId, id));
    await expect(ask(cashier, "payment", reversal!.id)).rejects.toMatchObject({
      code: "wrong_state",
    });
    await expect(ask(cashier, "payment", crypto.randomUUID())).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("is asked by staff and decided by the Vice Chairman, who cannot decide their own", async () => {
    const id = await pay(asha);
    await expect(ask(asha, "payment", id)).rejects.toMatchObject({ code: "forbidden" });
    const mine = await ask(cashier, "payment", id);
    await expect(approve(cashier, mine.id)).rejects.toMatchObject({ code: "forbidden" });
    expect((await getCorrection(handle.db, vice_chairman, mine.id)).viewer.canDecide).toBe(true);
    expect((await getCorrection(handle.db, chairman, mine.id)).viewer.canDecide).toBe(true);
    const rejected = await tx((t) =>
      decideCorrection(t, {
        actor: vice_chairman,
        correctionId: mine.id,
        data: { decision: "reject", note: "It is right" },
      }),
    );
    expect(rejected).toMatchObject({ status: "rejected", decisionNote: "It is right" });
    expect(await linesOf(id)).toHaveLength(1);

    // The Vice Chairman's own entry goes to the Chairman, and so does one the Vice Chairman asked about.
    const theirs = await ask(cashier, "payment", await pay(vice_chairman));
    await expect(approve(vice_chairman, theirs.id)).rejects.toMatchObject({ code: "forbidden" });
    expect((await approve(chairman, theirs.id)).status).toBe("approved");
    const started = await ask(vice_chairman, "payment", id);
    await expect(approve(vice_chairman, started.id)).rejects.toMatchObject({ code: "forbidden" });
    expect((await approve(chairman, started.id)).status).toBe("approved");
    // The Chairman can always decide, even a correction they asked for themself.
    const own = await ask(chairman, "payment", await pay(vice_chairman, 5000));
    expect((await approve(chairman, own.id)).status).toBe("approved");
    const ofChairman = await ask(vice_chairman, "payment", await pay(chairman, 5000));
    expect((await approve(chairman, ofChairman.id)).status).toBe("approved");
  });

  it("tells the approver, then the Cashier and the member", async () => {
    const id = await pay(asha);
    const typesOf = async (who: Viewer) =>
      (
        await handle.db
          .select({ type: notifications.type })
          .from(notifications)
          .where(eq(notifications.memberId, who.id))
      ).map((n) => n.type);
    const correction = await ask(cashier, "payment", id);
    expect(await typesOf(vice_chairman)).toContain("correction_requested");
    await approve(vice_chairman, correction.id);
    expect(await typesOf(cashier)).toContain("correction_approved");
    expect(await typesOf(asha)).toContain("correction_approved");
    expect(await typesOf(ben)).toEqual([]);
  });

  it("reverses a repayment and reopens the loan it had closed", async () => {
    const loanId = await loanFor(asha, 200000);
    await repay(loanId, 95000);
    const last = await repay(loanId, 95000);
    expect((await getLoanDetail(handle.db, asha, loanId)).status).toBe("closed");
    await approve(vice_chairman, (await ask(cashier, "loan_repayment", last)).id);

    const loan = await getLoanDetail(handle.db, asha, loanId);
    expect(loan).toMatchObject({ status: "disbursed", outstandingPaise: 95000 });
    const [original] = await handle.db
      .select()
      .from(loanRepayments)
      .where(eq(loanRepayments.id, last));
    expect(original).toMatchObject({ status: "reversed", amountPaise: 95000 });
    expect(
      await handle.db
        .select()
        .from(loanRepayments)
        .where(eq(loanRepayments.reversesRepaymentId, last)),
    ).toHaveLength(1);
    expect(await fundBalance(handle.db)).toBe(OPENING - 95000);
    expect((await checkFund(handle.db)).problems).toEqual([]);
  });

  it("does not reopen a loan while the member has another one running", async () => {
    const loanId = await loanFor(asha, 100000);
    const only = await repay(loanId, 95000);
    await tx((t) =>
      requestLoan(t, {
        actor: asha,
        data: { requestedPaise: 5000, purpose: "More", installmentsRequested: 1 },
      }),
    );
    const correction = await ask(cashier, "loan_repayment", only);
    await expect(approve(vice_chairman, correction.id)).rejects.toMatchObject({
      code: "loan_active_exists",
    });
    expect(await linesOf(only)).toHaveLength(1);
    expect((await getCorrection(handle.db, cashier, correction.id)).status).toBe("requested");
  });

  it("reverses a paid expense, which then shows as reversed", async () => {
    const id = await spend(cashier, 30000);
    await approve(vice_chairman, (await ask(cashier, "expense", id)).id);
    expect((await getExpense(handle.db, cashier, id)).status).toBe("reversed");
    const list = await listExpenses(handle.db, { viewer: cashier });
    expect(list[0]).toMatchObject({ status: "reversed", amountPaise: 30000 });
    expect(await listExpenses(handle.db, { viewer: cashier, status: "paid" })).toHaveLength(0);
    expect(await linesOf(id)).toHaveLength(2);
    expect(await fundBalance(handle.db)).toBe(OPENING);
    await expect(ask(cashier, "expense", id)).rejects.toMatchObject({ code: "wrong_state" });
  });

  it("reverses a payout as a cash entry, and the loan waits to be paid out again", async () => {
    const loanId = await loanFor(asha, 200000);
    const [line] = await linesOf(loanId);
    const first = await ask(cashier, "cash_entry", line!.id);
    const repayment = await repay(loanId, 5000);
    await expect(approve(vice_chairman, first.id)).rejects.toMatchObject({ code: "wrong_state" });
    await approve(vice_chairman, (await ask(cashier, "loan_repayment", repayment)).id);
    await approve(vice_chairman, first.id);

    const loan = await getLoanDetail(handle.db, cashier, loanId);
    expect(loan).toMatchObject({ status: "approved", disbursedOn: null, outstandingPaise: 0 });
    expect(await fundBalance(handle.db)).toBe(OPENING);
    await tx((t) =>
      disburseLoan(t, {
        actor: cashier,
        loanId,
        now: NOW,
        data: { method: "cash", disbursedOn: "2026-12-08" },
      }),
    );
    expect(await fundBalance(handle.db)).toBe(OPENING - 190000);
    expect((await checkFund(handle.db)).problems).toEqual([]);
  });

  it("reverses a wrong opening balance so that it can be set again", async () => {
    const [line] = await handle.db
      .select()
      .from(cashEntries)
      .where(eq(cashEntries.category, "opening"));
    await approve(vice_chairman, (await ask(cashier, "cash_entry", line!.id)).id);
    expect(await getOpeningBalance(handle.db)).toMatchObject({ set: false, cashPaise: 0 });
    await tx((t) =>
      setOpeningBalance(t, { actorId: chairman.id, cashPaise: 700000, bankPaise: 0, now: NOW }),
    );
    expect(await getOpeningBalance(handle.db)).toMatchObject({ set: true, cashPaise: 700000 });
    const report = await checkFund(handle.db);
    expect(report).toMatchObject({ openingPaise: 700000, balancePaise: 700000, problems: [] });
    await expect(
      tx((t) => setOpeningBalance(t, { actorId: chairman.id, cashPaise: 1, bankPaise: 0 })),
    ).rejects.toMatchObject({ code: "wrong_state" });
  });

  it("points a cash line that has its own record to that record", async () => {
    const id = await pay(asha);
    const [line] = await linesOf(id);
    await expect(ask(cashier, "cash_entry", line!.id)).rejects.toMatchObject({
      code: "invalid_input",
    });
  });

  it("never takes the fund below zero", async () => {
    const id = await pay(asha);
    await spend(cashier, OPENING + 50000);
    const correction = await ask(cashier, "payment", id);
    await expect(approve(vice_chairman, correction.id)).rejects.toMatchObject({
      code: "insufficient_funds",
    });
    expect(await linesOf(id)).toHaveLength(1);
  });

  it("lists corrections for staff only, with what each one is about", async () => {
    const id = await pay(asha, 100000, "UPI-77");
    const correction = await ask(cashier, "payment", id);
    await expect(listCorrections(handle.db, { viewer: asha })).rejects.toMatchObject({
      code: "forbidden",
    });
    const [row] = await listCorrections(handle.db, { viewer: cashier, status: "requested" });
    expect(row).toMatchObject({
      id: correction.id,
      requestedByName: "Chetan",
      target: { type: "payment", memberName: "Asha", amountPaise: 100000, href: `/payments/${id}` },
    });
    const detail = await getCorrection(handle.db, vice_chairman, correction.id);
    expect(detail.viewer.canDecide).toBe(true);
    expect(detail.reversal).toBeNull();
    await approve(vice_chairman, correction.id);
    const done = await getCorrection(handle.db, cashier, correction.id);
    expect(done.reversal).toMatchObject({ amountPaise: 100000, direction: "out" });
  });
});
