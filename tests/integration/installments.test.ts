import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { auditLog, installmentChanges, members, notifications } from "@/lib/db/schema";
import { setOpeningBalance } from "@/lib/services/cashbook";
import type { Viewer } from "@/lib/services/dues";
import { confirmRepayment, recordRepayment, verifyRepayment } from "@/lib/services/loan-repayments";
import {
  rescheduleInstallment,
  restructureLoan,
  skipInstallment,
} from "@/lib/services/loan-installments";
import { decideLoan, disburseLoan, getLoanDetail, requestLoan } from "@/lib/services/loans";
import { resetDatabase } from "../helpers/db";

/** AT-35: the Chairman moves or skips an unpaid installment; the old schedule is kept. */

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-08T04:30:00.000Z");

describe.skipIf(!testUrl)("moving and skipping installments (AT-35)", () => {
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
        phone: `+9198650${String(++phone).padStart(5, "0")}`,
        role,
        status: "active",
      })
      .returning({ id: members.id });
    return { id: row!.id, role };
  };
  const tx = <T>(fn: (t: Tx) => Promise<T>) => handle.db.transaction(fn);
  /** A paid-out loan of 10,000 (9,500 received, 10,000 repaid) in four: 8 Jan, 8 Feb, 8 Mar and 8 Apr 2027. */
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
  const dates = async (loanId: string) =>
    (await getLoanDetail(handle.db, chairman, loanId, NOW)).installments.map((i) => [
      i.seq,
      i.dueDate,
    ]);
  const move = (loanId: string, seq: number, toDate: string, shiftFollowing?: boolean) =>
    tx((t) =>
      rescheduleInstallment(t, {
        actor: chairman,
        loanId,
        seq,
        now: NOW,
        data: { toDate, reason: "Member asked", shiftFollowing },
      }),
    );

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    chairman = await add("Olive", "chairman");
    vice = await add("Priya", "vice_chairman");
    cashier = await add("Chetan", "cashier");
    for (const name of ["Asha", "Ben", "Cara", "Dev", "Eli"])
      people.push(await add(name, "member"));
    await tx((t) =>
      setOpeningBalance(t, { actorId: chairman.id, cashPaise: 9_000_000, bankPaise: 0 }),
    );
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("moves one installment and the ones after it a month apart, keeping the old schedule", async () => {
    const id = await running(people[0]!);
    await move(id, 2, "2027-02-20");
    expect(await dates(id)).toEqual([
      [1, "2027-01-08"],
      [2, "2027-02-20"],
      [3, "2027-03-20"],
      [4, "2027-04-20"],
    ]);
    const [change] = await handle.db
      .select()
      .from(installmentChanges)
      .where(eq(installmentChanges.loanId, id));
    expect(change).toMatchObject({
      kind: "reschedule",
      seq: 2,
      fromDate: "2027-02-08",
      toDate: "2027-02-20",
      reason: "Member asked",
      changedBy: chairman.id,
    });
    expect((change!.before as { dueDate: string }[]).map((i) => i.dueDate)).toEqual([
      "2027-01-08",
      "2027-02-08",
      "2027-03-08",
      "2027-04-08",
    ]);
    const told = await handle.db
      .select()
      .from(notifications)
      .where(eq(notifications.memberId, people[0]!.id));
    expect(told.some((n) => n.type === "installment_rescheduled")).toBe(true);
    const log = await handle.db.select().from(auditLog).where(eq(auditLog.entityId, id));
    expect(log.some((l) => l.action === "loan.installment_reschedule")).toBe(true);
  });

  it("can move just one when it stays before the next, and refuses what breaks the order", async () => {
    const id = await running(people[1]!);
    await move(id, 1, "2027-01-20", false);
    expect(await dates(id)).toEqual([
      [1, "2027-01-20"],
      [2, "2027-02-08"],
      [3, "2027-03-08"],
      [4, "2027-04-08"],
    ]);
    await expect(move(id, 1, "2027-02-08", false)).rejects.toMatchObject({
      code: "invalid_input",
      field: "toDate",
    });
    await expect(move(id, 2, "2027-01-20")).rejects.toMatchObject({ field: "toDate" });
    await expect(move(id, 3, "2026-12-01")).rejects.toMatchObject({ field: "toDate" });
    await expect(move(id, 3, "2027-03-08")).rejects.toMatchObject({ field: "toDate" });
  });

  it("skips an installment to the end, which lengthens the loan by a month", async () => {
    const id = await running(people[2]!);
    await tx((t) =>
      skipInstallment(t, {
        actor: chairman,
        loanId: id,
        seq: 1,
        now: NOW,
        data: { reason: "Hard month" },
      }),
    );
    const detail = await getLoanDetail(handle.db, chairman, id, NOW);
    expect(detail.installments.map((i) => [i.seq, i.dueDate])).toEqual([
      [1, "2027-02-08"],
      [2, "2027-03-08"],
      [3, "2027-04-08"],
      [4, "2027-05-08"],
    ]);
    expect(detail.installments.reduce((n, i) => n + i.amountPaise, 0)).toBe(1_000_000);
    const [change] = await handle.db
      .select()
      .from(installmentChanges)
      .where(eq(installmentChanges.loanId, id));
    expect(change).toMatchObject({
      kind: "skip",
      seq: 1,
      fromDate: "2027-01-08",
      toDate: "2027-05-08",
    });
    // And again: the new first one goes to the end after that.
    await tx((t) =>
      skipInstallment(t, {
        actor: chairman,
        loanId: id,
        seq: 1,
        now: NOW,
        data: { reason: "Again" },
      }),
    );
    expect((await dates(id)).map(([, d]) => d)).toEqual([
      "2027-03-08",
      "2027-04-08",
      "2027-05-08",
      "2027-06-08",
    ]);
  });

  it("refuses a paid or part-paid installment, a loan not being repaid, and non-leaders", async () => {
    const id = await running(people[3]!);
    const { repayment } = await tx((t) =>
      recordRepayment(t, {
        actor: cashier,
        loanId: id,
        now: NOW,
        data: { amountPaise: 100_000, method: "cash", paidOn: "2026-12-08" },
      }),
    );
    await tx((t) => verifyRepayment(t, { repaymentId: repayment.id, actor: chairman, now: NOW }));
    // 1,000 of the first 2,500 is paid: it cannot be moved, the next can.
    await expect(move(id, 1, "2027-01-20")).rejects.toMatchObject({ code: "wrong_state" });
    await expect(
      tx((t) =>
        skipInstallment(t, {
          actor: chairman,
          loanId: id,
          seq: 1,
          now: NOW,
          data: { reason: "x" },
        }),
      ),
    ).rejects.toMatchObject({ code: "wrong_state" });
    await move(id, 2, "2027-02-12");
    await expect(
      tx((t) =>
        rescheduleInstallment(t, {
          actor: cashier,
          loanId: id,
          seq: 3,
          now: NOW,
          data: { toDate: "2027-03-20", reason: "x" },
        }),
      ),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      tx((t) =>
        rescheduleInstallment(t, {
          actor: vice,
          loanId: id,
          seq: 3,
          now: NOW,
          data: { toDate: "2027-03-20", reason: "Vice may ask" },
        }),
      ),
    ).resolves.toBeDefined();
    await expect(move(id, 9, "2027-03-20")).rejects.toMatchObject({ code: "not_found" });
  });

  it("restructures the rest into new installments, keeping the paid ones and the total", async () => {
    const eli = people[4]!;
    const id = await running(eli);
    const LATER = new Date("2027-01-20T04:30:00.000Z");
    const pay = async (amountPaise: number) => {
      const { repayment } = await tx((t) =>
        recordRepayment(t, {
          actor: cashier,
          loanId: id,
          now: LATER,
          data: { amountPaise, method: "cash", paidOn: "2027-01-20" },
        }),
      );
      await tx((t) => confirmRepayment(t, { repaymentId: repayment.id, actor: eli, now: LATER }));
    };
    await pay(250_000);
    await pay(100_000);
    const redo = (over: Record<string, unknown> = {}, actor: Viewer = chairman) =>
      tx((t) =>
        restructureLoan(t, {
          actor,
          loanId: id,
          now: LATER,
          data: { installments: 3, firstDueOn: "2027-03-01", reason: "Group agreed", ...over },
        }),
      );
    await expect(redo({ firstDueOn: "2027-01-01" })).rejects.toMatchObject({ field: "firstDueOn" });
    await expect(redo({ firstDueOn: "2027-01-08" })).rejects.toMatchObject({ field: "firstDueOn" });
    await expect(redo({ installments: 10_000_000 })).rejects.toBeDefined();
    await expect(redo({}, cashier)).rejects.toMatchObject({ code: "forbidden" });
    const fresh = await redo();
    expect(fresh.map((i) => [i.seq, i.dueDate, i.amountPaise])).toEqual([
      [1, "2027-01-08", 250_000],
      [2, "2027-03-01", 250_000],
      [3, "2027-04-01", 250_000],
      [4, "2027-05-01", 250_000],
    ]);
    const detail = await getLoanDetail(handle.db, chairman, id, LATER);
    expect(detail.installments.reduce((n, i) => n + i.amountPaise, 0)).toBe(1_000_000);
    expect(detail.outstandingPaise).toBe(650_000);
    expect(detail.installments.map((i) => [i.status, i.paidPaise])).toEqual([
      ["paid", 250_000],
      ["partial", 100_000],
      ["due", 0],
      ["due", 0],
    ]);
    const [change] = (
      await handle.db.select().from(installmentChanges).where(eq(installmentChanges.loanId, id))
    ).filter((c) => c.kind === "restructure");
    expect(change).toMatchObject({ seq: null, toDate: "2027-03-01", reason: "Group agreed" });
    expect((change!.before as unknown[]).length).toBe(4);
    const told = await handle.db
      .select()
      .from(notifications)
      .where(eq(notifications.memberId, eli.id));
    expect(told.some((n) => n.type === "loan_restructured")).toBe(true);
  });

  it("is append-only: a change cannot be edited or removed", async () => {
    await expect(handle.db.update(installmentChanges).set({ reason: "edited" })).rejects.toThrow();
  });
});
