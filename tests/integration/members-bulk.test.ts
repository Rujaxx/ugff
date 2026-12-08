import { and, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle } from "@/lib/db/client";
import { auditLog, contributionRules, invites, members } from "@/lib/db/schema";
import { importMembers, setContributionsBulk } from "@/lib/services/member-bulk";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-08T04:30:00.000Z");
const phone = (n: number) => `98650${String(n).padStart(5, "0")}`;

describe.skipIf(!testUrl)("bulk member actions", () => {
  let handle: DbHandle;
  let ownerId: string;

  const count = async () => (await handle.db.select({ id: members.id }).from(members)).length;
  const run = (items: Record<string, unknown>[], extra: object = {}) =>
    importMembers(handle.db, { actorId: ownerId, items, now: NOW, ...extra });

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    const [row] = await handle.db
      .insert(members)
      .values({ name: "Olive", phone: `+91${phone(1)}`, role: "chairman", status: "active" })
      .returning({ id: members.id });
    ownerId = row!.id;
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  const rows = [
    { name: "Asha", phone: phone(2), email: "asha@example.in", contributionPaise: 100000 },
    { name: "Ben", phone: phone(1) },
    { name: "Cara", phone: phone(2) },
    { name: "Dev", phone: "12", role: "member" },
    { name: "Esha", phone: phone(5), email: "ASHA@example.in" },
    { name: "Farid", phone: phone(6), role: "cashier" },
  ];

  it("reviews every row without saving anything", async () => {
    const outcome = await run(rows, { dryRun: true });
    expect(outcome.results.map((r) => r.code ?? "ok")).toEqual([
      "ok",
      "phone_taken",
      "phone_taken",
      "invalid_input",
      "email_taken",
      "ok",
    ]);
    expect(outcome.links).toEqual([]);
    expect(await count()).toBe(1);
  });

  it("creates nothing while a row is bad, unless told to skip it", async () => {
    const blocked = await run(rows);
    expect(blocked).toMatchObject({ blocked: true, succeeded: 0, batchId: null });
    expect(await count()).toBe(1);

    const done = await run(rows, { skipInvalid: true, effectiveFrom: "2027-01-01" });
    expect(done).toMatchObject({ blocked: false, succeeded: 2, failed: 4 });
    expect(done.links.map((l) => l.name)).toEqual(["Asha", "Farid"]);
    expect(await count()).toBe(3);

    const batch = await handle.db.select().from(members).where(eq(members.batchId, done.batchId!));
    expect(batch.map((m) => m.status)).toEqual(["invited", "invited"]);
    expect(await handle.db.select().from(invites)).toHaveLength(2);
    const [rule] = await handle.db.select().from(contributionRules);
    expect(rule).toMatchObject({ amountPaise: 100000, effectiveFrom: "2027-01-01" });
    for (const [action, n] of [
      ["member.create", 2],
      ["invite.create", 2],
      ["member.bulk_create", 1],
    ] as const) {
      expect(
        await handle.db.select().from(auditLog).where(eq(auditLog.action, action)),
      ).toHaveLength(n);
    }
  });

  it("refuses more than 50 rows", async () => {
    const many = Array.from({ length: 51 }, (_, i) => ({ name: `M${i}`, phone: phone(100 + i) }));
    await expect(run(many)).rejects.toMatchObject({ code: "batch_too_large" });
  });

  it("changes many contributions from a chosen month, each audited", async () => {
    const people = await handle.db.select({ id: members.id }).from(members);
    const outcome = await setContributionsBulk(handle.db, {
      actorId: ownerId,
      memberIds: [...people.map((p) => p.id), "00000000-0000-4000-8000-000000000000"],
      amountPaise: 150000,
      effectiveFrom: "2027-02-01",
      now: NOW,
    });
    expect(outcome).toMatchObject({ succeeded: 3, failed: 1 });
    expect(
      await handle.db
        .select()
        .from(contributionRules)
        .where(
          and(
            eq(contributionRules.effectiveFrom, "2027-02-01"),
            eq(contributionRules.amountPaise, 150000),
          ),
        ),
    ).toHaveLength(3);
    expect(
      await handle.db.select().from(auditLog).where(eq(auditLog.action, "contribution_rule.set")),
    ).toHaveLength(3);
    const past = await setContributionsBulk(handle.db, {
      actorId: ownerId,
      memberIds: [ownerId],
      amountPaise: 150000,
      effectiveFrom: "2026-11-01",
      now: NOW,
    });
    expect(past).toMatchObject({ succeeded: 0, failed: 1 });
  });
});
