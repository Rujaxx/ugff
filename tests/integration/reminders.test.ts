import { and, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import { auditLog, members, notifications } from "@/lib/db/schema";
import type { Viewer } from "@/lib/services/dues";
import { verifyPayment } from "@/lib/services/payment-flow";
import { recordPayment } from "@/lib/services/payments";
import { ensureReminders, remindOverdue } from "@/lib/services/reminders";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
/** Noon IST on a day of December 2026. Dues fall due on the 5th. */
const december = (day: number) => new Date(Date.UTC(2026, 11, day, 6, 30));

describe.skipIf(!testUrl)("reminders (fixed IST dates)", () => {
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
        joinedOn: "2026-12-01",
      })
      .returning({ id: members.id });
    return { id: row!.id, role };
  };
  const tx = <T>(fn: (t: Tx) => Promise<T>) => handle.db.transaction(fn);
  const of = (who: Viewer, type: string) =>
    handle.db
      .select()
      .from(notifications)
      .where(and(eq(notifications.memberId, who.id), eq(notifications.type, type)));

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    await seedContributionRules(handle.db);
    chairman = await add("Olive", "chairman");
    cashier = await add("Chetan", "cashier");
    asha = await add("Asha", "member");
    ben = await add("Ben", "member");
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("says nothing more than 3 days ahead", async () => {
    expect(await ensureReminders(handle.db, december(1))).toBe(0);
  });

  it("reminds from 3 days before the due date, once", async () => {
    expect(await ensureReminders(handle.db, december(2))).toBe(4);
    expect(await ensureReminders(handle.db, december(2))).toBe(0);
    expect(await ensureReminders(handle.db, december(5))).toBe(0);
    const [note] = await of(asha, "dues_soon");
    expect(note!.params).toEqual({ amountPaise: 100000, dueDate: "05-12-2026" });
  });

  it("reminds once more when overdue, and never someone who has paid", async () => {
    const { payment } = await tx((t) =>
      recordPayment(t, {
        actorId: cashier.id,
        now: december(5),
        data: { memberId: ben.id, amountPaise: 100000, method: "cash", paidOn: "2026-12-05" },
      }),
    );
    await tx((t) => verifyPayment(t, { paymentId: payment.id, actor: chairman, now: december(5) }));
    expect(await ensureReminders(handle.db, december(6))).toBe(3);
    expect(await ensureReminders(handle.db, december(20))).toBe(0);
    expect(await of(asha, "dues_overdue")).toHaveLength(1);
    expect(await of(ben, "dues_overdue")).toHaveLength(0);
  });

  it("lets the Cashier remind overdue members at most once a day, audited", async () => {
    const send = (memberIds: string[] | undefined, day: number, actor = cashier) =>
      tx((t) => remindOverdue(t, { actor, memberIds, now: december(day) }));
    expect(await send([asha.id, ben.id], 10)).toEqual({
      sent: 1,
      alreadyReminded: 0,
      notOverdue: 1,
    });
    expect(await send(undefined, 10)).toEqual({ sent: 2, alreadyReminded: 1, notOverdue: 0 });
    expect((await send([asha.id], 11)).sent).toBe(1);
    expect(await of(asha, "dues_reminder")).toHaveLength(2);
    const rows = await handle.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "notification.remind"));
    expect(rows).toHaveLength(3);
    await expect(send(undefined, 12, asha)).rejects.toMatchObject({ code: "forbidden" });
  });
});
