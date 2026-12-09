import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { auditLog, members, notifications } from "@/lib/db/schema";
import { setOpeningBalance } from "@/lib/services/cashbook";
import type { Viewer } from "@/lib/services/dues";
import { editApproval, withdrawApproval } from "@/lib/services/loan-approval";
import { decideLoan, disburseLoan, getLoanDetail, requestLoan } from "@/lib/services/loans";
import { resetDatabase } from "../helpers/db";

/** AT-34: an approved loan can be withdrawn or changed until the payout, and not after. */

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-08T04:30:00.000Z");

describe.skipIf(!testUrl)("withdrawing and changing an approved loan (AT-34)", () => {
  let handle: DbHandle;
  let chairman: Viewer;
  let vice: Viewer;
  let cashier: Viewer;
  const people: Viewer[] = [];
  let phone = 0;

  const add = async (name: string, role: Viewer["role"]) => {
    const [row] = await handle.db
      .insert(members)
      .values({
        name,
        phone: `+9198630${String(++phone).padStart(5, "0")}`,
        role,
        status: "active",
      })
      .returning({ id: members.id });
    return { id: row!.id, role };
  };
  const tx = <T>(fn: (t: Tx) => Promise<T>) => handle.db.transaction(fn);
  const approved = async (who: Viewer) => {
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
    return loan.id;
  };
  const change = (loanId: string, actor: Viewer, over: Record<string, unknown> = {}) =>
    tx((t) =>
      editApproval(t, {
        actor,
        loanId,
        now: NOW,
        data: {
          approvedPaise: 800_000,
          installments: 5,
          firstDueOn: "2027-02-01",
          reason: "Group agreed",
          ...over,
        },
      }),
    );
  const withdraw = (loanId: string, actor: Viewer) =>
    tx((t) => withdrawApproval(t, { actor, loanId, data: { reason: "Not needed now" } }));

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    chairman = await add("Olive", "chairman");
    vice = await add("Priya", "vice_chairman");
    cashier = await add("Chetan", "cashier");
    for (const name of ["Asha", "Ben", "Cara"]) people.push(await add(name, "member"));
    await tx((t) =>
      setOpeningBalance(t, { actorId: chairman.id, cashPaise: 9_000_000, bankPaise: 0 }),
    );
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("changes the amount, count and first date; the charge follows the new amount", async () => {
    const id = await approved(people[0]!);
    const loan = await change(id, chairman);
    expect(loan).toMatchObject({
      approvedPaise: 800_000,
      fileChargePaise: 40_000,
      installmentsApproved: 5,
      firstDueOn: "2027-02-01",
    });
    const detail = await getLoanDetail(handle.db, chairman, id, NOW);
    expect(detail).toMatchObject({
      owedPaise: 800_000,
      netPaise: 760_000,
      plannedMonthlyPaise: 160_000,
    });
    const log = (await handle.db.select().from(auditLog).where(eq(auditLog.entityId, id))).find(
      (l) => l.action === "loan.approval_edit",
    );
    expect(log!.before).toMatchObject({ approvedPaise: 1_000_000, installments: 4 });
    expect(log!.after).toMatchObject({ approvedPaise: 800_000, reason: "Group agreed" });
    const told = await handle.db
      .select()
      .from(notifications)
      .where(eq(notifications.memberId, people[0]!.id));
    expect(told.some((n) => n.type === "loan_approval_changed")).toBe(true);
    // The payout then makes the schedule from the changed terms.
    await tx((t) =>
      disburseLoan(t, {
        actor: cashier,
        loanId: id,
        now: NOW,
        data: { method: "cash", disbursedOn: "2026-12-08" },
      }),
    );
    expect(
      (await getLoanDetail(handle.db, chairman, id, NOW)).installments.map((i) => i.dueDate)[0],
    ).toBe("2027-02-01");
  });

  it("refuses more than asked, a past date, and anyone but the leaders", async () => {
    const id = await approved(people[1]!);
    await expect(change(id, chairman, { approvedPaise: 1_100_000 })).rejects.toMatchObject({
      code: "limit_exceeded",
    });
    await expect(change(id, chairman, { firstDueOn: "2026-12-01" })).rejects.toMatchObject({
      field: "firstDueOn",
    });
    await expect(change(id, cashier)).rejects.toMatchObject({ code: "forbidden" });
    await expect(change(id, people[1]!)).rejects.toMatchObject({ code: "forbidden" });
    await expect(change(id, vice)).resolves.toBeDefined();
  });

  it("lets the borrower or the Chairman withdraw, tells the other side, and frees the member", async () => {
    const id = await approved(people[2]!);
    await expect(withdraw(id, cashier)).rejects.toMatchObject({ code: "forbidden" });
    await expect(withdraw(id, people[0]!)).rejects.toMatchObject({ code: "forbidden" });
    const loan = await withdraw(id, people[2]!);
    expect(loan.status).toBe("cancelled");
    const told = await handle.db
      .select()
      .from(notifications)
      .where(eq(notifications.memberId, chairman.id));
    expect(told.some((n) => n.type === "loan_withdrawn")).toBe(true);
    const log = (await handle.db.select().from(auditLog).where(eq(auditLog.entityId, id))).find(
      (l) => l.action === "loan.withdraw",
    );
    expect(log!.after).toMatchObject({ reason: "Not needed now", byBorrower: true });
    // Gone for good: nothing more can be done to it, and the member can ask again.
    await expect(withdraw(id, chairman)).rejects.toMatchObject({ code: "wrong_state" });
    await expect(change(id, chairman)).rejects.toMatchObject({ code: "wrong_state" });
    await expect(
      tx((t) =>
        requestLoan(t, {
          actor: people[2]!,
          data: { requestedPaise: 100_000, purpose: "Again", installmentsRequested: 2 },
        }),
      ),
    ).resolves.toBeDefined();
  });

  it("changes nothing after the payout", async () => {
    const id = await approved(people[0]!).catch(() => null);
    expect(id).toBeNull(); // Asha already has a running loan, so use the first one.
    const [running] = (
      await handle.db.select().from((await import("@/lib/db/schema")).loans)
    ).filter((l) => l.status === "disbursed");
    await expect(change(running!.id, chairman)).rejects.toMatchObject({ code: "wrong_state" });
    await expect(withdraw(running!.id, chairman)).rejects.toMatchObject({ code: "wrong_state" });
  });
});
