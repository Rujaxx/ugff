import { and, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { auditLog, members, notifications } from "@/lib/db/schema";
import type { Viewer } from "@/lib/services/dues";
import { cancelLoan, getLoanDetail, listLoans, requestLoan } from "@/lib/services/loans";
import { updateSettings } from "@/lib/services/settings";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;

describe.skipIf(!testUrl)("loan requests", () => {
  let handle: DbHandle;
  let chairman: Viewer;
  let vice_chairman: Viewer;
  let cashier: Viewer;
  let asha: Viewer;
  let ben: Viewer;
  let cara: Viewer;
  let phone = 0;

  const add = async (name: string, role: Viewer["role"]) => {
    const [row] = await handle.db
      .insert(members)
      .values({
        name,
        phone: `+9198660${String(++phone).padStart(5, "0")}`,
        role,
        status: "active",
      })
      .returning({ id: members.id });
    return { id: row!.id, role };
  };
  const tx = <T>(fn: (t: Tx) => Promise<T>) => handle.db.transaction(fn);
  const ask = (actor: Viewer, requestedPaise = 500000, installmentsRequested = 5) =>
    tx((t) =>
      requestLoan(t, {
        actor,
        data: { requestedPaise, purpose: "School fees", installmentsRequested },
      }),
    );
  const told = async (who: Viewer, loanId: string) =>
    (
      await handle.db
        .select()
        .from(notifications)
        .where(and(eq(notifications.memberId, who.id), eq(notifications.link, `/loans/${loanId}`)))
    ).map((n) => n.type);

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
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("tells the approver of ROLE-03", async () => {
    const mine = await ask(asha);
    expect(await told(chairman, mine.id)).toEqual(["loan_requested"]);
    expect(await told(vice_chairman, mine.id)).toEqual([]);

    const byViceChairman = await ask(vice_chairman);
    expect(await told(chairman, byViceChairman.id)).toEqual(["loan_requested"]);
    const byCashier = await ask(cashier);
    expect(await told(chairman, byCashier.id)).toEqual(["loan_requested"]);
    // The Chairman decides their own too, so nobody else is told.
    const byChairman = await ask(chairman);
    expect(await told(vice_chairman, byChairman.id)).toEqual([]);
  });

  it("allows one active loan per member, also when asked twice at once", async () => {
    await expect(ask(asha)).rejects.toMatchObject({ code: "loan_active_exists" });
    const both = await Promise.allSettled([ask(ben), ask(ben)]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(both.find((r) => r.status === "rejected")).toMatchObject({
      reason: { code: "loan_active_exists" },
    });
  });

  it("applies caps only when set", async () => {
    await tx((t) =>
      updateSettings(t, {
        actorId: chairman.id,
        changes: { loanMaxAmountPaise: 1000000, loanMaxInstallments: 6 },
      }),
    );
    await expect(ask(cara, 1000001)).rejects.toMatchObject({
      code: "limit_exceeded",
      field: "requestedPaise",
    });
    await expect(ask(cara, 1000000, 7)).rejects.toMatchObject({ field: "installmentsRequested" });
    await ask(cara, 1000000, 6);
  });

  it("shows a member only their own", async () => {
    const own = await listLoans(handle.db, { viewer: asha, memberId: ben.id });
    expect(own.map((l) => l.memberName)).toEqual(["Asha"]);
    expect(own[0]!.fundsAvailable).toBeNull();
    const all = await listLoans(handle.db, { viewer: cashier });
    expect(all).toHaveLength(6);
    expect(all[0]!.fundsAvailable).toBe(false);
    const bens = all.find((l) => l.memberName === "Ben")!;
    await expect(getLoanDetail(handle.db, asha, bens.id)).rejects.toMatchObject({
      code: "not_found",
    });
    const detail = await getLoanDetail(handle.db, vice_chairman, bens.id);
    expect(detail.viewer).toMatchObject({ canDecide: true, canDisburse: false });
    expect((await getLoanDetail(handle.db, chairman, bens.id)).viewer.canDecide).toBe(true);
    expect((await getLoanDetail(handle.db, cashier, bens.id)).viewer.canDecide).toBe(false);
  });

  it("lets only the requester cancel, once, and then ask again", async () => {
    const [mine] = await listLoans(handle.db, { viewer: asha });
    const cancel = (actor: Viewer) => tx((t) => cancelLoan(t, { actor, loanId: mine!.id }));
    await expect(cancel(vice_chairman)).rejects.toMatchObject({ code: "forbidden" });
    expect((await cancel(asha)).status).toBe("cancelled");
    await expect(cancel(asha)).rejects.toMatchObject({ code: "wrong_state" });
    await ask(asha, 100000, 2);
    const rows = await handle.db.select().from(auditLog).where(eq(auditLog.action, "loan.cancel"));
    expect(rows).toHaveLength(1);
  });
});
