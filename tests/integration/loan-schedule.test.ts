import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { loanInstallments, members } from "@/lib/db/schema";
import { setOpeningBalance } from "@/lib/services/cashbook";
import type { Viewer } from "@/lib/services/dues";
import { decideLoan, disburseLoan, requestLoan } from "@/lib/services/loans";
import { resetDatabase } from "../helpers/db";

/** AT-34: the schedule is made at payout, from the Chairman's date or a month after the payout. */

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-08T04:30:00.000Z");

describe.skipIf(!testUrl)("loan schedule starts at payout (AT-34)", () => {
  let handle: DbHandle;
  let chairman: Viewer;
  let cashier: Viewer;
  const people: Viewer[] = [];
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
  const approved = async (who: Viewer, firstDueOn?: string, count = 4) => {
    const loan = await tx((t) =>
      requestLoan(t, {
        actor: who,
        data: { requestedPaise: 1_000_000, purpose: "Repairs", installmentsRequested: count },
      }),
    );
    await tx((t) =>
      decideLoan(t, {
        actor: chairman,
        loanId: loan.id,
        now: NOW,
        data: {
          decision: "approve",
          approvedPaise: 1_000_000,
          installments: count,
          ...(firstDueOn ? { firstDueOn } : {}),
        },
      }),
    );
    return loan.id;
  };
  const pay = (loanId: string, disbursedOn: string, now = NOW) =>
    tx((t) =>
      disburseLoan(t, {
        actor: cashier,
        loanId,
        now,
        data: { method: "cash", disbursedOn },
      }),
    );
  const scheduleOf = async (loanId: string) =>
    (
      await handle.db
        .select()
        .from(loanInstallments)
        .where(eq(loanInstallments.loanId, loanId))
        .orderBy(loanInstallments.seq)
    ).map((r) => [r.dueDate, r.amountPaise] as const);

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    chairman = await add("Olive", "chairman");
    cashier = await add("Chetan", "cashier");
    for (const name of ["Asha", "Ben", "Cara", "Dev"]) people.push(await add(name, "member"));
    await tx((t) =>
      setOpeningBalance(t, { actorId: chairman.id, cashPaise: 9_000_000, bankPaise: 0 }),
    );
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("makes no schedule at approval, and makes it at payout a month after the payout date", async () => {
    const id = await approved(people[0]!);
    expect(await scheduleOf(id)).toEqual([]);
    await pay(id, "2026-12-08");
    // 10,000 is repaid (9,500 is received, the 5% is in the installments): four of 2,500.
    expect(await scheduleOf(id)).toEqual([
      ["2027-01-08", 250_000],
      ["2027-02-08", 250_000],
      ["2027-03-08", 250_000],
      ["2027-04-08", 250_000],
    ]);
  });

  it("uses the Chairman's first date when one was chosen", async () => {
    const id = await approved(people[1]!, "2027-01-20", 2);
    await pay(id, "2026-12-08");
    expect((await scheduleOf(id)).map(([date]) => date)).toEqual(["2027-01-20", "2027-02-20"]);
  });

  it("refuses a payout that is not before the chosen first date", async () => {
    const id = await approved(people[2]!, "2026-12-08", 2);
    await expect(pay(id, "2026-12-08")).rejects.toMatchObject({
      code: "invalid_input",
      field: "disbursedOn",
    });
    expect(await scheduleOf(id)).toEqual([]);
  });

  it("keeps the day of the month, or the last day of a shorter month", async () => {
    const id = await approved(people[3]!, undefined, 2);
    await pay(id, "2026-12-31", new Date("2026-12-31T04:30:00.000Z"));
    expect((await scheduleOf(id)).map(([date]) => date)).toEqual(["2027-01-31", "2027-02-28"]);
  });
});
