import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { cashEntries, members, notifications } from "@/lib/db/schema";
import { checkFund } from "@/lib/fund";
import { listCashbook, setOpeningBalance } from "@/lib/services/cashbook";
import type { Viewer } from "@/lib/services/dues";
import { approvalQueue } from "@/lib/services/approvals";
import {
  cancelExpense,
  decideExpense,
  getExpense,
  listExpenses,
  payExpense,
  submitExpense,
} from "@/lib/services/expenses";
import { updateSettings } from "@/lib/services/settings";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-08T04:30:00.000Z");

describe.skipIf(!testUrl)("expenses (AT-10)", () => {
  let handle: DbHandle;
  let chairman: Viewer;
  let vice_chairman: Viewer;
  let cashier: Viewer;
  let asha: Viewer;
  let phone = 0;

  const add = async (name: string, role: Viewer["role"]) => {
    const [row] = await handle.db
      .insert(members)
      .values({
        name,
        phone: `+9198691${String(++phone).padStart(5, "0")}`,
        role,
        status: "active",
      })
      .returning({ id: members.id });
    return { id: row!.id, role };
  };
  const tx = <T>(fn: (t: Tx) => Promise<T>) => handle.db.transaction(fn);
  const submit = (actor: Viewer, amountPaise: number, category = "Meeting") =>
    tx((t) => submitExpense(t, { actor, data: { category, amountPaise, purpose: "Tea" } }));
  const decide = (actor: Viewer, expenseId: string) =>
    tx((t) => decideExpense(t, { actor, expenseId, now: NOW, data: { decision: "approve" } }));
  const pay = (actor: Viewer, expenseId: string, reference?: string) =>
    tx((t) =>
      payExpense(t, {
        actor,
        expenseId,
        now: NOW,
        data: reference
          ? { method: "upi", reference, paidOn: "2026-12-08" }
          : { method: "cash", paidOn: "2026-12-08" },
      }),
    );

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    chairman = await add("Olive", "chairman");
    vice_chairman = await add("Priya", "vice_chairman");
    cashier = await add("Chetan", "cashier");
    asha = await add("Asha", "member");
    await tx((t) =>
      setOpeningBalance(t, { actorId: chairman.id, cashPaise: 100000, bankPaise: 0 }),
    );
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("lets a member submit only while the setting is on", async () => {
    await expect(submit(asha, 1000)).rejects.toMatchObject({ code: "forbidden" });
    await tx((t) =>
      updateSettings(t, { actorId: chairman.id, changes: { membersCanSubmitExpenses: true } }),
    );
    const mine = await submit(asha, 1000);
    await expect(submit(asha, 1000, "Party")).rejects.toMatchObject({ code: "invalid_input" });
    await submit(cashier, 2000);
    expect(await listExpenses(handle.db, { viewer: asha })).toHaveLength(1);
    expect(await listExpenses(handle.db, { viewer: cashier })).toHaveLength(2);
    expect((await getExpense(handle.db, asha, mine.id)).fundBalancePaise).toBeNull();
    await expect(
      tx((t) => cancelExpense(t, { actor: vice_chairman, expenseId: mine.id })),
    ).rejects.toMatchObject({ code: "forbidden" });
    await tx((t) => cancelExpense(t, { actor: asha, expenseId: mine.id }));
    await expect(decide(vice_chairman, mine.id)).rejects.toMatchObject({ code: "wrong_state" });
  });

  it("is decided by the right person, within the balance", async () => {
    const own = await submit(vice_chairman, 1000);
    await expect(decide(vice_chairman, own.id)).rejects.toMatchObject({ code: "forbidden" });
    expect((await decide(chairman, own.id)).status).toBe("approved");
    const other = await submit(cashier, 1000);
    expect((await decide(chairman, other.id)).status).toBe("approved");
    const big = await submit(cashier, 200000);
    await expect(decide(vice_chairman, big.id)).rejects.toMatchObject({
      code: "insufficient_funds",
    });
    const no = await tx((t) =>
      decideExpense(t, {
        actor: vice_chairman,
        expenseId: big.id,
        data: { decision: "reject", note: "Too much" },
      }),
    );
    expect(no).toMatchObject({ status: "rejected", decisionNote: "Too much" });
  });

  it("is paid once, with one cash entry, even if tried twice at once", async () => {
    const first = await submit(cashier, 60000);
    await expect(pay(cashier, first.id)).rejects.toMatchObject({ code: "wrong_state" });
    await decide(vice_chairman, first.id);
    const second = await submit(cashier, 60000);
    await decide(vice_chairman, second.id);
    await expect(pay(asha, first.id)).rejects.toMatchObject({ code: "forbidden" });
    const tries = await Promise.allSettled([pay(cashier, first.id), pay(chairman, first.id)]);
    expect(tries.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(
      await handle.db.select().from(cashEntries).where(eq(cashEntries.sourceId, first.id)),
    ).toHaveLength(1);
    // The second was approved while there was money; it no longer covers it.
    await expect(pay(cashier, second.id)).rejects.toMatchObject({ code: "insufficient_funds" });
    const book = await listCashbook(handle.db, { viewer: cashier, account: "cash" });
    expect(book.entries.find((e) => e.category === "expense")?.memberName).toBe("Chetan");
    const report = await checkFund(handle.db);
    expect(report).toMatchObject({ problems: [], balancePaise: 40000 });
  });

  it("puts a waiting expense in its approver's queue only", async () => {
    const theirs = await submit(vice_chairman, 300);
    const other = await submit(cashier, 400);
    const ids = async (viewer: Viewer) =>
      (await approvalQueue(handle.db, viewer)).waiting
        .filter((item) => item.kind === "expense")
        .map((item) => item.id);
    expect(await ids(chairman)).toContain(theirs.id);
    expect(await ids(chairman)).toContain(other.id);
    expect(await ids(vice_chairman)).toContain(other.id);
    expect(await ids(vice_chairman)).not.toContain(theirs.id);
  });

  it("refuses a reused reference and tells the people involved", async () => {
    const a = await submit(cashier, 100);
    const b = await submit(cashier, 100);
    await decide(vice_chairman, a.id);
    await decide(vice_chairman, b.id);
    await pay(chairman, a.id, "UPI-9");
    await expect(pay(chairman, b.id, "UPI-9")).rejects.toMatchObject({ code: "duplicate_payment" });
    const told = await handle.db
      .select({ type: notifications.type })
      .from(notifications)
      .where(eq(notifications.memberId, cashier.id));
    expect(told.map((n) => n.type)).toEqual(
      expect.arrayContaining(["expense_approved", "expense_paid"]),
    );
  });
});
