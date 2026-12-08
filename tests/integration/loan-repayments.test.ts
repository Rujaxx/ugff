import { and, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { cashEntries, members, notifications } from "@/lib/db/schema";
import { checkFund } from "@/lib/fund";
import { fileChargeOf } from "@/lib/loan-fee";
import { equalSplit } from "@/lib/loan-schedule";
import { recordRepaymentsBulk, verifyRepaymentsBulk } from "@/lib/services/bulk";
import { listCashbook, loansOutstanding, setOpeningBalance } from "@/lib/services/cashbook";
import type { Viewer } from "@/lib/services/dues";
import {
  clearRepaymentDispute,
  confirmRepayment,
  disputeRepayment,
  getRepayment,
  recordRepayment,
  rejectRepayment,
  verifyRepayment,
} from "@/lib/services/loan-repayments";
import { decideLoan, disburseLoan, getLoanDetail, requestLoan } from "@/lib/services/loans";
import { ensureReminders } from "@/lib/services/reminders";
import { updateSettings } from "@/lib/services/settings";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-08T04:30:00.000Z");
const LATER = new Date("2027-03-20T04:30:00.000Z");

describe.skipIf(!testUrl)("repaying a loan (AT-09)", () => {
  let handle: DbHandle;
  let chairman: Viewer;
  let vice_chairman: Viewer;
  let cashier: Viewer;
  let asha: Viewer;
  let ben: Viewer;
  let ashaLoan: string;
  let benLoan: string;
  let phone = 0;

  const add = async (name: string, role: Viewer["role"]) => {
    const [row] = await handle.db
      .insert(members)
      .values({
        name,
        phone: `+9198690${String(++phone).padStart(5, "0")}`,
        role,
        status: "active",
      })
      .returning({ id: members.id });
    return { id: row!.id, role };
  };
  const tx = <T>(fn: (t: Tx) => Promise<T>) => handle.db.transaction(fn);

  const running = async (who: Viewer, amount: number) => {
    const { id } = await tx((t) =>
      requestLoan(t, {
        actor: who,
        data: { requestedPaise: amount, purpose: "Repairs", installmentsRequested: 3 },
      }),
    );
    await tx((t) =>
      decideLoan(t, {
        actor: vice_chairman,
        loanId: id,
        now: NOW,
        data: {
          decision: "approve",
          approvedPaise: amount,
          installments: equalSplit(amount - fileChargeOf(amount), 3, "2027-01-05"),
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
  const record = (loanId: string, amountPaise: number, actor: Viewer = cashier) =>
    tx((t) =>
      recordRepayment(t, {
        actor,
        loanId,
        now: LATER,
        data: { amountPaise, method: "cash", paidOn: "2027-03-20" },
      }),
    );
  const detail = (id: string) => getLoanDetail(handle.db, cashier, id, LATER);

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    chairman = await add("Olive", "chairman");
    vice_chairman = await add("Priya", "vice_chairman");
    cashier = await add("Chetan", "cashier");
    asha = await add("Asha", "member");
    ben = await add("Ben", "member");
    await tx((t) =>
      setOpeningBalance(t, { actorId: chairman.id, cashPaise: 2000000, bankPaise: 0 }),
    );
    ashaLoan = await running(asha, 600000);
    benLoan = await running(ben, 600000);
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("changes nothing while waiting, and refuses more than is owed", async () => {
    const { repayment } = await record(ashaLoan, 150000);
    expect(repayment).toMatchObject({ status: "pending_verification", receiptNo: null });
    expect(await detail(ashaLoan)).toMatchObject({
      outstandingPaise: 570000,
      pendingPaise: 150000,
    });
    await expect(record(ashaLoan, 420100)).rejects.toMatchObject({ code: "limit_exceeded" });
    await expect(record(ashaLoan, 100, asha)).rejects.toMatchObject({ code: "forbidden" });
  });

  it("counts a confirmed one, oldest installment first", async () => {
    const [waiting] = (await detail(ashaLoan)).repayments;
    const step = { repaymentId: waiting!.id, now: LATER };
    await expect(tx((t) => confirmRepayment(t, { ...step, actor: ben }))).rejects.toMatchObject({
      code: "forbidden",
    });
    const { repayment } = await tx((t) => confirmRepayment(t, { ...step, actor: asha }));
    expect(repayment).toMatchObject({ status: "verified", verifiedVia: "member" });
    expect(repayment.receiptNo).toMatch(/^UGFF-2027-\d{4}$/);
    const after = await detail(ashaLoan);
    expect(after.outstandingPaise).toBe(420000);
    expect(after.installments.map((i) => [i.paidPaise, i.status])).toEqual([
      [150000, "overdue"],
      [0, "overdue"],
      [0, "overdue"],
    ]);
    await expect(
      tx((t) => verifyRepayment(t, { ...step, actor: vice_chairman })),
    ).rejects.toMatchObject({ code: "wrong_state" });
    await expect(getRepayment(handle.db, ben, waiting!.id)).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("rejects, disputes and clears like a payment", async () => {
    const { repayment } = await record(ashaLoan, 50000, vice_chairman);
    const step = { repaymentId: repayment.id, now: LATER };
    await expect(
      tx((t) => verifyRepayment(t, { ...step, actor: vice_chairman })),
    ).rejects.toMatchObject({ code: "self_approval" });
    await tx((t) => rejectRepayment(t, { ...step, actor: chairman, reason: "Not received" }));
    expect((await detail(ashaLoan)).outstandingPaise).toBe(420000);

    const second = (await record(ashaLoan, 50000)).repayment;
    const next = { repaymentId: second.id, now: LATER };
    await tx((t) => verifyRepayment(t, { ...next, actor: vice_chairman }));
    await tx((t) => disputeRepayment(t, { ...next, actor: asha, note: "Wrong day" }));
    const cleared = await tx((t) =>
      clearRepaymentDispute(t, { ...next, actor: chairman, note: "Checked" }),
    );
    expect(cleared.repayment.memberResponse).toBe("none");
    expect((await detail(ashaLoan)).outstandingPaise).toBe(370000);
  });

  it("reminds about unpaid installments once", async () => {
    await ensureReminders(handle.db, LATER);
    await ensureReminders(handle.db, LATER);
    const rows = await handle.db
      .select()
      .from(notifications)
      .where(
        and(eq(notifications.memberId, asha.id), eq(notifications.type, "installment_overdue")),
      );
    // January is part paid and February is unpaid: one notice each, however often it runs.
    expect(rows).toHaveLength(2);
  });

  it("records a round, and closes a loan at zero", async () => {
    const round = await recordRepaymentsBulk(handle.db, {
      actor: cashier,
      now: LATER,
      items: [
        { loanId: ashaLoan, amountPaise: 370000, method: "cash", paidOn: "2027-03-20" },
        { loanId: benLoan, amountPaise: 600000, method: "cash", paidOn: "2027-03-20" },
        { loanId: benLoan, amountPaise: 100000, method: "upi", paidOn: "2027-03-20" },
      ],
    });
    expect(round.results.map((r) => r.code ?? "ok")).toEqual([
      "ok",
      "limit_exceeded",
      "invalid_input",
    ]);
    const outcome = await verifyRepaymentsBulk(handle.db, {
      actor: vice_chairman,
      ids: [round.results[0]!.id!],
      now: LATER,
    });
    expect(outcome.succeeded).toBe(1);
    expect(await detail(ashaLoan)).toMatchObject({ status: "closed", outstandingPaise: 0 });
    await expect(record(ashaLoan, 100)).rejects.toMatchObject({ code: "wrong_state" });
    const closed = await handle.db
      .select()
      .from(notifications)
      .where(and(eq(notifications.memberId, asha.id), eq(notifications.type, "loan_closed")));
    expect(closed).toHaveLength(1);
  });

  it("posts at once with confirmation OFF, and the books still add up", async () => {
    await tx((t) =>
      updateSettings(t, { actorId: chairman.id, changes: { requireMemberConfirmation: false } }),
    );
    const done = await record(benLoan, 570000);
    expect(done).toMatchObject({ loanClosed: true, repayment: { verifiedVia: "auto" } });
    expect(await loansOutstanding(handle.db)).toBe(0);
    expect((await checkFund(handle.db)).problems).toEqual([]);
    expect((await checkFund(handle.db)).balancePaise).toBe(2000000);
    const book = await listCashbook(handle.db, { viewer: cashier, account: "cash" });
    const back = book.entries.filter((e) => e.category === "loan_back");
    expect(back.every((e) => e.loanId && e.memberName)).toBe(true);
    expect(
      await handle.db.select().from(cashEntries).where(eq(cashEntries.category, "loan_back")),
    ).toHaveLength(4);
  });
});
