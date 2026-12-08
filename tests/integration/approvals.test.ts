import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import { members } from "@/lib/db/schema";
import { approvalQueue } from "@/lib/services/approvals";
import {
  disputePayment,
  rejectPayment,
  verifyPayment,
  type Actor,
} from "@/lib/services/payment-flow";
import { recordPayment } from "@/lib/services/payments";
import { updateSettings } from "@/lib/services/settings";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-04T04:30:00.000Z");

describe.skipIf(!testUrl)("approvals queue: payments", () => {
  let handle: DbHandle;
  let chairman: Actor;
  let vice_chairman: Actor;
  let cashier: Actor;
  let asha: Actor;
  let phone = 0;

  const add = async (name: string, role: Actor["role"]) => {
    const [row] = await handle.db
      .insert(members)
      .values({
        name,
        phone: `+9198610${String(++phone).padStart(5, "0")}`,
        role,
        status: "active",
      })
      .returning({ id: members.id });
    return { id: row!.id, role };
  };
  const tx = <T>(fn: (t: Tx) => Promise<T>) => handle.db.transaction(fn);
  const record = async (by: Actor) =>
    (
      await tx((t) =>
        recordPayment(t, {
          actorId: by.id,
          now: NOW,
          data: { memberId: asha.id, amountPaise: 100000, method: "cash", paidOn: "2026-12-03" },
        }),
      )
    ).payment.id;

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    await seedContributionRules(handle.db);
    chairman = await add("Olive", "chairman");
    vice_chairman = await add("Priya", "vice_chairman");
    cashier = await add("Chetan", "cashier");
    asha = await add("Asha", "member");
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("is for the Chairman and Vice Chairman only", async () => {
    for (const viewer of [cashier, asha]) {
      await expect(approvalQueue(handle.db, viewer)).rejects.toMatchObject({ code: "forbidden" });
    }
    await expect(approvalQueue(handle.db, chairman)).resolves.toBeDefined();
  });

  it("lists pending payments, and keeps the viewer's own recording out of reach", async () => {
    const byCashier = await record(cashier);
    const byPresident = await record(vice_chairman);

    const queue = await approvalQueue(handle.db, vice_chairman);
    const find = (id: string) => queue.waiting.find((i) => i.id === id)!;
    expect(find(byCashier)).toMatchObject({
      memberName: "Asha",
      requestedByName: "Chetan",
      selectable: true,
      ownRecording: false,
    });
    expect(find(byPresident)).toMatchObject({ selectable: false, ownRecording: true });

    // With confirmation off there is no self-approval rule left to apply.
    await tx((t) =>
      updateSettings(t, { actorId: chairman.id, changes: { requireMemberConfirmation: false } }),
    );
    const off = await approvalQueue(handle.db, vice_chairman);
    expect(off.waiting.find((i) => i.id === byPresident)).toMatchObject({ selectable: true });
    await tx((t) =>
      updateSettings(t, { actorId: chairman.id, changes: { requireMemberConfirmation: true } }),
    );
  });

  it("drops decided payments and shows a disputed verified one apart", async () => {
    const verified = await record(cashier);
    const rejected = await record(cashier);
    await tx((t) => verifyPayment(t, { paymentId: verified, actor: vice_chairman, now: NOW }));
    await tx((t) =>
      rejectPayment(t, { paymentId: rejected, actor: vice_chairman, reason: "wrong", now: NOW }),
    );
    let queue = await approvalQueue(handle.db, vice_chairman);
    const ids = [...queue.waiting, ...queue.disputed].map((i) => i.id);
    expect(ids).not.toContain(verified);
    expect(ids).not.toContain(rejected);

    await tx((t) => disputePayment(t, { paymentId: verified, actor: asha, note: "not mine" }));
    queue = await approvalQueue(handle.db, vice_chairman);
    expect(queue.disputed.find((i) => i.id === verified)).toMatchObject({
      disputed: true,
      selectable: false,
    });
  });
});
