import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSession, readSession } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import { auditLog, memberRoles, members } from "@/lib/db/schema";
import { updateMember, deactivateChecked } from "@/lib/services/member-admin";
import { decideExpense, submitExpense } from "@/lib/services/expenses";
import { holdersOf } from "@/lib/services/loans";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;

describe.skipIf(!testUrl)("several roles for one person (AT-28)", () => {
  let handle: DbHandle;
  let chairmanId: string;
  let phone = 0;

  const add = async (name: string, role: string) => {
    const [row] = await handle.db
      .insert(members)
      .values({
        name,
        phone: `+9198697${String(++phone).padStart(5, "0")}`,
        role,
        status: "active",
      })
      .returning({ id: members.id });
    return row!.id;
  };
  const tx = <T>(fn: (t: Tx) => Promise<T>) => handle.db.transaction(fn);
  const setRoles = (memberId: string, roles: ("vice_chairman" | "cashier" | "member")[]) =>
    tx((t) => updateMember(t, { memberId, actorId: chairmanId, changes: { roles } }));
  const rolesOf = async (memberId: string) => {
    const session = await createSession(handle.db, memberId);
    return (await readSession(handle.db, session.token))!;
  };

  beforeAll(async () => {
    handle = createDb(testUrl!);
  });
  beforeEach(async () => {
    await resetDatabase(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    await seedContributionRules(handle.db);
    chairmanId = await add("Olive", "chairman");
  });
  afterAll(async () => {
    await handle.pool.end();
  });

  it("gives one person Cashier and Vice Chairman together, shown as the higher one", async () => {
    const id = await add("Dual", "member");
    await setRoles(id, ["cashier", "vice_chairman"]);
    const [row] = await handle.db.select().from(members).where(eq(members.id, id));
    expect(row!.role).toBe("vice_chairman");
    const extra = await handle.db.select().from(memberRoles).where(eq(memberRoles.memberId, id));
    expect(extra.map((r) => r.role).sort()).toEqual(["cashier", "vice_chairman"]);
    const session = await rolesOf(id);
    expect(session.role).toBe("vice_chairman");
    expect(session.roles.sort()).toEqual(["cashier", "vice_chairman"]);
  });

  it("counts them as a holder of each role, for notices and decisions", async () => {
    const id = await add("Dual", "member");
    await setRoles(id, ["cashier", "vice_chairman"]);
    expect(await holdersOf(handle.db, "cashier")).toContain(id);
    expect(await holdersOf(handle.db, "vice_chairman")).toContain(id);
  });

  it("changes and removes roles, audited with before and after", async () => {
    const id = await add("Dual", "member");
    await setRoles(id, ["cashier", "vice_chairman"]);
    await add("Other Cashier", "cashier");
    await setRoles(id, ["vice_chairman"]);
    expect((await rolesOf(id)).roles).toEqual(["vice_chairman"]);
    await setRoles(id, ["member"]);
    const [row] = await handle.db.select().from(members).where(eq(members.id, id));
    expect(row!.role).toBe("member");
    expect(await handle.db.select().from(memberRoles).where(eq(memberRoles.memberId, id))).toEqual(
      [],
    );
    const audits = await handle.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "member.update"));
    expect(audits.length).toBe(3);
    expect(audits[0]!.after).toMatchObject({ roles: ["cashier", "vice_chairman"] });
  });

  it("keeps a Cashier in the group when the extra role is the last one", async () => {
    const id = await add("Only Cashier", "member");
    await setRoles(id, ["cashier", "vice_chairman"]);
    await expect(setRoles(id, ["vice_chairman"])).rejects.toMatchObject({ code: "last_role" });
    await expect(
      tx((t) => deactivateChecked(t, { memberId: id, actorId: chairmanId, confirm: true })),
    ).rejects.toMatchObject({ code: "last_role" });
    // With another Cashier either may step down.
    await add("Second Cashier", "cashier");
    await setRoles(id, ["vice_chairman"]);
    expect((await rolesOf(id)).roles).toEqual(["vice_chairman"]);
  });

  it("never lets them decide their own entry, whichever role they act in", async () => {
    const id = await add("Dual", "member");
    await setRoles(id, ["cashier", "vice_chairman"]);
    const actor = { id, role: "vice_chairman" as const };
    const { id: expenseId } = await tx((t) =>
      submitExpense(t, { actor, data: { category: "Meeting", amountPaise: 1000, purpose: "Tea" } }),
    );
    await expect(
      tx((t) => decideExpense(t, { actor, expenseId, data: { decision: "approve" } })),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("never changes the Chairman's roles, and a single-role change clears extras", async () => {
    await expect(setRoles(chairmanId, ["cashier"])).rejects.toMatchObject({ code: "last_owner" });
    const id = await add("Dual", "member");
    await setRoles(id, ["cashier", "vice_chairman"]);
    await add("Spare Cashier", "cashier");
    await tx((t) =>
      updateMember(t, { memberId: id, actorId: chairmanId, changes: { role: "member" } }),
    );
    expect((await rolesOf(id)).roles).toEqual(["member"]);
  });
});
