import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { members } from "@/lib/db/schema";
import { setOpeningBalance } from "@/lib/services/cashbook";
import type { Viewer } from "@/lib/services/dues";
import { borrowerSnapshot, loansBehindSchedule } from "@/lib/services/loan-insight";
import { confirmRepayment, recordRepayment } from "@/lib/services/loan-repayments";
import { decideLoan, disburseLoan, requestLoan } from "@/lib/services/loans";
import { adjustAccount } from "@/lib/services/member-account";
import { resetDatabase } from "../helpers/db";

/** AT-34: the borrower snapshot for the decider, and the list of loans behind schedule. */

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-08T04:30:00.000Z");
const LATER = new Date("2027-01-20T04:30:00.000Z");

describe.skipIf(!testUrl)("borrower snapshot and loans behind schedule (AT-34)", () => {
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
        phone: `+9198610${String(++phone).padStart(5, "0")}`,
        role,
        status: "active",
      })
      .returning({ id: members.id });
    return { id: row!.id, role };
  };
  const tx = <T>(fn: (t: Tx) => Promise<T>) => handle.db.transaction(fn);
  const running = async (who: Viewer) => {
    const loan = await tx((t) =>
      requestLoan(t, {
        actor: who,
        data: { requestedPaise: 1_000_000, purpose: "Repairs", installmentsRequested: 4 },
      }),
    );
    await tx((t) =>
      decideLoan(t, {
        actor: chairman,
        loanId: loan.id,
        now: NOW,
        data: { decision: "approve", approvedPaise: 1_000_000, installments: 4 },
      }),
    );
    await tx((t) =>
      disburseLoan(t, {
        actor: cashier,
        loanId: loan.id,
        now: NOW,
        data: { method: "cash", disbursedOn: "2026-12-08" },
      }),
    );
    return loan.id;
  };

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    chairman = await add("Olive", "chairman");
    cashier = await add("Chetan", "cashier");
    asha = await add("Asha", "member");
    ben = await add("Ben", "member");
    await tx((t) =>
      setOpeningBalance(t, { actorId: chairman.id, cashPaise: 9_000_000, bankPaise: 0 }),
    );
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("lists running loans past their date, longest overdue first, for staff only", async () => {
    const ashaLoan = await running(asha);
    await running(ben);
    expect(await loansBehindSchedule(handle.db, cashier, NOW)).toEqual([]);
    // Ben pays the January installment on the 20th; Asha pays nothing.
    const benLoan = (await loansBehindSchedule(handle.db, cashier, LATER)).find(
      (l) => l.memberName === "Ben",
    )!;
    const { repayment } = await tx((t) =>
      recordRepayment(t, {
        actor: cashier,
        loanId: benLoan.loanId,
        now: LATER,
        data: { amountPaise: 250_000, method: "cash", paidOn: "2027-01-20" },
      }),
    );
    await tx((t) => confirmRepayment(t, { repaymentId: repayment.id, actor: ben, now: LATER }));
    const behind = await loansBehindSchedule(handle.db, chairman, LATER);
    expect(behind).toHaveLength(1);
    expect(behind[0]).toMatchObject({
      loanId: ashaLoan,
      memberName: "Asha",
      overduePaise: 250_000,
      daysLate: 12,
      nextDue: { dueDate: "2027-01-08", amountPaise: 250_000 },
    });
    await expect(loansBehindSchedule(handle.db, asha, LATER)).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  it("shows the decider the borrower's record, and nobody else", async () => {
    await tx((t) =>
      adjustAccount(t, {
        actor: chairman,
        memberId: ben.id,
        now: NOW,
        data: { direction: "credit", amountPaise: 50_000, account: "cash", reason: "Savings" },
      }),
    );
    const snap = await borrowerSnapshot(handle.db, chairman, ben.id, LATER);
    expect(snap).toMatchObject({
      balancePaise: 50_000,
      loansTaken: 1,
      loansClosed: 0,
      latePaidInstallments: 1,
    });
    await expect(borrowerSnapshot(handle.db, ben, ben.id, LATER)).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(borrowerSnapshot(handle.db, cashier, ben.id, LATER)).rejects.toMatchObject({
      code: "forbidden",
    });
  });
});
