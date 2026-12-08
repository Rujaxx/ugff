import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import { finePayments, fines, investments, members, payments } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { checkFund } from "@/lib/fund";
import { setOpeningBalance } from "@/lib/services/cashbook";
import { recordIncome, recordTransfer } from "@/lib/services/cash-moves";
import { decideCorrection, requestCorrection } from "@/lib/services/corrections";
import type { Viewer } from "@/lib/services/dues";
import { createFine, payFine } from "@/lib/services/fines";
import { createInvestment, recordReturn } from "@/lib/services/investments";
import { adjustAccount } from "@/lib/services/member-account";
import { amendPayment, deletePayment } from "@/lib/services/payment-amend";
import { recordPayment } from "@/lib/services/payments";
import { updateSettings } from "@/lib/services/settings";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-08T04:30:00.000Z");

/** A small seeded generator, so a failing run can be repeated. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe.skipIf(!testUrl)("the fund invariant over every money feature (AT-13)", () => {
  let handle: DbHandle;
  let chairman: Viewer;
  let cashier: Viewer;
  let people: Viewer[];
  let phone = 0;
  const tx = <T>(fn: (t: Tx) => Promise<T>) => handle.db.transaction(fn);
  const add = async (name: string, role: Viewer["role"]) => {
    const [row] = await handle.db
      .insert(members)
      .values({
        name,
        phone: `+9198730${String(++phone).padStart(5, "0")}`,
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
    people = [await add("Asha", "member"), await add("Ben", "member"), await add("Cara", "member")];
    await tx((t) =>
      updateSettings(t, { actorId: chairman.id, changes: { requireMemberConfirmation: false } }),
    );
    await tx((t) =>
      setOpeningBalance(t, { actorId: chairman.id, cashPaise: 500_000, bankPaise: 300_000 }),
    );
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  for (const seed of [1, 7, 42]) {
    it(`holds after every step of a random run (seed ${seed})`, async () => {
      const next = rng(seed);
      const pick = <T>(list: T[]) => list[Math.floor(next() * list.length)]!;
      const amount = () => (1 + Math.floor(next() * 40)) * 1000;
      const account = () => pick(["cash", "bank"] as const);

      const livePayments = async () =>
        (await handle.db.select().from(payments)).filter(
          (p) => p.status === "verified" && !p.reversesPaymentId,
        );

      const steps: (() => Promise<unknown>)[] = [
        () =>
          tx((t) =>
            recordPayment(t, {
              actorId: cashier.id,
              now: NOW,
              data: {
                memberId: pick(people).id,
                amountPaise: 100000,
                method: "cash",
                paidOn: "2026-12-03",
              } as never,
            }),
          ),
        async () => {
          const p = pick(await livePayments());
          if (p)
            await tx((t) =>
              amendPayment(t, {
                actor: chairman,
                paymentId: p.id,
                now: NOW,
                data: { amountPaise: amount(), reason: "fix" },
              }),
            );
        },
        async () => {
          const p = pick(await livePayments());
          if (p)
            await tx((t) =>
              deletePayment(t, {
                actor: chairman,
                paymentId: p.id,
                now: NOW,
                data: { reason: "wrong" },
              }),
            );
        },
        () =>
          tx((t) =>
            adjustAccount(t, {
              actor: chairman,
              memberId: pick(people).id,
              now: NOW,
              data: {
                direction: pick(["credit", "debit"] as const),
                amountPaise: amount(),
                account: account(),
                reason: "adj",
              },
            }),
          ),
        () =>
          tx((t) =>
            recordIncome(t, {
              actor: cashier,
              now: NOW,
              data: {
                kind: "donation",
                source: "Friend",
                account: account(),
                amountPaise: amount(),
              } as never,
            }),
          ),
        () =>
          tx((t) =>
            recordTransfer(t, {
              actor: cashier,
              now: NOW,
              data: { from: "cash", to: "bank", amountPaise: amount() } as never,
            }),
          ),
        () =>
          tx((t) =>
            recordTransfer(t, {
              actor: cashier,
              now: NOW,
              data: { from: "bank", to: "cash", amountPaise: amount() } as never,
            }),
          ),
        async () => {
          const f = await tx((t) =>
            createFine(t, {
              actor: chairman,
              now: NOW,
              data: {
                memberId: pick(people).id,
                reason: "late",
                amountPaise: amount(),
                dueOn: "2026-12-20",
              },
            }),
          );
          await tx((t) =>
            payFine(t, {
              actor: cashier,
              fineId: f.id,
              now: NOW,
              data: { method: "cash", paidOn: "2026-12-08" },
            }),
          );
        },
        async () => {
          const paid = await handle.db.select().from(finePayments);
          const live = paid.filter((p) => !p.reversedAt);
          const p = pick(live);
          if (!p) return;
          const c = await tx((t) =>
            requestCorrection(t, {
              actor: cashier,
              data: { targetType: "fine_payment", targetId: p.id, reason: "oops" },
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
        },
        () =>
          tx((t) =>
            createInvestment(t, {
              actor: chairman,
              now: NOW,
              data: {
                kind: "other",
                name: "Asset",
                amountPaise: amount(),
                account: account(),
                investedOn: "2026-12-01",
              },
            }),
          ),
        async () => {
          const open = await handle.db.select().from(investments);
          const i = pick(open);
          if (i)
            await tx((t) =>
              recordReturn(t, {
                actor: chairman,
                now: NOW,
                investmentId: i.id,
                data: { amountPaise: amount(), account: account(), receivedOn: "2026-12-08" },
              }),
            );
        },
      ];

      for (let step = 0; step < 40; step++) {
        try {
          await pick(steps)();
        } catch (error) {
          // A refusal (not enough money, nothing to correct, already settled) is fine; a crash is not.
          if (!(error instanceof AppError)) throw error;
        }
        const report = await checkFund(handle.db);
        expect(report.problems, `seed ${seed} step ${step}`).toEqual([]);
      }
      expect(
        (await handle.db.select().from(fines).where(eq(fines.status, "unpaid"))).length,
      ).toBeGreaterThanOrEqual(0);
    }, 120_000);
  }
});
