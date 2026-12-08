import { and, eq, inArray, sql, sum } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import { corrections, expenses, loanRepayments, loans, members, payments } from "@/lib/db/schema";
import { checkFund, fundBalance } from "@/lib/fund";
import { AppError } from "@/lib/http/errors";
import { fileChargeOf } from "@/lib/loan-fee";
import { equalSplit } from "@/lib/loan-schedule";
import { fundView, loansOutstanding, setOpeningBalance } from "@/lib/services/cashbook";
import { recordIncome, recordTransfer } from "@/lib/services/cash-moves";
import { decideCorrection, requestCorrection } from "@/lib/services/corrections";
import { duesSummary, type Viewer } from "@/lib/services/dues";
import { decideExpense, payExpense, submitExpense } from "@/lib/services/expenses";
import { recordRepayment } from "@/lib/services/loan-repayments";
import { decideLoan, disburseLoan, getLoanDetail, requestLoan } from "@/lib/services/loans";
import { recordPayment } from "@/lib/services/payments";
import { collectionReport, fundPositionReport, statementReport } from "@/lib/services/reports";
import { updateSettings } from "@/lib/services/settings";
import type { CorrectionTarget } from "@/lib/validation/correction.schema";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-08T04:30:00.000Z");
const TODAY = "2026-12-08";
const OPENING = 1_000_000;

/** A small seeded generator (mulberry32), so a failing sequence can be run again. */
function seeded(seed: number) {
  let a = seed;
  return (below: number) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) % below) | 0;
  };
}

describe.skipIf(!testUrl)("reports", () => {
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
        phone: `+9198693${String(++phone).padStart(5, "0")}`,
        role,
        status: "active",
        joinedOn: "2026-12-01",
      })
      .returning({ id: members.id });
    return { id: row!.id, role };
  };
  const tx = <T>(fn: (t: Tx) => Promise<T>) => handle.db.transaction(fn);

  const pay = async (member: Viewer, amountPaise: number, paidOn = TODAY) =>
    (
      await tx((t) =>
        recordPayment(t, {
          actorId: cashier.id,
          now: NOW,
          data: { memberId: member.id, amountPaise, method: "cash", paidOn },
        }),
      )
    ).payment.id;

  const approverOf = (who: Viewer) => (who.role === "vice_chairman" ? chairman : vice_chairman);

  const lend = async (who: Viewer, amount: number) => {
    const { id } = await tx((t) =>
      requestLoan(t, {
        actor: who,
        data: { requestedPaise: amount, purpose: "Repairs", installmentsRequested: 2 },
      }),
    );
    await tx((t) =>
      decideLoan(t, {
        actor: approverOf(who),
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
        data: { method: "cash", disbursedOn: TODAY },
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
          data: { amountPaise, method: "cash", paidOn: TODAY },
        }),
      )
    ).repayment.id;

  const spend = async (amountPaise: number, category = "Meeting", paidOn = TODAY) => {
    const { id } = await tx((t) =>
      submitExpense(t, { actor: cashier, data: { category, amountPaise, purpose: "Tea" } }),
    );
    await tx((t) =>
      decideExpense(t, {
        actor: vice_chairman,
        expenseId: id,
        now: NOW,
        data: { decision: "approve" },
      }),
    );
    await tx((t) =>
      payExpense(t, { actor: cashier, expenseId: id, now: NOW, data: { method: "cash", paidOn } }),
    );
    return id;
  };

  /** The Cashier asks and whoever may decide approves. */
  const correct = async (targetType: CorrectionTarget, targetId: string, subject?: Viewer) => {
    const { id } = await tx((t) =>
      requestCorrection(t, { actor: cashier, data: { targetType, targetId, reason: "Wrong" } }),
    );
    await tx((t) =>
      decideCorrection(t, {
        actor: subject?.role === "vice_chairman" ? chairman : vice_chairman,
        correctionId: id,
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
      setOpeningBalance(t, {
        actorId: chairman.id,
        cashPaise: OPENING,
        bankPaise: 0,
        now: new Date("2026-11-30T04:30:00.000Z"),
      }),
    );
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  describe("member statement", () => {
    it("lists dues, payments, loans and repayments in date order, with totals", async () => {
      const kept = await pay(asha, 30000, "2026-12-02");
      const wrong = await pay(asha, 20000);
      await correct("payment", wrong);
      const loanId = await lend(asha, 200000);
      await repay(loanId, 50000);
      await pay(ben, 10000);

      const report = await statementReport(handle.db, { viewer: asha, now: NOW });
      expect(report.member).toMatchObject({ id: asha.id, name: "Asha" });
      const dates = report.lines.map((l) => l.date);
      expect(dates).toEqual([...dates].sort());
      const money = report.lines.filter((l) => l.kind !== "due");
      expect(money.map((l) => l.kind).sort()).toEqual(
        ["loan", "payment", "payment", "payment", "repayment"].sort(),
      );
      // This month, and any later month already paid ahead; no empty future months.
      const due = report.lines.filter((l) => l.kind === "due");
      expect(due.some((l) => l.period === "2026-12")).toBe(true);
      expect(due.every((l) => l.period === "2026-12" || l.paidPaise! > 0)).toBe(true);
      expect(report.lines.find((l) => l.id === kept)).toMatchObject({
        amountPaise: 30000,
        status: "verified",
        reversal: false,
      });
      expect(report.lines.find((l) => l.id === wrong)).toMatchObject({ status: "reversed" });
      expect(report.lines.filter((l) => l.reversal)).toHaveLength(1);
      expect(report.totals).toMatchObject({
        paidPaise: 30000,
        borrowedPaise: 190000,
        repaidPaise: 50000,
      });
      expect(report.now.loanOutstandingPaise).toBe(140000);
      expect(report.totals.duePaise).toBe(due.reduce((n, l) => n + l.amountPaise, 0));
    });

    it("shows an unverified payment without counting it, and leaves a rejected one out", async () => {
      await tx((t) =>
        updateSettings(t, { actorId: chairman.id, changes: { requireMemberConfirmation: true } }),
      );
      const waiting = await pay(asha, 30000);
      const report = await statementReport(handle.db, { viewer: asha, now: NOW });
      expect(report.lines.find((l) => l.id === waiting)).toMatchObject({
        status: "pending_verification",
      });
      expect(report.totals.paidPaise).toBe(0);
      await handle.db.update(payments).set({ status: "rejected" }).where(eq(payments.id, waiting));
      const after = await statementReport(handle.db, { viewer: asha, now: NOW });
      expect(after.lines.some((l) => l.id === waiting)).toBe(false);
    });

    it("keeps to the dates asked for", async () => {
      await pay(asha, 30000, "2026-12-02");
      await pay(asha, 20000);
      const report = await statementReport(handle.db, {
        viewer: asha,
        from: "2026-12-08",
        to: "2026-12-08",
        now: NOW,
      });
      expect(report.lines.map((l) => l.date)).toEqual([TODAY]);
      expect(report.totals).toMatchObject({ paidPaise: 20000, duePaise: 0 });
    });

    it("is a member's own only; staff may read anyone's (AT-14)", async () => {
      await expect(
        statementReport(handle.db, { viewer: asha, memberId: ben.id, now: NOW }),
      ).rejects.toMatchObject({ code: "forbidden" });
      for (const viewer of [chairman, vice_chairman, cashier]) {
        const report = await statementReport(handle.db, { viewer, memberId: ben.id, now: NOW });
        expect(report.member.name).toBe("Ben");
      }
      await expect(
        statementReport(handle.db, {
          viewer: chairman,
          memberId: "00000000-0000-4000-8000-000000000000",
          now: NOW,
        }),
      ).rejects.toMatchObject({ code: "not_found" });
    });
  });

  describe("collection", () => {
    it("has expected, collected and pending per member, matching the dues summary", async () => {
      await pay(asha, 30000);
      const report = await collectionReport(handle.db, { viewer: cashier, now: NOW });
      const summary = await duesSummary(handle.db, { viewer: cashier, now: NOW });
      expect(report.period).toBe("2026-12");
      expect(report).toMatchObject({
        expectedPaise: summary.expectedPaise,
        collectedPaise: 30000,
        pendingPaise: summary.pendingPaise,
        count: 5,
      });
      expect(report.rows.find((r) => r.memberId === asha.id)).toMatchObject({ paidPaise: 30000 });
      expect(report.rows.reduce((n, r) => n + r.balancePaise, 0)).toBe(report.pendingPaise);
    });

    it("is not open to members", async () => {
      await expect(collectionReport(handle.db, { viewer: asha, now: NOW })).rejects.toMatchObject({
        code: "forbidden",
      });
    });
  });

  describe("fund position", () => {
    it("shows each account, loans outstanding and expenses by category for the period", async () => {
      await pay(asha, 30000);
      const loanId = await lend(ben, 200000);
      await repay(loanId, 50000);
      await spend(10000, "Meeting");
      await spend(5000, "Charity");
      await correct("expense", await spend(7000, "Meeting"));

      const report = await fundPositionReport(handle.db, {
        viewer: vice_chairman,
        from: "2026-12-01",
        to: "2026-12-31",
      });
      expect(report.broughtForwardPaise).toBe(OPENING);
      expect(report.closingPaise).toBe(OPENING + 30000 - 190000 + 50000 - 15000);
      expect(report.broughtForwardPaise + report.inPaise - report.outPaise).toBe(
        report.closingPaise,
      );
      expect(report.cashPaise + report.bankPaise).toBe(report.closingPaise);
      expect(report.loansOutstandingPaise).toBe(140000);
      expect(report.expenses).toEqual([
        { category: "Charity", amountPaise: 5000 },
        { category: "Meeting", amountPaise: 10000 },
      ]);
      expect(report.expensesPaise).toBe(15000);
      expect(report.categories).toEqual([
        { category: "contribution", netPaise: 30000 },
        { category: "loan_out", netPaise: -200000 },
        { category: "loan_back", netPaise: 50000 },
        { category: "expense", netPaise: -15000 },
        { category: "file_charge", netPaise: 10000 },
      ]);
    });

    it("stands as it was at the end of an earlier period", async () => {
      await lend(ben, 200000);
      const november = await fundPositionReport(handle.db, { viewer: chairman, to: "2026-11-30" });
      expect(november).toMatchObject({
        broughtForwardPaise: 0,
        closingPaise: OPENING,
        loansOutstandingPaise: 0,
        expensesPaise: 0,
      });
    });

    it("is not open to members", async () => {
      await expect(fundPositionReport(handle.db, { viewer: asha })).rejects.toMatchObject({
        code: "forbidden",
      });
    });
  });

  describe("fund invariant (AT-13)", () => {
    /** Other income still standing, tracked by hand: the records have no table for it. */
    let extra = 0;
    const incomeAmounts = new Map<string, number>();
    /** Add the records up on their own, without looking at the cash book. */
    async function fromRecords() {
      const total = async (rows: Promise<{ total: string | null }[]>) =>
        Number((await rows)[0]!.total ?? 0);
      const paid = await total(
        handle.db
          .select({ total: sum(payments.amountPaise) })
          .from(payments)
          .where(eq(payments.status, "verified")),
      );
      const lent = await total(
        handle.db
          .select({ total: sum(sql`${loans.approvedPaise} - ${loans.fileChargePaise}`) })
          .from(loans)
          .where(inArray(loans.status, ["disbursed", "closed"])),
      );
      const back = await total(
        handle.db
          .select({ total: sum(loanRepayments.amountPaise) })
          .from(loanRepayments)
          .where(eq(loanRepayments.status, "verified")),
      );
      const reversed = new Set(
        (
          await handle.db
            .select({ id: corrections.targetId })
            .from(corrections)
            .where(and(eq(corrections.targetType, "expense"), eq(corrections.status, "approved")))
        ).map((r) => r.id),
      );
      const spent = (await handle.db.select().from(expenses).where(eq(expenses.status, "paid")))
        .filter((e) => !reversed.has(e.id))
        .reduce((n, e) => n + e.amountPaise, 0);
      return { balance: OPENING + paid - lent + back - spent + extra, spent };
    }

    async function holds(step: string) {
      const records = await fromRecords();
      const report = await fundPositionReport(handle.db, { viewer: chairman });
      expect((await checkFund(handle.db)).problems, step).toEqual([]);
      expect(await fundBalance(handle.db), step).toBe(records.balance);
      expect((await fundView(handle.db, chairman)).totalPaise, step).toBe(records.balance);
      expect(report.closingPaise, step).toBe(records.balance);
      expect(report.inPaise - report.outPaise, step).toBe(records.balance);
      expect(report.cashPaise + report.bankPaise, step).toBe(records.balance);
      expect(report.expensesPaise, step).toBe(records.spent);
      expect(report.loansOutstandingPaise, step).toBe(await loansOutstanding(handle.db));
    }

    it.each([1, 2, 3])(
      "holds after every step of a random sequence (seed %i)",
      async (seed) => {
        const random = seeded(seed);
        const people = [asha, ben, vice_chairman];
        const made: { type: CorrectionTarget; id: string; subject: Viewer }[] = [];
        const open: { id: string; who: Viewer }[] = [];
        const done = { pay: 0, lend: 0, repay: 0, spend: 0, correct: 0, income: 0, move: 0 };
        extra = 0;
        incomeAmounts.clear();

        for (let step = 0; step < 90; step++) {
          const who = people[random(people.length)]!;
          const kind = (["pay", "lend", "repay", "spend", "correct", "income", "move"] as const)[
            random(7)
          ]!;
          try {
            if (kind === "pay") {
              made.push({
                type: "payment",
                id: await pay(who, (random(5) + 1) * 1000),
                subject: who,
              });
            } else if (kind === "lend") {
              const id = await lend(who, (random(20) + 1) * 10000);
              open.push({ id, who });
              const { payoutEntryId } = await getLoanDetail(handle.db, cashier, id);
              made.push({ type: "cash_entry", id: payoutEntryId!, subject: who });
            } else if (kind === "repay") {
              if (open.length === 0) continue;
              const loan = open[random(open.length)]!;
              const { outstandingPaise } = await getLoanDetail(handle.db, cashier, loan.id);
              if (outstandingPaise === 0) continue;
              const amount = random(3) === 0 ? outstandingPaise : Math.ceil(outstandingPaise / 2);
              made.push({
                type: "loan_repayment",
                id: await repay(loan.id, amount),
                subject: loan.who,
              });
            } else if (kind === "spend") {
              const category = random(2) === 0 ? "Meeting" : "Charity";
              made.push({
                type: "expense",
                id: await spend((random(10) + 1) * 5000, category),
                subject: cashier,
              });
            } else if (kind === "income") {
              const amountPaise = (random(9) + 1) * 1000;
              const { id } = await tx((t) =>
                recordIncome(t, {
                  actor: cashier,
                  now: NOW,
                  data: {
                    kind: "donation",
                    source: "Well-wisher",
                    account: random(2) === 0 ? "cash" : "bank",
                    amountPaise,
                  },
                }),
              );
              extra += amountPaise;
              incomeAmounts.set(id, amountPaise);
              made.push({ type: "cash_entry", id, subject: cashier });
            } else if (kind === "move") {
              const from = random(2) === 0 ? "cash" : "bank";
              const { outId } = await tx((t) =>
                recordTransfer(t, {
                  actor: cashier,
                  now: NOW,
                  data: {
                    from,
                    to: from === "cash" ? "bank" : "cash",
                    amountPaise: (random(8) + 1) * 1000,
                  },
                }),
              );
              made.push({ type: "cash_entry", id: outId, subject: cashier });
            } else {
              if (made.length === 0) continue;
              const target = made[random(made.length)]!;
              await correct(target.type, target.id, target.subject);
              // A corrected income is taken back out of the fund.
              extra -= incomeAmounts.get(target.id) ?? 0;
              incomeAmounts.delete(target.id);
            }
            done[kind] += 1;
          } catch (error) {
            // A refusal (no money, already reversed, loan already active) changes nothing.
            if (!(error instanceof AppError)) throw error;
          }
          await holds(`seed ${seed}, step ${step}: ${kind}`);
        }
        // The sequence did exercise every kind of movement.
        for (const [kind, count] of Object.entries(done)) expect(count, kind).toBeGreaterThan(0);
      },
      120_000,
    );
  });
});
