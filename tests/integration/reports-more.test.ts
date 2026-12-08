import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as agingRoute } from "@/app/api/reports/dues-aging/route";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import { dues, members } from "@/lib/db/schema";
import { fileChargeOf } from "@/lib/loan-fee";
import { equalSplit } from "@/lib/loan-schedule";
import { setOpeningBalance } from "@/lib/services/cashbook";
import { recordIncome } from "@/lib/services/cash-moves";
import { decideCorrection, requestCorrection } from "@/lib/services/corrections";
import { duesSummary, type Viewer } from "@/lib/services/dues";
import { decideExpense, payExpense, submitExpense } from "@/lib/services/expenses";
import { recordRepayment } from "@/lib/services/loan-repayments";
import { decideLoan, disburseLoan, requestLoan } from "@/lib/services/loans";
import { recordPayment } from "@/lib/services/payments";
import { collectionReport, fundPositionReport } from "@/lib/services/reports";
import {
  annualReport,
  duesAgingReport,
  expenseRegisterReport,
  loanRegisterReport,
} from "@/lib/services/reports-more";
import { updateSettings } from "@/lib/services/settings";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-08T04:30:00.000Z");
const TODAY = "2026-12-08";

describe.skipIf(!testUrl)("more reports (AT-20)", () => {
  let handle: DbHandle;
  let chairman: Viewer;
  let vice_chairman: Viewer;
  let cashier: Viewer;
  let asha: Viewer;
  let ben: Viewer;
  let phone = 0;

  const add = async (name: string, role: Viewer["role"], joinedOn = "2026-08-01") => {
    const [row] = await handle.db
      .insert(members)
      .values({
        name,
        phone: `+9198695${String(++phone).padStart(5, "0")}`,
        role,
        status: "active",
        joinedOn,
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

  const lend = async (who: Viewer, amount: number) => {
    const { id } = await tx((t) =>
      requestLoan(t, {
        actor: who,
        data: { requestedPaise: amount, purpose: "Repairs", installmentsRequested: 2 },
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

  const spend = async (amountPaise: number, category: string) => {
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
      payExpense(t, {
        actor: cashier,
        expenseId: id,
        now: NOW,
        data: { method: "cash", paidOn: TODAY },
      }),
    );
    return id;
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
      setOpeningBalance(t, { actorId: chairman.id, cashPaise: 5_000_000, bankPaise: 0, now: NOW }),
    );
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  describe("dues aging", () => {
    /** Make dues for Aug to Dec for everyone, then pay some. */
    async function ageDues() {
      for (const period of ["2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]) {
        const rows = await handle.db.select().from(members);
        await handle.db
          .insert(dues)
          .values(
            rows
              .filter((m) => m.role === "member")
              .map((m) => ({
                memberId: m.id,
                period,
                amountDuePaise: 50000,
                dueDate: `${period}-05`,
              })),
          )
          .onConflictDoNothing();
      }
    }

    it("puts each unpaid month in its age bucket, member by member", async () => {
      await ageDues();
      const report = await duesAgingReport(handle.db, { viewer: cashier, now: NOW });
      const row = report.rows.find((r) => r.memberName === "Asha")!;
      expect(row).toMatchObject({
        currentPaise: 50000, // Dec
        oneMonthPaise: 50000, // Nov
        twoMonthsPaise: 50000, // Oct
        threePlusPaise: 100000, // Aug and Sep
        totalPaise: 250000,
      });
      // Staff members owe this month's due too, so look at the two members only.
      const members2 = report.rows.filter((r) => ["Asha", "Ben"].includes(r.memberName));
      expect(members2.reduce((n, r) => n + r.totalPaise, 0)).toBe(500000);
    });

    it("leaves out what is paid, and agrees with the collection report for this month", async () => {
      await ageDues();
      await pay(asha, 100000); // oldest first: Aug and Sep
      const report = await duesAgingReport(handle.db, { viewer: cashier, now: NOW });
      const row = report.rows.find((r) => r.memberName === "Asha")!;
      expect(row.threePlusPaise).toBe(0);
      expect(row.totalPaise).toBe(150000);
      const collection = await collectionReport(handle.db, { viewer: cashier, now: NOW });
      expect(report.totals.currentPaise).toBe(collection.pendingPaise);
      expect(report.totals.totalPaise).toBe(report.rows.reduce((n, r) => n + r.totalPaise, 0));
      expect(await duesSummary(handle.db, { viewer: cashier, now: NOW })).toBeTruthy();
    });

    it("is staff only", async () => {
      await expect(duesAgingReport(handle.db, { viewer: asha, now: NOW })).rejects.toMatchObject({
        code: "forbidden",
      });
    });
  });

  describe("loan register", () => {
    it("lists every loan and totals reconcile with the fund position", async () => {
      const first = await lend(asha, 200000);
      await tx((t) =>
        recordRepayment(t, {
          actor: cashier,
          loanId: first,
          now: NOW,
          data: { amountPaise: 50000, method: "cash", paidOn: TODAY },
        }),
      );
      await lend(ben, 100000);
      const register = await loanRegisterReport(handle.db, { viewer: vice_chairman, now: NOW });
      expect(register.loans).toHaveLength(2);
      expect(register.totals).toEqual({
        lentPaise: 285000,
        repaidPaise: 50000,
        outstandingPaise: 235000,
      });
      const fund = await fundPositionReport(handle.db, { viewer: vice_chairman });
      expect(fund.loansOutstandingPaise).toBe(register.totals.outstandingPaise);
      const row = register.loans.find((l) => l.memberName === "Asha")!;
      expect(row).toMatchObject({
        approvedPaise: 200000,
        fileChargePaise: 10000,
        repaidPaise: 50000,
        outstandingPaise: 140000,
      });
      expect(row.nextDue).not.toBeNull();
      const closed = await loanRegisterReport(handle.db, {
        viewer: vice_chairman,
        status: "closed",
        now: NOW,
      });
      expect(closed.loans).toHaveLength(0);
    });
  });

  describe("expense register", () => {
    it("shows paid and reversed expenses, and paid totals match the fund position", async () => {
      await spend(30000, "Meeting");
      await spend(20000, "Charity");
      const undone = await spend(10000, "Meeting");
      const c = await tx((t) =>
        requestCorrection(t, {
          actor: cashier,
          data: { targetType: "expense", targetId: undone, reason: "Wrong" },
        }),
      );
      await tx((t) =>
        decideCorrection(t, {
          actor: vice_chairman,
          correctionId: c.id,
          now: NOW,
          data: { decision: "approve" },
        }),
      );
      const register = await expenseRegisterReport(handle.db, {
        viewer: cashier,
        from: TODAY,
        to: TODAY,
      });
      expect(register.rows).toHaveLength(3);
      expect(register.rows.find((r) => r.id === undone)!.status).toBe("reversed");
      expect(register.totals.paidPaise).toBe(50000);
      expect(register.totals.byCategory).toEqual([
        { category: "Charity", paidPaise: 20000 },
        { category: "Meeting", paidPaise: 30000 },
      ]);
      const fund = await fundPositionReport(handle.db, { viewer: cashier, from: TODAY, to: TODAY });
      expect(fund.expensesPaise).toBe(register.totals.paidPaise);
      const filtered = await expenseRegisterReport(handle.db, {
        viewer: cashier,
        category: "Meeting",
        status: "paid",
      });
      expect(filtered.rows).toHaveLength(1);
    });
  });

  describe("annual report", () => {
    it("adds up month by month and its closing equals the fund position", async () => {
      await pay(asha, 100000, "2026-11-10");
      await pay(ben, 50000);
      const loan = await lend(asha, 200000);
      await tx((t) =>
        recordRepayment(t, {
          actor: cashier,
          loanId: loan,
          now: NOW,
          data: { amountPaise: 80000, method: "cash", paidOn: TODAY },
        }),
      );
      await spend(30000, "Meeting");
      await tx((t) =>
        recordIncome(t, {
          actor: cashier,
          now: NOW,
          data: { kind: "interest", source: "Bank", account: "bank", amountPaise: 7000 },
        }),
      );
      const report = await annualReport(handle.db, { viewer: chairman, year: 2026, now: NOW });
      const dec = report.months.find((m) => m.period === "2026-12")!;
      const nov = report.months.find((m) => m.period === "2026-11")!;
      expect(nov.collectedPaise).toBe(100000);
      expect(dec).toMatchObject({
        collectedPaise: 50000,
        loansOutPaise: 200000,
        loansRepaidPaise: 80000,
        expensesPaise: 30000,
        incomePaise: 17000, // interest 7,000 and the 10,000 file charge
        otherPaise: 5_000_000, // the opening balance, dated today
      });
      const fund = await fundPositionReport(handle.db, { viewer: chairman, to: "2026-12-31" });
      expect(report.closingPaise).toBe(fund.closingPaise);
      expect(dec.closingPaise).toBe(fund.closingPaise);
      expect(report.months).toHaveLength(12);
      expect(report.totals.collectedPaise).toBe(150000);
      const other = await annualReport(handle.db, { viewer: chairman, year: 2025, now: NOW });
      expect(other.closingPaise).toBe(0);
    });

    it("carries the balance brought forward into the next year", async () => {
      await pay(asha, 100000, "2026-11-10");
      const next = await annualReport(handle.db, { viewer: chairman, year: 2027, now: NOW });
      expect(next.broughtForwardPaise).toBe(5_100_000);
      expect(next.closingPaise).toBe(5_100_000);
    });
  });

  it("gives staff all four and a member none (403)", async () => {
    await expect(loanRegisterReport(handle.db, { viewer: asha, now: NOW })).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(expenseRegisterReport(handle.db, { viewer: asha })).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(annualReport(handle.db, { viewer: asha, now: NOW })).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(typeof agingRoute).toBe("function");
  });
});
