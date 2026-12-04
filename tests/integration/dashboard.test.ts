import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import { members } from "@/lib/db/schema";
import { lastExportAt, recordExport } from "@/lib/services/backup";
import { overdueMembers, ownerOverview, ownMonth, waitingFor } from "@/lib/services/dashboard";
import { ensureDues, type Viewer } from "@/lib/services/dues";
import { verifyPayment } from "@/lib/services/payment-flow";
import { recordPayment } from "@/lib/services/payments";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
/** 8 Dec 2026, after the 6th: December is overdue. */
const NOW = new Date("2026-12-08T04:30:00.000Z");

describe.skipIf(!testUrl)("role homes", () => {
  let handle: DbHandle;
  let owner: Viewer;
  let president: Viewer;
  let cashier: Viewer;
  let asha: Viewer;
  let phone = 0;

  const add = async (name: string, role: Viewer["role"], status = "active") => {
    const [row] = await handle.db
      .insert(members)
      .values({ name, phone: `+9198630${String(++phone).padStart(5, "0")}`, role, status })
      .returning({ id: members.id });
    return { id: row!.id, role };
  };
  const tx = <T>(fn: (t: Tx) => Promise<T>) => handle.db.transaction(fn);

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    await seedContributionRules(handle.db);
    owner = await add("Olive", "owner");
    president = await add("Priya", "president");
    cashier = await add("Chetan", "cashier");
    asha = await add("Asha", "member");
    await add("Newbie", "member", "invited");
    await ensureDues(handle.db, "2026-12", { now: NOW });
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("shows my month and lists who is overdue with their balance", async () => {
    const mine = await ownMonth(handle.db, asha, NOW);
    expect(mine.current).toMatchObject({ period: "2026-12", status: "overdue" });
    const names = (await overdueMembers(handle.db, NOW)).map((m) => m.name);
    expect(names).toContain("Asha");
    expect(names).not.toContain("Newbie");
  });

  it("counts only what the viewer may decide", async () => {
    const { payment } = await tx((t) =>
      recordPayment(t, {
        actorId: president.id,
        now: NOW,
        data: { memberId: asha.id, amountPaise: 100000, method: "cash", paidOn: "2026-12-07" },
      }),
    );
    expect(await waitingFor(handle.db, president, NOW)).toEqual([]);
    expect(await waitingFor(handle.db, owner, NOW)).toMatchObject([{ kind: "payment", count: 1 }]);
    await tx((t) => verifyPayment(t, { paymentId: payment.id, actor: owner, now: NOW }));
    expect((await overdueMembers(handle.db, NOW)).map((m) => m.name)).not.toContain("Asha");
  });

  it("gives the Owner the checklist and the backup reminder", async () => {
    const before = await ownerOverview(handle.db, owner, NOW);
    expect(before).toMatchObject({
      activeMembers: 4,
      totalMembers: 5,
      notJoined: 1,
      collectedPaise: 100000,
      setup: { openingBalance: false, everyoneJoined: false, contributions: true },
      backupDue: true,
    });
    await tx((t) => recordExport(t, NOW));
    expect(await lastExportAt(handle.db)).toEqual(NOW);
    expect((await ownerOverview(handle.db, owner, NOW)).backupDue).toBe(false);
    const later = new Date(NOW.getTime() + 31 * 86_400_000);
    expect((await ownerOverview(handle.db, owner, later)).backupDue).toBe(true);
    expect(cashier.role).toBe("cashier");
  });
});
