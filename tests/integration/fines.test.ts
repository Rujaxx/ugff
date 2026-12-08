import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { auditLog, cashEntries, members, notifications } from "@/lib/db/schema";
import { checkFund } from "@/lib/fund";
import { setOpeningBalance } from "@/lib/services/cashbook";
import { decideCorrection, requestCorrection } from "@/lib/services/corrections";
import type { Viewer } from "@/lib/services/dues";
import {
  createFine,
  getFine,
  listFines,
  payFine,
  unpaidFinesTotal,
  waiveFine,
} from "@/lib/services/fines";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-08T04:30:00.000Z");

describe.skipIf(!testUrl)("fines (AT-23)", () => {
  let handle: DbHandle;
  let chairman: Viewer;
  let vice: Viewer;
  let cashier: Viewer;
  let asha: Viewer;
  let ben: Viewer;
  let phone = 0;
  const tx = <T>(fn: (t: Tx) => Promise<T>) => handle.db.transaction(fn);
  const add = async (name: string, role: Viewer["role"]) => {
    const [row] = await handle.db
      .insert(members)
      .values({
        name,
        phone: `+9198720${String(++phone).padStart(5, "0")}`,
        role,
        status: "active",
      })
      .returning({ id: members.id });
    return { id: row!.id, role };
  };
  const fine = (actor: Viewer, memberId: string, amountPaise = 20000) =>
    tx((t) =>
      createFine(t, {
        actor,
        now: NOW,
        data: { memberId, reason: "Missed the meeting", amountPaise, dueOn: "2026-12-20" },
      }),
    );
  const pay = (
    actor: Viewer,
    fineId: string,
    method: "cash" | "upi" = "cash",
    reference?: string,
  ) =>
    tx((t) =>
      payFine(t, { actor, fineId, now: NOW, data: { method, reference, paidOn: "2026-12-08" } }),
    );
  const balance = async () => (await checkFund(handle.db)).balancePaise;

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    chairman = await add("Olive", "chairman");
    vice = await add("Priya", "vice_chairman");
    cashier = await add("Chetan", "cashier");
    asha = await add("Asha", "member");
    ben = await add("Ben", "member");
    await tx((t) =>
      setOpeningBalance(t, { actorId: chairman.id, cashPaise: 100000, bankPaise: 0 }),
    );
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("fines a member, tells them, and only the Chairman or Vice Chairman can", async () => {
    const f = await fine(chairman, asha.id);
    expect(f).toMatchObject({ status: "unpaid", amountPaise: 20000 });
    const told = await handle.db
      .select()
      .from(notifications)
      .where(eq(notifications.type, "fine_created"));
    expect(told.map((n) => n.memberId)).toEqual([asha.id]);
    for (const actor of [cashier, asha]) {
      await expect(fine(actor, ben.id)).rejects.toMatchObject({ code: "forbidden" });
    }
    expect(await unpaidFinesTotal(handle.db, asha.id)).toBe(20000);
  });

  it("takes the payment: a receipt, one cash in entry, the fund moves, the fine is paid", async () => {
    const f = await fine(vice, ben.id, 30000);
    const start = await balance();
    const { receiptNo, paymentId, fine: after } = await pay(cashier, f.id);
    expect(receiptNo).toMatch(/^UGFF-2026-\d{4}$/);
    expect(after.status).toBe("paid");
    expect(await balance()).toBe(start + 30000);
    const [line] = await handle.db
      .select()
      .from(cashEntries)
      .where(eq(cashEntries.sourceId, paymentId));
    expect(line).toMatchObject({ direction: "in", category: "fine", account: "cash" });
    await expect(pay(cashier, f.id)).rejects.toMatchObject({ code: "wrong_state" });
    await expect(pay(asha, f.id)).rejects.toMatchObject({ code: "forbidden" });
    const detail = await getFine(handle.db, { viewer: ben, id: f.id });
    expect(detail.payment?.receiptNo).toBe(receiptNo);
    await expect(getFine(handle.db, { viewer: asha, id: f.id })).rejects.toMatchObject({
      code: "not_found",
    });
    expect((await checkFund(handle.db)).problems).toEqual([]);
  });

  it("needs a reference for UPI, and a paid fine is reversed only by a correction", async () => {
    const f = await fine(chairman, asha.id, 10000);
    await expect(pay(cashier, f.id, "upi")).rejects.toThrow();
    const { paymentId } = await pay(cashier, f.id, "upi", "UPI-9");
    const start = await balance();
    const c = await tx((t) =>
      requestCorrection(t, {
        actor: cashier,
        data: { targetType: "fine_payment", targetId: paymentId, reason: "Wrong member" },
      }),
    );
    await tx((t) =>
      decideCorrection(t, {
        actor: chairman,
        correctionId: c.id,
        now: NOW,
        data: { decision: "approve" },
      }),
    );
    expect(await balance()).toBe(start - 10000);
    expect((await getFine(handle.db, { viewer: chairman, id: f.id })).status).toBe("unpaid");
    // It can be paid again, and the old payment stays in the history.
    await pay(cashier, f.id);
    expect((await checkFund(handle.db)).problems).toEqual([]);
  });

  it("waives an unpaid fine with a reason, and not a paid one", async () => {
    const f = await fine(chairman, ben.id);
    const w = await tx((t) =>
      waiveFine(t, { actor: chairman, fineId: f.id, now: NOW, data: { reason: "Was ill" } }),
    );
    expect(w).toMatchObject({ status: "waived", waivedReason: "Was ill" });
    const log = await handle.db.select().from(auditLog).where(eq(auditLog.action, "fine.waive"));
    expect(log[0]!.after).toMatchObject({ reason: "Was ill", selfDecision: true });
    await expect(
      tx((t) => waiveFine(t, { actor: chairman, fineId: f.id, data: { reason: "again" } })),
    ).rejects.toMatchObject({ code: "wrong_state" });
    await expect(
      tx((t) => waiveFine(t, { actor: cashier, fineId: f.id, data: { reason: "x" } })),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("lists everyone's for staff and only their own for a member", async () => {
    expect((await listFines(handle.db, { viewer: cashier, now: NOW })).length).toBeGreaterThan(2);
    const mine = await listFines(handle.db, { viewer: asha, now: NOW });
    expect(mine.every((x) => x.memberId === asha.id)).toBe(true);
    expect(mine[0]!.status).toBe("unpaid");
  });
});
