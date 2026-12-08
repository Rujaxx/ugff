import { and, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { auditLog, loanInstallments, members, notifications } from "@/lib/db/schema";
import { fileChargeOf } from "@/lib/loan-fee";
import { equalSplit } from "@/lib/loan-schedule";
import { setOpeningBalance } from "@/lib/services/cashbook";
import type { Viewer } from "@/lib/services/dues";
import { decideLoan, getLoanDetail, requestLoan } from "@/lib/services/loans";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-08T04:30:00.000Z");

describe.skipIf(!testUrl)("deciding a loan (AT-08)", () => {
  let handle: DbHandle;
  let chairman: Viewer;
  let vice_chairman: Viewer;
  let asha: Viewer;
  let ben: Viewer;
  let phone = 0;
  let loanId: string;

  const add = async (name: string, role: Viewer["role"]) => {
    const [row] = await handle.db
      .insert(members)
      .values({
        name,
        phone: `+9198670${String(++phone).padStart(5, "0")}`,
        role,
        status: "active",
      })
      .returning({ id: members.id });
    return { id: row!.id, role };
  };
  const tx = <T>(fn: (t: Tx) => Promise<T>) => handle.db.transaction(fn);
  const ask = async (actor: Viewer, requestedPaise: number) =>
    (
      await tx((t) =>
        requestLoan(t, {
          actor,
          data: { requestedPaise, purpose: "Repairs", installmentsRequested: 4 },
        }),
      )
    ).id;
  const approve = (
    actor: Viewer,
    id: string,
    approvedPaise: number,
    installments = equalSplit(approvedPaise - fileChargeOf(approvedPaise), 4, "2027-01-05"),
  ) =>
    tx((t) =>
      decideLoan(t, {
        actor,
        loanId: id,
        now: NOW,
        data: { decision: "approve", approvedPaise, installments },
      }),
    );

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    chairman = await add("Olive", "chairman");
    vice_chairman = await add("Priya", "vice_chairman");
    asha = await add("Asha", "member");
    ben = await add("Ben", "member");
    await tx((t) =>
      setOpeningBalance(t, { actorId: chairman.id, cashPaise: 600000, bankPaise: 0 }),
    );
    loanId = await ask(asha, 800000);
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("refuses your own request and anyone but the approver", async () => {
    const own = await ask(vice_chairman, 100000);
    await expect(approve(vice_chairman, own, 100000)).rejects.toMatchObject({
      code: "forbidden",
      status: 403,
    });
    await expect(approve(ben, loanId, 500000)).rejects.toMatchObject({ code: "forbidden" });
    // The Chairman decides anyone's, and a Vice Chairman's goes to the Chairman.
    expect((await approve(chairman, own, 100000)).status).toBe("approved");
  });

  it("lets the Chairman approve their own request, flagged in the audit log", async () => {
    const own = await ask(chairman, 100000);
    expect((await approve(chairman, own, 100000)).status).toBe("approved");
    const [entry] = await handle.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "loan.approve"), eq(auditLog.entityId, own)));
    expect(entry!.after).toMatchObject({ selfDecision: true });
  });

  it("refuses installments that do not add up, or dates out of order", async () => {
    const short = equalSplit(499900, 4, "2027-01-05");
    await expect(approve(vice_chairman, loanId, 500000, short)).rejects.toMatchObject({
      code: "installments_mismatch",
      status: 422,
    });
    const jumbled = equalSplit(500000, 4, "2027-01-05").map((i) => ({
      ...i,
      dueDate: "2027-01-05",
    }));
    await expect(approve(vice_chairman, loanId, 500000, jumbled)).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(
      approve(vice_chairman, loanId, 500000, equalSplit(500000, 4, "2026-12-01")),
    ).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("refuses more than asked, or more than the fund holds", async () => {
    await expect(approve(vice_chairman, loanId, 800100)).rejects.toMatchObject({
      code: "limit_exceeded",
    });
    await expect(approve(vice_chairman, loanId, 640000)).rejects.toMatchObject({
      code: "insufficient_funds",
      status: 422,
    });
    expect((await getLoanDetail(handle.db, vice_chairman, loanId, NOW)).status).toBe("requested");
  });

  it("approves a lower amount with its schedule, once, audited and told", async () => {
    const loan = await approve(vice_chairman, loanId, 500000);
    expect(loan).toMatchObject({
      status: "approved",
      approvedPaise: 500000,
      fileChargePaise: 25000,
      decidedBy: vice_chairman.id,
    });
    const rows = await handle.db
      .select()
      .from(loanInstallments)
      .where(eq(loanInstallments.loanId, loanId));
    expect(rows.map((r) => r.amountPaise)).toEqual([118700, 118700, 118700, 118900]);
    await expect(approve(vice_chairman, loanId, 500000)).rejects.toMatchObject({
      code: "wrong_state",
    });
    const log = await handle.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "loan.approve"), eq(auditLog.entityId, loanId)));
    expect(log).toHaveLength(1);
    const note = await handle.db
      .select()
      .from(notifications)
      .where(and(eq(notifications.memberId, asha.id), eq(notifications.type, "loan_approved")));
    expect(note).toHaveLength(1);
  });

  it("rejects with a note", async () => {
    const id = await ask(ben, 100000);
    const loan = await tx((t) =>
      decideLoan(t, {
        actor: vice_chairman,
        loanId: id,
        data: { decision: "reject", note: "Try next month" },
      }),
    );
    expect(loan).toMatchObject({ status: "rejected", decisionNote: "Try next month" });
  });
});
