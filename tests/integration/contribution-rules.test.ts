import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { closeDb, createDb, type DbHandle } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import { auditLog, contributionRules, dues, members } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import {
  contributionFor,
  resolveAmount,
  setContributionRule,
} from "@/lib/services/contribution-rules";
import { getMemberDetail, listMembers } from "@/lib/services/members";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-10T06:00:00.000Z"); // December 2026, IST

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
  return "no error";
}

describe("resolveAmount", () => {
  const rules = [
    { memberId: null, amountPaise: 500, effectiveFrom: "2024-09-01" },
    { memberId: null, amountPaise: 1000, effectiveFrom: "2024-10-01" },
    { memberId: "a", amountPaise: 2000, effectiveFrom: "2025-03-01" },
  ];
  it("takes the latest rule on or before the month", () => {
    expect(resolveAmount(rules, "b", "2024-09")).toBe(500);
    expect(resolveAmount(rules, "b", "2024-10")).toBe(1000);
    expect(resolveAmount(rules, "b", "2030-01")).toBe(1000);
  });
  it("is null before the first rule", () => {
    expect(resolveAmount(rules, "b", "2024-08")).toBeNull();
  });
  it("prefers the member's own rule from its month, the default before it", () => {
    expect(resolveAmount(rules, "a", "2025-02")).toBe(1000);
    expect(resolveAmount(rules, "a", "2025-03")).toBe(2000);
  });
});

describe.skipIf(!testUrl)("contribution rules (AT-03)", () => {
  let handle: DbHandle;
  let ownerId: string;
  let memberId: string;

  const set = (id: string, amountPaise: number, effectiveFrom: string) =>
    handle.db.transaction((tx) =>
      setContributionRule(tx, {
        memberId: id,
        amountPaise,
        effectiveFrom,
        actorId: ownerId,
        now: NOW,
      }),
    );
  const add = async (name: string, phone: string, role = "member", status = "active") => {
    const [row] = await handle.db
      .insert(members)
      .values({ name, phone, role, status })
      .returning({ id: members.id });
    return row.id;
  };

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    ownerId = await add("Chairman", "+919830000001", "chairman");
    memberId = await add("Asha", "+919830000002");
  });
  afterAll(async () => {
    await handle?.pool.end();
    await closeDb();
  });

  it("with no rules at all, a member has no amount and the Chairman is warned", async () => {
    expect(await contributionFor(handle.db, memberId, "2026-12")).toBeNull();
    const list = await listMembers(handle.db, { viewerRole: "chairman", now: NOW });
    expect(list.find((m) => m.id === memberId)?.noAmount).toBe(true);
    const detail = await getMemberDetail(handle.db, {
      memberId,
      viewerRole: "vice_chairman",
      now: NOW,
    });
    expect(detail.noAmount).toBe(true);
  });

  it("never tells the Cashier about the warning", async () => {
    const list = await listMembers(handle.db, { viewerRole: "cashier", now: NOW });
    for (const row of list) expect(Object.keys(row)).not.toContain("noAmount");
    const detail = await getMemberDetail(handle.db, { memberId, viewerRole: "cashier", now: NOW });
    expect(detail.noAmount).toBeUndefined();
  });

  it("gives the seeded structure: 500 for Sep 2024, 1,000 for Oct 2024", async () => {
    await seedContributionRules(handle.db);
    expect(await contributionFor(handle.db, memberId, "2024-09")).toBe(50_000);
    expect(await contributionFor(handle.db, memberId, "2024-10")).toBe(100_000);
    expect(await contributionFor(handle.db, memberId, "2024-08")).toBe(50_000); // the seed starts in 2000
    const list = await listMembers(handle.db, { viewerRole: "chairman", now: NOW });
    expect(list.find((m) => m.id === memberId)?.noAmount).toBe(false);
  });

  it("refuses a past month, a day that is not the 1st, and a bad amount", async () => {
    expect(await codeOf(set(memberId, 70_000, "2026-11-01"))).toBe("invalid_input");
    expect(await codeOf(set(memberId, 70_000, "2026-12-15"))).toBe("invalid_input");
    expect(await codeOf(set(memberId, 0, "2027-01-01"))).toBe("invalid_input");
    expect(await codeOf(set(memberId, 1.5, "2027-01-01"))).toBe("invalid_input");
  });

  it("sets an amount from a future month and leaves earlier months alone", async () => {
    await set(memberId, 150_000, "2027-02-01");
    expect(await contributionFor(handle.db, memberId, "2027-01")).toBe(100_000);
    expect(await contributionFor(handle.db, memberId, "2027-02")).toBe(150_000);
    expect(await contributionFor(handle.db, memberId, "2027-09")).toBe(150_000);
  });

  it("replaces a rule set twice for the same month, and audits the old amount", async () => {
    await set(memberId, 160_000, "2027-02-01");
    const rules = await handle.db
      .select()
      .from(contributionRules)
      .where(eq(contributionRules.memberId, memberId));
    expect(rules.filter((r) => r.effectiveFrom === "2027-02-01")).toHaveLength(1);
    expect(await contributionFor(handle.db, memberId, "2027-02")).toBe(160_000);
    const entries = (await handle.db.select().from(auditLog)).filter(
      (e) => e.action === "contribution_rule.set" && e.entityId === memberId,
    );
    expect(entries.at(-1)?.before).toEqual({ amountPaise: 150_000 });
    expect(entries.at(-1)?.after).toEqual({ amountPaise: 160_000, effectiveFrom: "2027-02-01" });
  });

  it("starting this month is allowed, and existing dues keep their amount", async () => {
    const other = await add("Bala", "+919830000003");
    await handle.db.insert(dues).values({
      memberId: other,
      period: "2026-12",
      amountDuePaise: 100_000,
      dueDate: "2026-12-05",
    });
    await set(other, 200_000, "2026-12-01");
    expect(await contributionFor(handle.db, other, "2026-12")).toBe(200_000);
    const [due] = await handle.db.select().from(dues).where(eq(dues.memberId, other));
    expect(due.amountDuePaise).toBe(100_000);
  });

  it("shows the default up to the member's own amount, then their own", async () => {
    const detail = await getMemberDetail(handle.db, { memberId, viewerRole: "chairman", now: NOW });
    expect(detail.contribution).toEqual([
      { amountPaise: 50_000, from: "2000-01-01" },
      { amountPaise: 100_000, from: "2024-10-01" },
      { amountPaise: 160_000, from: "2027-02-01" },
    ]);
  });

  it("refuses an inactive or unknown member", async () => {
    const gone = await add("Gone", "+919830000004", "member", "inactive");
    expect(await codeOf(set(gone, 50_000, "2027-01-01"))).toBe("wrong_state");
    expect(await codeOf(set("00000000-0000-4000-8000-000000000000", 50_000, "2027-01-01"))).toBe(
      "not_found",
    );
  });
});
