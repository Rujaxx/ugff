import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { auditLog, loans, members } from "@/lib/db/schema";
import { checkFund } from "@/lib/fund";
import { setOpeningBalance } from "@/lib/services/cashbook";
import type { Viewer } from "@/lib/services/dues";
import { settleLoanFromBalance } from "@/lib/services/loan-repayments";
import { decideLoan, disburseLoan, getLoanDetail, requestLoan } from "@/lib/services/loans";
import { adjustAccount } from "@/lib/services/member-account";
import { memberFigures } from "@/lib/services/member-figures";
import { deactivateMember } from "@/lib/services/members";
import { resetDatabase } from "../helpers/db";

/** AT-37: a member with an open loan cannot be deactivated; the loan can be settled from balance. */

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-08T04:30:00.000Z");

describe.skipIf(!testUrl)("settling a loan from the member's balance (AT-37)", () => {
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
        phone: `+9198620${String(++phone).padStart(5, "0")}`,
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
  const loanOf = async (who: Viewer) =>
    (await handle.db.select().from(loans).where(eq(loans.memberId, who.id)))[0]!.id;
  const credit = (who: Viewer, amountPaise: number) =>
    tx((t) =>
      adjustAccount(t, {
        actor: chairman,
        memberId: who.id,
        now: NOW,
        data: { direction: "credit", amountPaise, account: "cash", reason: "Savings" },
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
      setOpeningBalance(t, { actorId: chairman.id, cashPaise: 9_000_000, bankPaise: 0 }),
    );
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("refuses to deactivate a member who still owes a loan", async () => {
    await running(asha);
    await expect(
      tx((t) => deactivateMember(t, { memberId: asha.id, actorId: chairman.id, now: NOW })),
    ).rejects.toMatchObject({ code: "wrong_state" });
  });

  it("refuses to settle when the balance is short, and says by how much", async () => {
    await credit(asha, 600_000);
    const id = await loanOf(asha);
    await expect(
      tx((t) => settleLoanFromBalance(t, { actor: chairman, loanId: id, now: NOW })),
    ).rejects.toMatchObject({
      code: "insufficient_funds",
      message: expect.stringContaining("4,000"),
    });
    await expect(
      tx((t) => settleLoanFromBalance(t, { actor: cashier, loanId: id, now: NOW })),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("settles from the balance: loan closed, balance down, cash unchanged, fund consistent", async () => {
    const id = await loanOf(asha);
    await credit(asha, 400_000);
    const before = (await checkFund(handle.db)).balancePaise;
    const result = await tx((t) =>
      settleLoanFromBalance(t, { actor: chairman, loanId: id, now: NOW }),
    );
    expect(result.owedPaise).toBe(1_000_000);
    const detail = await getLoanDetail(handle.db, chairman, id, NOW);
    expect(detail).toMatchObject({ status: "closed", outstandingPaise: 0 });
    expect((await memberFigures(handle.db, asha.id, NOW)).balancePaise).toBe(0);
    const report = await checkFund(handle.db);
    expect(report.balancePaise).toBe(before);
    expect(report.problems).toEqual([]);
    const log = await handle.db.select().from(auditLog).where(eq(auditLog.entityId, id));
    expect(log.some((l) => l.action === "loan.settle")).toBe(true);
    await expect(
      tx((t) => settleLoanFromBalance(t, { actor: chairman, loanId: id, now: NOW })),
    ).rejects.toMatchObject({ code: "wrong_state" });
    // With nothing owed any more the member can be deactivated.
    await expect(
      tx((t) => deactivateMember(t, { memberId: asha.id, actorId: chairman.id, now: NOW })),
    ).resolves.toBeDefined();
  });

  it("settles a loan that is part repaid for what is left", async () => {
    const id = await running(ben);
    await credit(ben, 1_000_000);
    const result = await tx((t) =>
      settleLoanFromBalance(t, { actor: chairman, loanId: id, now: NOW }),
    );
    expect(result.owedPaise).toBe(1_000_000);
    expect((await checkFund(handle.db)).problems).toEqual([]);
  });
});
