import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import { members } from "@/lib/db/schema";
import { fileChargeOf } from "@/lib/loan-fee";
import { equalSplit } from "@/lib/loan-schedule";
import { setOpeningBalance } from "@/lib/services/cashbook";
import type { Viewer } from "@/lib/services/dues";
import { decideLoan, disburseLoan, requestLoan } from "@/lib/services/loans";
import { adjustAccount } from "@/lib/services/member-account";
import { memberFigures } from "@/lib/services/member-figures";
import { recordPayment } from "@/lib/services/payments";
import { updateSettings } from "@/lib/services/settings";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-08T04:30:00.000Z");

describe.skipIf(!testUrl)("the member's eight figures (AT-32)", () => {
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
        phone: `+9198690${String(++phone).padStart(5, "0")}`,
        role,
        status: "active",
      })
      .returning({ id: members.id });
    return { id: row!.id, role };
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
      updateSettings(t, { actorId: chairman.id, changes: { requireMemberConfirmation: false } }),
    );
    await tx((t) =>
      setOpeningBalance(t, { actorId: chairman.id, cashPaise: 5_000_000, bankPaise: 0 }),
    );
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("starts at zero", async () => {
    expect(await memberFigures(handle.db, asha.id, NOW)).toEqual({
      balancePaise: 0,
      loanTakenPaise: 0,
      pendingEmiCount: 0,
      pendingEmiPaise: 0,
      contributionsPaidPaise: 0,
      applications: 0,
      approved: 0,
      rejected: 0,
    });
  });

  it("counts contributions and adjustments, loans, applications and unpaid EMIs", async () => {
    await tx((t) =>
      recordPayment(t, {
        actorId: cashier.id,
        now: NOW,
        data: { memberId: asha.id, amountPaise: 100000, method: "cash", paidOn: "2026-12-03" },
      }),
    );
    await tx((t) =>
      adjustAccount(t, {
        actor: chairman,
        memberId: asha.id,
        now: NOW,
        data: { direction: "credit", amountPaise: 30000, account: "cash", reason: "Cash in" },
      }),
    );
    // First loan: approved and paid out, four installments.
    const first = await tx((t) =>
      requestLoan(t, {
        actor: asha,
        data: { requestedPaise: 400000, purpose: "Repairs", installmentsRequested: 4 },
      }),
    );
    await tx((t) =>
      decideLoan(t, {
        actor: chairman,
        loanId: first.id,
        now: NOW,
        data: {
          decision: "approve",
          approvedPaise: 400000,
          installments: equalSplit(400000 - fileChargeOf(400000), 4, "2027-01-05"),
        },
      }),
    );
    await tx((t) =>
      disburseLoan(t, {
        actor: cashier,
        loanId: first.id,
        now: NOW,
        data: { method: "cash", disbursedOn: "2026-12-08" },
      }),
    );
    const f = await memberFigures(handle.db, asha.id, NOW);
    expect(f).toMatchObject({
      balancePaise: 130000,
      contributionsPaidPaise: 100000,
      loanTakenPaise: 400000,
      pendingEmiCount: 4,
      pendingEmiPaise: 400000 - fileChargeOf(400000),
      applications: 1,
      approved: 1,
      rejected: 0,
    });
  });
});
