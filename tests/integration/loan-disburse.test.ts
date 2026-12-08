import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { auditLog, cashEntries, members } from "@/lib/db/schema";
import { checkFund } from "@/lib/fund";
import { fileChargeOf } from "@/lib/loan-fee";
import { equalSplit } from "@/lib/loan-schedule";
import { loansOutstanding, setOpeningBalance } from "@/lib/services/cashbook";
import type { Viewer } from "@/lib/services/dues";
import { decideLoan, disburseLoan, getLoanDetail, requestLoan } from "@/lib/services/loans";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-08T04:30:00.000Z");

describe.skipIf(!testUrl)("disbursing a loan", () => {
  let handle: DbHandle;
  let chairman: Viewer;
  let vice_chairman: Viewer;
  let cashier: Viewer;
  let asha: Viewer;
  let ben: Viewer;
  let cara: Viewer;
  let phone = 0;
  const ids: Record<string, string> = {};

  const add = async (name: string, role: Viewer["role"]) => {
    const [row] = await handle.db
      .insert(members)
      .values({
        name,
        phone: `+9198680${String(++phone).padStart(5, "0")}`,
        role,
        status: "active",
      })
      .returning({ id: members.id });
    return { id: row!.id, role };
  };
  const tx = <T>(fn: (t: Tx) => Promise<T>) => handle.db.transaction(fn);
  const ask = async (actor: Viewer) =>
    (
      await tx((t) =>
        requestLoan(t, {
          actor,
          data: { requestedPaise: 400000, purpose: "Repairs", installmentsRequested: 4 },
        }),
      )
    ).id;
  const approve = (loanId: string) =>
    tx((t) =>
      decideLoan(t, {
        actor: vice_chairman,
        loanId,
        now: NOW,
        data: {
          decision: "approve",
          approvedPaise: 400000,
          installments: equalSplit(400000 - fileChargeOf(400000), 4, "2027-01-05"),
        },
      }),
    );
  const disburse = (loanId: string, actor: Viewer = cashier, disbursedOn = "2026-12-08") =>
    tx((t) => disburseLoan(t, { actor, loanId, now: NOW, data: { method: "cash", disbursedOn } }));

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    chairman = await add("Olive", "chairman");
    vice_chairman = await add("Priya", "vice_chairman");
    cashier = await add("Chetan", "cashier");
    asha = await add("Asha", "member");
    ben = await add("Ben", "member");
    cara = await add("Cara", "member");
    await tx((t) =>
      setOpeningBalance(t, { actorId: chairman.id, cashPaise: 500000, bankPaise: 0 }),
    );
    ids.asha = await ask(asha);
    ids.ben = await ask(ben);
    ids.cara = await ask(cara);
    await approve(ids.asha);
    await approve(ids.ben);
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("needs an approved loan, a staff recorder and a sensible date", async () => {
    await expect(disburse(ids.cara!)).rejects.toMatchObject({ code: "wrong_state" });
    await expect(disburse(ids.asha!, asha)).rejects.toMatchObject({ code: "forbidden" });
    await expect(disburse(ids.asha!, cashier, "2026-12-09")).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(disburse(ids.asha!, cashier, "2026-12-07")).rejects.toMatchObject({
      code: "invalid_input",
    });
  });

  it("cannot overspend when two are paid out at once", async () => {
    const both = await Promise.allSettled([disburse(ids.asha!), disburse(ids.ben!)]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(both.find((r) => r.status === "rejected")).toMatchObject({
      reason: { code: "insufficient_funds" },
    });
    const out = await handle.db
      .select()
      .from(cashEntries)
      .where(eq(cashEntries.category, "loan_out"));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      direction: "out",
      account: "cash",
      amountPaise: 400000,
      sourceType: "loan",
    });
    expect((await checkFund(handle.db)).problems).toEqual([]);
    expect(await loansOutstanding(handle.db)).toBe(380000);
    const fee = await handle.db
      .select()
      .from(cashEntries)
      .where(eq(cashEntries.category, "file_charge"));
    expect(fee).toHaveLength(1);
    expect(fee[0]).toMatchObject({ direction: "in", amountPaise: 20000, sourceType: "loan" });
    const detail = await getLoanDetail(handle.db, cashier, out[0]!.sourceId!, NOW);
    expect(detail).toMatchObject({
      status: "disbursed",
      outstandingPaise: 380000,
      fileChargePaise: 20000,
      netPaise: 380000,
    });
    await expect(disburse(out[0]!.sourceId!)).rejects.toMatchObject({ code: "wrong_state" });
    expect(
      await handle.db.select().from(auditLog).where(eq(auditLog.action, "loan.disburse")),
    ).toHaveLength(1);
  });
});
