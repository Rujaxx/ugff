import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { members } from "@/lib/db/schema";
import { checkFund } from "@/lib/fund";
import { setOpeningBalance } from "@/lib/services/cashbook";
import type { Viewer } from "@/lib/services/dues";
import {
  confirmRepayment,
  payoffLoan,
  payoffQuote,
  recordRepayment,
} from "@/lib/services/loan-repayments";
import { decideLoan, disburseLoan, getLoanDetail, requestLoan } from "@/lib/services/loans";
import { resetDatabase } from "../helpers/db";

/** AT-36: prepay fills the earliest unpaid installments; pay-off is one exact repayment. */

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-08T04:30:00.000Z");
const LATER = new Date("2027-01-20T04:30:00.000Z");

describe.skipIf(!testUrl)("prepay and pay off (AT-36)", () => {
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
        phone: `+9198640${String(++phone).padStart(5, "0")}`,
        role,
        status: "active",
      })
      .returning({ id: members.id });
    return { id: row!.id, role };
  };
  const tx = <T>(fn: (t: Tx) => Promise<T>) => handle.db.transaction(fn);
  /** 10,000 repaid (9,500 received) in four of 2,500, from 8 Jan 2027. */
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
  const data = (amountPaise: number) => ({
    amountPaise,
    method: "cash" as const,
    paidOn: "2027-01-20",
  });
  const settle = async (repaymentId: string, member: Viewer) => {
    await tx((t) => confirmRepayment(t, { repaymentId, actor: member, now: LATER }));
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

  it("a prepayment fills the earliest unpaid installments and shows what is left of the next", async () => {
    const id = await running(asha);
    const { repayment } = await tx((t) =>
      recordRepayment(t, { actor: cashier, loanId: id, now: LATER, data: data(600_000) }),
    );
    await settle(repayment.id, asha);
    const detail = await getLoanDetail(handle.db, cashier, id, LATER);
    expect(detail.installments.map((i) => [i.status, i.paidPaise])).toEqual([
      ["paid", 250_000],
      ["paid", 250_000],
      ["partial", 100_000],
      ["due", 0],
    ]);
    expect(detail.outstandingPaise).toBe(400_000);
  });

  it("quotes the exact amount owed and pays it off in one repayment that closes the loan", async () => {
    const id = await running(ben);
    expect(await payoffQuote(handle.db, cashier, id)).toMatchObject({ owedPaise: 1_000_000 });
    await expect(payoffQuote(handle.db, ben, id)).rejects.toMatchObject({ code: "forbidden" });
    // A stale quote is refused.
    await expect(
      tx((t) => payoffLoan(t, { actor: cashier, loanId: id, now: LATER, data: data(950_000) })),
    ).rejects.toMatchObject({ code: "wrong_state" });
    const { repayment } = await tx((t) =>
      payoffLoan(t, { actor: cashier, loanId: id, now: LATER, data: data(1_000_000) }),
    );
    // Nothing waiting may be added on top, and the loan is not closed until verified.
    expect((await getLoanDetail(handle.db, cashier, id, LATER)).status).toBe("disbursed");
    await expect(payoffQuote(handle.db, cashier, id)).resolves.toMatchObject({
      waitingPaise: 1_000_000,
    });
    await expect(
      tx((t) => payoffLoan(t, { actor: cashier, loanId: id, now: LATER, data: data(1_000_000) })),
    ).rejects.toMatchObject({ code: "wrong_state" });
    await settle(repayment.id, ben);
    const detail = await getLoanDetail(handle.db, cashier, id, LATER);
    expect(detail).toMatchObject({ status: "closed", outstandingPaise: 0 });
    expect(detail.installments.every((i) => i.status === "paid")).toBe(true);
    expect((await checkFund(handle.db)).problems).toEqual([]);
    await expect(payoffQuote(handle.db, cashier, id)).rejects.toMatchObject({
      code: "wrong_state",
    });
  });
});
