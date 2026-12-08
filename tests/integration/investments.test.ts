import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { auditLog, cashEntries, investmentEvents, investments, members } from "@/lib/db/schema";
import { checkFund } from "@/lib/fund";
import { setOpeningBalance } from "@/lib/services/cashbook";
import type { Viewer } from "@/lib/services/dues";
import {
  closeInvestment,
  createInvestment,
  getInvestment,
  investedTotal,
  listInvestments,
  recordReturn,
  updateValue,
} from "@/lib/services/investments";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-08T04:30:00.000Z");

describe.skipIf(!testUrl)("investments (AT-24, AT-33)", () => {
  let handle: DbHandle;
  let chairman: Viewer;
  let cashier: Viewer;
  let asha: Viewer;
  let phone = 0;
  const tx = <T>(fn: (t: Tx) => Promise<T>) => handle.db.transaction(fn);
  const add = async (name: string, role: Viewer["role"]) => {
    const [row] = await handle.db
      .insert(members)
      .values({
        name,
        phone: `+9198700${String(++phone).padStart(5, "0")}`,
        role,
        status: "active",
      })
      .returning({ id: members.id });
    return { id: row!.id, role };
  };
  const invest = (name: string, amountPaise: number, over = {}) =>
    tx((t) =>
      createInvestment(t, {
        actor: chairman,
        now: NOW,
        data: {
          kind: "fixed_deposit",
          name,
          amountPaise,
          account: "cash",
          investedOn: "2026-12-01",
          ...over,
        },
      }),
    );
  const balance = async () => (await checkFund(handle.db)).balancePaise;

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    chairman = await add("Olive", "chairman");
    cashier = await add("Chetan", "cashier");
    asha = await add("Asha", "member");
    await tx((t) =>
      setOpeningBalance(t, { actorId: chairman.id, cashPaise: 1_000_000, bankPaise: 0 }),
    );
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("two open at once, one closed, a return recorded against it", async () => {
    const start = await balance();
    const fd = await invest("Bank FD", 300000);
    const gold = await invest("Gold coins", 200000, { kind: "gold" });
    expect(await balance()).toBe(start - 500000);
    expect(await investedTotal(handle.db)).toBe(500000);
    const [entry] = await handle.db
      .select()
      .from(cashEntries)
      .where(eq(cashEntries.id, fd.cashEntryId));
    expect(entry).toMatchObject({
      direction: "out",
      category: "investment",
      sourceType: "investment",
      sourceId: fd.id,
    });

    await tx((t) =>
      updateValue(t, {
        actor: chairman,
        investmentId: fd.id,
        data: { valuePaise: 320000, note: "Interest added" },
      }),
    );
    await tx((t) =>
      closeInvestment(t, { actor: chairman, now: NOW, investmentId: fd.id, data: {} }),
    );
    expect(await investedTotal(handle.db)).toBe(200000);
    const back = await tx((t) =>
      recordReturn(t, {
        actor: chairman,
        now: NOW,
        investmentId: fd.id,
        data: { amountPaise: 330000, account: "bank", receivedOn: "2026-12-08" },
      }),
    );
    expect(await balance()).toBe(start - 500000 + 330000);

    const detail = await getInvestment(handle.db, { viewer: cashier, id: fd.id });
    expect(detail).toMatchObject({
      status: "closed",
      returnedPaise: 330000,
      profitPaise: 30000,
      valuePaise: 320000,
    });
    expect(detail.events.map((e) => e.kind).sort()).toEqual(["close", "return", "value"]);
    const list = await listInvestments(handle.db, { viewer: cashier });
    expect(list.find((i) => i.id === gold.id)).toMatchObject({ status: "open", profitPaise: null });
    const [ret] = await handle.db
      .select()
      .from(cashEntries)
      .where(eq(cashEntries.sourceId, back.eventId));
    expect(ret).toMatchObject({ direction: "in", category: "investment_return", account: "bank" });
    expect((await checkFund(handle.db)).problems).toEqual([]);
    const log = await handle.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityType, "investments"));
    expect(log.map((l) => l.action).sort()).toEqual([
      "investment.close",
      "investment.create",
      "investment.create",
      "investment.return",
      "investment.value",
    ]);
  });

  it("refuses more than the fund or the account holds, bad dates, and double closing", async () => {
    await expect(invest("Too big", 99_000_000)).rejects.toMatchObject({
      code: "insufficient_funds",
    });
    await expect(invest("Bank only", 400000, { account: "bank" })).rejects.toMatchObject({
      code: "insufficient_funds",
    });
    await expect(invest("Future", 100, { investedOn: "2026-12-30" })).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(invest("Backwards", 100, { maturesOn: "2026-11-01" })).rejects.toMatchObject({
      code: "invalid_input",
    });
    const [closed] = await handle.db
      .select()
      .from(investments)
      .where(eq(investments.status, "closed"));
    await expect(
      tx((t) => closeInvestment(t, { actor: chairman, investmentId: closed!.id, data: {} })),
    ).rejects.toMatchObject({ code: "wrong_state" });
  });

  it("is the Chairman's and Vice Chairman's to change; members see no details; history is fixed", async () => {
    for (const actor of [cashier, asha]) {
      await expect(
        invest("x", 100).then(() =>
          tx((t) =>
            createInvestment(t, {
              actor,
              data: {
                kind: "other",
                name: "x",
                amountPaise: 100,
                account: "cash",
                investedOn: "2026-12-01",
              },
            }),
          ),
        ),
      ).rejects.toMatchObject({ code: "forbidden" });
    }
    await expect(listInvestments(handle.db, { viewer: asha })).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(handle.db.update(investmentEvents).set({ note: "x" })).rejects.toThrow();
    await expect(handle.db.delete(investmentEvents)).rejects.toThrow();
  });
});
