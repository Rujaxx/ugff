import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import { members } from "@/lib/db/schema";
import { audit } from "@/lib/services/audit";
import { listAudit } from "@/lib/services/audit-log";
import { recordPaymentsBulk } from "@/lib/services/bulk";
import type { Viewer } from "@/lib/services/dues";
import { recordPayment } from "@/lib/services/payments";
import { updateSettings } from "@/lib/services/settings";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-08T04:30:00.000Z");

describe.skipIf(!testUrl)("audit log (AUD-02)", () => {
  let handle: DbHandle;
  let owner: Viewer;
  let president: Viewer;
  let cashier: Viewer;
  let asha: Viewer;
  let phone = 0;

  const add = async (name: string, role: Viewer["role"]) => {
    const [row] = await handle.db
      .insert(members)
      .values({
        name,
        phone: `+9198694${String(++phone).padStart(5, "0")}`,
        role,
        status: "active",
        joinedOn: "2026-12-01",
      })
      .returning({ id: members.id });
    return { id: row!.id, role };
  };
  const tx = <T>(fn: (t: Tx) => Promise<T>) => handle.db.transaction(fn);
  const actions = async (viewer: Viewer, filters: Partial<Parameters<typeof listAudit>[1]> = {}) =>
    (await listAudit(handle.db, { viewer, ...filters })).items.flatMap((i) =>
      i.kind === "entry" ? [i.entry.action] : [i.summary?.action ?? "batch"],
    );

  beforeAll(async () => {
    handle = createDb(testUrl!);
  });

  beforeEach(async () => {
    await resetDatabase(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    await seedContributionRules(handle.db);
    owner = await add("Olive", "owner");
    president = await add("Priya", "president");
    cashier = await add("Chetan", "cashier");
    asha = await add("Asha", "member");
    await tx((t) =>
      updateSettings(t, { actorId: owner.id, changes: { requireMemberConfirmation: false } }),
    );
    await tx((t) =>
      recordPayment(t, {
        actorId: cashier.id,
        now: NOW,
        data: { memberId: asha.id, amountPaise: 100000, method: "cash", paidOn: "2026-12-08" },
      }),
    );
    await tx((t) =>
      audit.log(t, { actorId: null, action: "auth.login_failed", entityType: "members" }),
    );
    await tx((t) =>
      audit.log(t, { actorId: asha.id, action: "auth.login", entityType: "members" }),
    );
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("shows the Owner everything", async () => {
    const seen = await actions(owner);
    expect(seen).toEqual(
      expect.arrayContaining([
        "settings.update",
        "payment.record",
        "auth.login_failed",
        "auth.login",
      ]),
    );
  });

  it("shows the President loans, expenses, payments, corrections and member changes only", async () => {
    await tx((t) =>
      audit.log(t, { actorId: owner.id, action: "member.update", entityType: "members" }),
    );
    const seen = await actions(president);
    expect(seen).toContain("payment.record");
    expect(seen).toContain("member.update");
    expect(seen).not.toContain("settings.update");
    expect(seen).not.toContain("auth.login");
    expect(seen).not.toContain("auth.login_failed");
  });

  it("shows the Cashier and a member only their own actions", async () => {
    expect(await actions(cashier)).toEqual(["payment.record"]);
    expect(await actions(asha)).toEqual(["auth.login"]);
    // Asking for someone else's actions changes nothing.
    expect(await actions(asha, { actorId: cashier.id })).toEqual(["auth.login"]);
  });

  it("filters by entity, actor and date", async () => {
    expect(await actions(owner, { entity: "payments" })).toEqual(["payment.record"]);
    expect(await actions(owner, { entity: "settings" })).toEqual(["settings.update"]);
    expect((await actions(owner, { entity: "logins" })).sort()).toEqual([
      "auth.login",
      "auth.login_failed",
    ]);
    expect(await actions(owner, { actorId: cashier.id })).toEqual(["payment.record"]);
    expect(await actions(owner, { from: "2999-01-01" })).toEqual([]);
    expect(await actions(owner, { to: "2000-01-01" })).toEqual([]);
    const today = new Date().toISOString().slice(0, 10);
    expect((await actions(owner, { from: today, to: today })).length).toBeGreaterThan(0);
  });

  it("says who and what in data: actor, member, amount, before and after", async () => {
    const { items } = await listAudit(handle.db, { viewer: owner, entity: "payments" });
    const first = items[0];
    expect(first).toMatchObject({ kind: "entry" });
    if (first?.kind !== "entry") throw new Error("expected an entry");
    expect(first.entry).toMatchObject({
      actor: { name: "Chetan" },
      subjectName: "Asha",
      amountPaise: 100000,
      before: null,
    });
    expect(first.entry.after).toMatchObject({ amountPaise: 100000, method: "cash" });
    const [settings] = (await listAudit(handle.db, { viewer: owner, entity: "settings" })).items;
    if (settings?.kind !== "entry") throw new Error("expected an entry");
    expect(settings.entry.before).not.toBeNull();
    expect(settings.entry.after).not.toBeNull();
  });

  it("groups a bulk entry into one batch with its items", async () => {
    const outcome = await recordPaymentsBulk(handle.db, {
      actorId: cashier.id,
      now: NOW,
      items: [
        { memberId: asha.id, amountPaise: 10000, method: "cash", paidOn: "2026-12-08" },
        { memberId: owner.id, amountPaise: 10000, method: "cash", paidOn: "2026-12-08" },
        { memberId: president.id, amountPaise: 10000, method: "cash", paidOn: "2026-12-08" },
      ],
    });
    expect(outcome.succeeded).toBe(3);
    const { items } = await listAudit(handle.db, { viewer: owner, entity: "payments" });
    const batches = items.filter((i) => i.kind === "batch");
    expect(batches).toHaveLength(1);
    const batch = batches[0]!;
    if (batch.kind !== "batch") throw new Error("expected a batch");
    expect(batch.batchId).toBe(outcome.batchId);
    expect(batch.count).toBe(3);
    expect(batch.summary?.action).toBe("payment.bulk_record");
    // The three payments are inside the batch, not listed again beside it.
    expect(items.filter((i) => i.kind === "entry")).toHaveLength(1);
  });

  it("pages with a cursor", async () => {
    const first = await listAudit(handle.db, { viewer: owner, limit: 2 });
    expect(first.items.length).toBeGreaterThan(0);
    expect(first.nextBefore).not.toBeNull();
    const second = await listAudit(handle.db, {
      viewer: owner,
      limit: 50,
      before: first.nextBefore!,
    });
    const ids = (r: typeof first) =>
      r.items.flatMap((i) => (i.kind === "entry" ? [i.entry.id] : []));
    expect(ids(second).filter((id) => ids(first).includes(id))).toEqual([]);
  });
});
