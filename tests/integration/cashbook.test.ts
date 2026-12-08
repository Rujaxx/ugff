import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as cashbookRoute } from "@/app/api/cashbook/route";
import { GET as fundRoute } from "@/app/api/fund/route";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { closeDb, createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import { members } from "@/lib/db/schema";
import { checkFund } from "@/lib/fund";
import { fundView, listCashbook, setOpeningBalance } from "@/lib/services/cashbook";
import type { Viewer } from "@/lib/services/dues";
import { verifyPayment } from "@/lib/services/payment-flow";
import { recordPayment } from "@/lib/services/payments";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-04T04:30:00.000Z");

describe.skipIf(!testUrl)("cash book and fund (AT-13 first version, AT-14)", () => {
  let handle: DbHandle;
  let chairman: Viewer;
  let cashier: Viewer;
  let asha: Viewer;
  let phone = 0;

  const add = async (name: string, role: Viewer["role"]) => {
    const [row] = await handle.db
      .insert(members)
      .values({
        name,
        phone: `+9198620${String(++phone).padStart(5, "0")}`,
        role,
        status: "active",
      })
      .returning({ id: members.id });
    return { id: row!.id, role };
  };
  const tx = <T>(fn: (t: Tx) => Promise<T>) => handle.db.transaction(fn);
  const pay = async (paidOn: string, method: "cash" | "upi", amountPaise: number) => {
    const { payment } = await tx((t) =>
      recordPayment(t, {
        actorId: cashier.id,
        now: NOW,
        data: {
          memberId: asha.id,
          amountPaise,
          method,
          reference: method === "upi" ? `ref-${++phone}` : null,
          paidOn,
        },
      }),
    );
    await tx((t) => verifyPayment(t, { paymentId: payment.id, actor: chairman, now: NOW }));
  };

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    await seedContributionRules(handle.db);
    chairman = await add("Olive", "chairman");
    cashier = await add("Chetan", "cashier");
    asha = await add("Asha", "member");
    await tx((t) =>
      setOpeningBalance(t, {
        actorId: chairman.id,
        cashPaise: 500000,
        bankPaise: 200000,
        now: NOW,
      }),
    );
    await pay("2026-12-02", "cash", 100000);
    await pay("2026-12-04", "upi", 100000);
    await pay("2026-12-03", "cash", 50000);
  });

  afterAll(async () => {
    await handle?.pool.end();
    await closeDb();
  });

  it("runs a balance per account: opening first, then by date; closing = opening + in − out", async () => {
    const cash = await listCashbook(handle.db, { viewer: cashier, account: "cash" });
    expect(cash.entries.map((e) => [e.category, e.entryDate, e.balancePaise])).toEqual([
      ["opening", "2026-12-04", 500000],
      ["contribution", "2026-12-02", 600000],
      ["contribution", "2026-12-03", 650000],
    ]);
    expect(cash.closingPaise).toBe(cash.openingPaise + cash.inPaise - cash.outPaise);
    expect(cash.closingPaise).toBe(650000);
    expect(cash.entries[1]).toMatchObject({ memberName: "Asha", sourceType: "payment" });
  });

  it("brings the balance forward when a start date hides older entries", async () => {
    const book = await listCashbook(handle.db, {
      viewer: cashier,
      account: "cash",
      from: "2026-12-03",
    });
    expect(book).toMatchObject({ openingPaise: 600000, inPaise: 50000, closingPaise: 650000 });
    expect(book.entries).toHaveLength(1);
    const until = await listCashbook(handle.db, {
      viewer: cashier,
      account: "cash",
      to: "2026-12-02",
    });
    expect(until.closingPaise).toBe(600000);
  });

  it("agrees with the fund: both accounts add up to the total (AT-13)", async () => {
    const [cash, bank] = await Promise.all(
      (["cash", "bank"] as const).map((account) =>
        listCashbook(handle.db, { viewer: chairman, account }),
      ),
    );
    const view = await fundView(handle.db, chairman);
    expect(view).toEqual({
      totalPaise: cash!.closingPaise + bank!.closingPaise,
      cashPaise: 650000,
      bankPaise: 300000,
      loansOutstandingPaise: 0,
    });
    expect((await checkFund(handle.db)).problems).toEqual([]);
  });

  it("gives a member the total only and no cash book (AT-14)", async () => {
    const call = async (route: typeof fundRoute, who: Viewer, path: string) => {
      const { token } = await createSession(handle.db, who.id);
      const response = await route(
        new Request(`http://localhost:3000${path}`, {
          headers: { cookie: `${SESSION_COOKIE}=${token}` },
        }),
        { params: Promise.resolve({}) },
      );
      return { status: response.status, body: await response.json() };
    };
    expect((await call(fundRoute, asha, "/api/fund")).body.data).toEqual({ totalPaise: 950000 });
    expect((await call(cashbookRoute, asha, "/api/cashbook")).status).toBe(403);
    expect((await call(cashbookRoute, cashier, "/api/cashbook?account=gold")).status).toBe(400);
    const bank = await call(cashbookRoute, cashier, "/api/cashbook?account=bank");
    expect(bank.body.data.closingPaise).toBe(300000);
  });
});
