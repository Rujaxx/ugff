import { and, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { auditLog, cashEntries, loanFees, loans, members } from "@/lib/db/schema";
import { checkFund } from "@/lib/fund";
import { confirmRepayment, recordRepayment } from "@/lib/services/loan-repayments";
import { loansOutstanding, setOpeningBalance } from "@/lib/services/cashbook";
import { decideCorrection, requestCorrection } from "@/lib/services/corrections";
import type { Viewer } from "@/lib/services/dues";
import { decideLoan, disburseLoan, getLoanDetail, requestLoan } from "@/lib/services/loans";
import { fundPositionReport } from "@/lib/services/reports";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-08T04:30:00.000Z");
const OPENING = 5_000_000;
const LATER = new Date("2027-01-03T04:30:00.000Z");

describe.skipIf(!testUrl)("loan file charge (AT-29)", () => {
  let handle: DbHandle;
  let chairman: Viewer;
  let cashier: Viewer;
  let asha: Viewer;
  let ben: Viewer;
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
  const ask = async (actor: Viewer, amount: number) =>
    (
      await tx((t) =>
        requestLoan(t, {
          actor,
          data: { requestedPaise: amount, purpose: "Repairs", installmentsRequested: 2 },
        }),
      )
    ).id;
  const approve = (loanId: string, approvedPaise: number) =>
    tx((t) =>
      decideLoan(t, {
        actor: chairman,
        loanId,
        now: NOW,
        data: {
          decision: "approve",
          approvedPaise,
          installments: 2,
          firstDueOn: "2027-01-05",
        },
      }),
    );
  const pay = (loanId: string) =>
    tx((t) =>
      disburseLoan(t, {
        actor: cashier,
        loanId,
        now: NOW,
        data: { method: "cash", disbursedOn: "2026-12-08" },
      }),
    );

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    chairman = await add("Olive", "chairman");
    cashier = await add("Chetan", "cashier");
    asha = await add("Asha", "member");
    ben = await add("Ben", "member");
    await tx((t) =>
      setOpeningBalance(t, { actorId: chairman.id, cashPaise: OPENING, bankPaise: 0 }),
    );
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("works the charge out on the approved amount, and the schedule at payout is of what is received", async () => {
    const id = await ask(asha, 1_000_000);
    const loan = await approve(id, 1_000_000);
    expect(loan).toMatchObject({ approvedPaise: 1_000_000, fileChargePaise: 50_000 });
    const [log] = await handle.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "loan.approve"), eq(auditLog.entityId, id)));
    expect(log!.after).toMatchObject({ fileChargePaise: 50_000 });
  });

  it("pays out 9,500, books no charge at payout, and the member owes 10,000", async () => {
    const id = (await handle.db.select().from(loans).where(eq(loans.memberId, asha.id)))[0]!.id;
    await pay(id);
    const [fee] = await handle.db.select().from(loanFees).where(eq(loanFees.loanId, id));
    expect(fee).toMatchObject({ approvedPaise: 1_000_000, percent: 5, amountPaise: 50_000 });
    expect(fee!.cashEntryId).toBeNull();
    expect(
      await handle.db.select().from(cashEntries).where(eq(cashEntries.category, "file_charge")),
    ).toHaveLength(0);
    const [out] = await handle.db
      .select()
      .from(cashEntries)
      .where(and(eq(cashEntries.category, "loan_out"), eq(cashEntries.sourceId, id)));
    expect(out).toMatchObject({ direction: "out", amountPaise: 950_000 });

    const detail = await getLoanDetail(handle.db, cashier, id, NOW);
    expect(detail).toMatchObject({
      approvedPaise: 1_000_000,
      fileChargePaise: 50_000,
      netPaise: 950_000,
      owedPaise: 1_000_000,
      outstandingPaise: 1_000_000,
    });
    expect(detail.installments.reduce((n, i) => n + i.amountPaise, 0)).toBe(1_000_000);
    expect(await loansOutstanding(handle.db)).toBe(1_000_000);
    const report = await fundPositionReport(handle.db, { viewer: chairman });
    expect(report.closingPaise).toBe(OPENING - 950_000);
    expect(report.categories.find((c) => c.category === "file_charge")).toBeUndefined();
    expect((await checkFund(handle.db)).problems).toEqual([]);
  });

  it("counts the charge as income only as it is repaid: the last 500 of the 10,000", async () => {
    const id = (await handle.db.select().from(loans).where(eq(loans.memberId, asha.id)))[0]!.id;
    const repay = async (amountPaise: number, paidOn: string) => {
      const { repayment } = await tx((t) =>
        recordRepayment(t, {
          actor: cashier,
          loanId: id,
          now: LATER,
          data: { amountPaise, method: "cash", paidOn },
        }),
      );
      await tx((t) => confirmRepayment(t, { repaymentId: repayment.id, actor: asha, now: LATER }));
    };
    await repay(950_000, "2026-12-20");
    let report = await fundPositionReport(handle.db, { viewer: chairman });
    expect(report.categories.find((c) => c.category === "file_charge")).toBeUndefined();
    expect((await getLoanDetail(handle.db, cashier, id, LATER)).status).toBe("disbursed");
    expect(report.loansOutstandingPaise).toBe(50_000);

    await repay(50_000, "2027-01-02");
    report = await fundPositionReport(handle.db, { viewer: chairman });
    expect(report.categories).toContainEqual({ category: "file_charge", netPaise: 50_000 });
    expect(report.categories).toContainEqual({ category: "loan_back", netPaise: 950_000 });
    expect(report.loansOutstandingPaise).toBe(0);
    expect(report.closingPaise).toBe(OPENING + 50_000);
    expect((await getLoanDetail(handle.db, cashier, id, LATER)).status).toBe("closed");
    // Only the January repayment brought in the charge.
    const december = await fundPositionReport(handle.db, {
      viewer: chairman,
      from: "2026-12-01",
      to: "2026-12-31",
    });
    expect(december.categories.find((c) => c.category === "file_charge")).toBeUndefined();
    expect((await checkFund(handle.db)).problems).toEqual([]);
  });

  it("charges 5% of the lowered amount when the Chairman approves less (8,000 gives 400)", async () => {
    const id = await ask(ben, 1_000_000);
    const loan = await approve(id, 800_000);
    expect(loan).toMatchObject({ approvedPaise: 800_000, fileChargePaise: 40_000 });
    await pay(id);
    const [fee] = await handle.db.select().from(loanFees).where(eq(loanFees.loanId, id));
    expect(fee!.amountPaise).toBe(40_000);
    expect((await getLoanDetail(handle.db, cashier, id, NOW)).outstandingPaise).toBe(800_000);
  });

  it("takes the charge back when the payout is corrected, and charges again on the new payout", async () => {
    const id = (await handle.db.select().from(loans).where(eq(loans.memberId, ben.id)))[0]!.id;
    const [payout] = await handle.db
      .select()
      .from(cashEntries)
      .where(and(eq(cashEntries.sourceId, id), eq(cashEntries.category, "loan_out")));
    const before = (await checkFund(handle.db)).balancePaise;
    const asked = await tx((t) =>
      requestCorrection(t, {
        actor: cashier,
        data: { targetType: "cash_entry", targetId: payout!.id, reason: "Wrong loan paid" },
      }),
    );
    await tx((t) =>
      decideCorrection(t, {
        actor: chairman,
        correctionId: asked.id,
        data: { decision: "approve" },
        now: NOW,
      }),
    );
    const [fee] = await handle.db.select().from(loanFees).where(eq(loanFees.loanId, id));
    expect(fee!.reversedAt).not.toBeNull();
    expect((await checkFund(handle.db)).balancePaise).toBe(before + 760_000);
    expect((await checkFund(handle.db)).problems).toEqual([]);
    await pay(id);
    const fees = await handle.db.select().from(loanFees).where(eq(loanFees.loanId, id));
    expect(fees).toHaveLength(2);
    expect((await checkFund(handle.db)).balancePaise).toBe(before);
  });
});
