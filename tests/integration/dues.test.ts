import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as duesRoute } from "@/app/api/dues/route";
import { GET as summaryRoute } from "@/app/api/dues/summary/route";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { closeDb, createDb, type DbHandle } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import { dues, members, paymentAllocations, payments } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { setContributionRule } from "@/lib/services/contribution-rules";
import { dueDateFor, dueStatusFor, duesSummary, ensureDues, listDues } from "@/lib/services/dues";
import { updateSettings } from "@/lib/services/settings";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
/** 4 Dec 2026, 10:00 IST: before the 5th. */
const DEC_4 = new Date("2026-12-04T04:30:00.000Z");
/** 5 Dec 2026 23:30 IST: the last on-time moment. */
const DEC_5_LATE = new Date("2026-12-05T18:00:00.000Z");
/** 6 Dec 2026 00:30 IST: overdue. */
const DEC_6 = new Date("2026-12-05T19:00:00.000Z");

describe("dueDateFor and dueStatusFor", () => {
  it("puts the due date on the due day, and never past the month's end", () => {
    expect(dueDateFor({ year: 2026, month: 12 }, 5)).toBe("2026-12-05");
    expect(dueDateFor({ year: 2026, month: 2 }, 31)).toBe("2026-02-28");
  });

  const due = { period: "2026-12", amountDuePaise: 100000, dueDate: "2026-12-05" };
  it("is upcoming before the month starts", () => {
    expect(dueStatusFor(due, 0, "2026-11-30")).toBe("upcoming");
  });
  it("is due from the 1st, still on time on the 5th, overdue from the 6th", () => {
    expect(dueStatusFor(due, 0, "2026-12-01")).toBe("due");
    expect(dueStatusFor(due, 0, "2026-12-05")).toBe("due");
    expect(dueStatusFor(due, 0, "2026-12-06")).toBe("overdue");
  });
  it("is partial when something is paid and it is still on time", () => {
    expect(dueStatusFor(due, 40000, "2026-12-03")).toBe("partial");
  });
  it("stays overdue after the due date even when part is paid", () => {
    expect(dueStatusFor(due, 40000, "2026-12-09")).toBe("overdue");
  });
  it("is paid once the amount is covered, whatever the date", () => {
    expect(dueStatusFor(due, 100000, "2026-12-20")).toBe("paid");
    expect(dueStatusFor(due, 100000, "2026-11-01")).toBe("paid");
  });
});

describe.skipIf(!testUrl)("dues (AT-03, AT-04)", () => {
  let handle: DbHandle;
  let ownerId: string;
  let asha: string;
  let ravi: string;
  let invited: string;
  let inactive: string;
  let cashier: string;
  const tokens: Record<string, string> = {};
  let phoneSeq = 0;

  const add = async (name: string, role = "member", status = "active", joinedOn?: string) => {
    const [row] = await handle.db
      .insert(members)
      .values({
        name,
        phone: `+9198400${String(++phoneSeq).padStart(5, "0")}`,
        role,
        status,
        joinedOn,
      })
      .returning({ id: members.id });
    return row.id;
  };

  const duesOf = (period: string) => handle.db.select().from(dues).where(eq(dues.period, period));

  async function pay(memberId: string, dueId: string, amount: number, status = "verified") {
    await handle.db.transaction(async (tx) => {
      const [payment] = await tx
        .insert(payments)
        .values({
          memberId,
          amountPaise: amount,
          method: "cash",
          paidOn: "2026-12-02",
          status,
          recordedBy: ownerId,
        })
        .returning({ id: payments.id });
      await tx
        .insert(paymentAllocations)
        .values({ paymentId: payment.id, dueId, amountPaise: amount });
    });
  }

  const api = (route: typeof duesRoute, who: string, query = "") =>
    route(
      new Request(`http://localhost:3000/api/dues${query}`, {
        headers: { cookie: `${SESSION_COOKIE}=${tokens[who]}` },
      }),
    );

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    await seedContributionRules(handle.db);
    ownerId = await add("Chairman", "chairman");
    cashier = await add("Cleo Cashier", "cashier");
    asha = await add("Asha");
    ravi = await add("Ravi");
    invited = await add("Invited Ina", "member", "invited");
    inactive = await add("Inactive Ian", "member", "inactive");
    // Ravi has his own amount from December 2026.
    await handle.db.transaction((tx) =>
      setContributionRule(tx, {
        memberId: ravi,
        amountPaise: 200000,
        effectiveFrom: "2026-12-01",
        actorId: ownerId,
        now: DEC_4,
      }),
    );
    for (const [key, id] of Object.entries({ asha, ravi, cashier, chairman: ownerId })) {
      tokens[key] = (await createSession(handle.db, id)).token;
    }
  });
  afterAll(async () => {
    await handle?.pool.end();
    await closeDb();
  });

  it("creates one due per active member from the rules, and none for invited or inactive", async () => {
    const { created } = await ensureDues(handle.db, "2026-12", { now: DEC_4 });
    expect(created).toBe(4); // chairman, cashier, asha, ravi
    const rows = await duesOf("2026-12");
    const by = new Map(rows.map((row) => [row.memberId, row]));
    expect(by.get(asha)?.amountDuePaise).toBe(100000); // default Rs 1,000
    expect(by.get(ravi)?.amountDuePaise).toBe(200000); // own amount
    expect(by.has(invited)).toBe(false);
    expect(by.has(inactive)).toBe(false);
    expect(by.get(asha)?.dueDate).toBe("2026-12-05");
  });

  it("is idempotent: a second call and two at once create nothing more", async () => {
    expect((await ensureDues(handle.db, "2026-12", { now: DEC_4 })).created).toBe(0);
    const results = await Promise.all([
      ensureDues(handle.db, "2026-12", { now: DEC_4 }),
      ensureDues(handle.db, "2026-12", { now: DEC_4 }),
      ensureDues(handle.db, "2026-12", { now: DEC_4 }),
    ]);
    expect(results.reduce((n, r) => n + r.created, 0)).toBe(0);
    expect(await duesOf("2026-12")).toHaveLength(4);
  });

  it("two first calls at once still make exactly one due each", async () => {
    await Promise.all([
      ensureDues(handle.db, "2026-11", { now: DEC_4 }),
      ensureDues(handle.db, "2026-11", { now: DEC_4 }),
    ]);
    expect(await duesOf("2026-11")).toHaveLength(4);
  });

  it("uses the amount in force for that month (AT-03: Rs 500 before Oct 2024, Rs 1,000 from it)", async () => {
    // A past month is fine; the group-wide history decides the amount.
    await ensureDues(handle.db, "2024-09", { now: DEC_4 });
    await ensureDues(handle.db, "2024-10", { now: DEC_4 });
    const sep = (await duesOf("2024-09")).find((row) => row.memberId === asha);
    const oct = (await duesOf("2024-10")).find((row) => row.memberId === asha);
    expect(sep?.amountDuePaise).toBe(50000);
    expect(oct?.amountDuePaise).toBe(100000);
  });

  it("makes no due for a member with no amount, and the Chairman is told", async () => {
    // With no group default and no own rule, there is no amount for that month.
    await handle.db.execute(sql`delete from contribution_rules where member_id is null`);
    const nina = await add("No Rule Nina");
    const { created } = await ensureDues(handle.db, "2026-10", { now: DEC_4 });
    expect(created).toBe(0);
    expect((await duesOf("2026-10")).some((row) => row.memberId === nina)).toBe(false);
    const summary = await duesSummary(handle.db, {
      viewer: { id: ownerId, role: "chairman" },
      period: "2026-10",
      now: DEC_4,
    });
    expect(summary.count).toBe(0);
    expect(summary.noAmountCount).toBeGreaterThanOrEqual(1);
    // Put the rules back and take Nina out of later counts.
    await seedContributionRules(handle.db);
    await handle.db.update(members).set({ status: "inactive" }).where(eq(members.id, nina));
  });

  it("never changes an existing due when the amount changes later", async () => {
    await handle.db.transaction((tx) =>
      setContributionRule(tx, {
        memberId: asha,
        amountPaise: 300000,
        effectiveFrom: "2026-12-01",
        actorId: ownerId,
        now: DEC_4,
      }),
    );
    await ensureDues(handle.db, "2026-12", { now: DEC_4 });
    const asDue = (await duesOf("2026-12")).find((row) => row.memberId === asha);
    expect(asDue?.amountDuePaise).toBe(100000);
    // But the next month picks the new amount up.
    await ensureDues(handle.db, "2027-01", { now: DEC_4 });
    const next = (await duesOf("2027-01")).find((row) => row.memberId === asha);
    expect(next?.amountDuePaise).toBe(300000);
  });

  it("only goes 3 months ahead", async () => {
    await ensureDues(handle.db, "2027-03", { now: DEC_4 });
    await expect(ensureDues(handle.db, "2027-04", { now: DEC_4 })).rejects.toBeInstanceOf(AppError);
  });

  it("follows the due day setting", async () => {
    await handle.db.transaction((tx) =>
      updateSettings(tx, { actorId: ownerId, changes: { dueDay: 10 } }),
    );
    await ensureDues(handle.db, "2027-02", { now: DEC_4 });
    const row = (await duesOf("2027-02"))[0];
    expect(row.dueDate).toBe("2027-02-10");
    await handle.db.transaction((tx) =>
      updateSettings(tx, { actorId: ownerId, changes: { dueDay: 5 } }),
    );
  });

  it("skips months before a member joined", async () => {
    const late = await add("Late Joiner", "member", "active", "2027-01-15");
    await ensureDues(handle.db, "2026-12", { now: DEC_4 });
    expect((await duesOf("2026-12")).some((row) => row.memberId === late)).toBe(false);
    await ensureDues(handle.db, "2027-01", { now: DEC_4 });
    expect((await duesOf("2027-01")).some((row) => row.memberId === late)).toBe(true);
  });

  describe("status and amounts paid", () => {
    it("counts only verified payments, and shows balance and status", async () => {
      const [ashaDue] = (await duesOf("2026-12")).filter((row) => row.memberId === asha);
      await pay(asha, ashaDue.id, 30000, "pending_verification"); // not counted
      let rows = await listDues(handle.db, {
        viewer: { id: ownerId, role: "chairman" },
        period: "2026-12",
        now: DEC_4,
      });
      let row = rows.find((r) => r.memberId === asha)!;
      expect(row.paidPaise).toBe(0);
      expect(row.status).toBe("due");

      await pay(asha, ashaDue.id, 40000, "verified");
      rows = await listDues(handle.db, {
        viewer: { id: ownerId, role: "chairman" },
        period: "2026-12",
        now: DEC_4,
      });
      row = rows.find((r) => r.memberId === asha)!;
      expect(row).toMatchObject({ paidPaise: 40000, balancePaise: 60000, status: "partial" });
    });

    it("is on time through the 5th and overdue from the 6th", async () => {
      const at = async (now: Date) =>
        (
          await listDues(handle.db, {
            viewer: { id: ownerId, role: "chairman" },
            period: "2026-12",
            now,
          })
        ).find((r) => r.memberId === ravi)!.status;
      expect(await at(DEC_4)).toBe("due");
      expect(await at(DEC_5_LATE)).toBe("due");
      expect(await at(DEC_6)).toBe("overdue");
    });

    it("shows a future month as upcoming and a fully paid one as paid", async () => {
      const rows = await listDues(handle.db, {
        viewer: { id: ownerId, role: "chairman" },
        period: "2027-01",
        now: DEC_4,
      });
      expect(rows.every((r) => r.status === "upcoming")).toBe(true);
      const [raviDue] = (await duesOf("2026-12")).filter((row) => row.memberId === ravi);
      await pay(ravi, raviDue.id, 200000);
      const dec = await listDues(handle.db, {
        viewer: { id: ownerId, role: "chairman" },
        period: "2026-12",
        now: DEC_6,
      });
      expect(dec.find((r) => r.memberId === ravi)?.status).toBe("paid");
    });
  });

  describe("who sees what (AT-04)", () => {
    it("lets staff see everyone, and filter to one member", async () => {
      const all = await listDues(handle.db, {
        viewer: { id: cashier, role: "cashier" },
        period: "2026-12",
        now: DEC_4,
      });
      expect(new Set(all.map((r) => r.memberId)).size).toBeGreaterThan(2);
      const one = await listDues(handle.db, {
        viewer: { id: cashier, role: "cashier" },
        period: "2026-12",
        memberId: asha,
        now: DEC_4,
      });
      expect(one.map((r) => r.memberId)).toEqual([asha]);
    });

    it("gives a member only their own, whatever memberId they send", async () => {
      const rows = await listDues(handle.db, {
        viewer: { id: asha, role: "member" },
        period: "2026-12",
        memberId: ravi,
        now: DEC_4,
      });
      expect(rows.map((r) => r.memberId)).toEqual([asha]);
    });

    it("gives a member their whole history when no month is chosen, newest first", async () => {
      const rows = await listDues(handle.db, {
        viewer: { id: asha, role: "member" },
        now: DEC_4,
      });
      expect(rows.every((r) => r.memberId === asha)).toBe(true);
      expect(rows.length).toBeGreaterThan(3);
      const periods = rows.map((r) => r.period);
      expect([...periods].sort().reverse()).toEqual(periods);
    });

    it("serves the same rules over HTTP", async () => {
      const asMember = await api(duesRoute, "asha", `?period=2026-12&memberId=${ravi}`);
      expect(asMember.status).toBe(200);
      const body = (await asMember.json()).data as { memberId: string }[];
      expect(body.map((r) => r.memberId)).toEqual([asha]);

      const asStaff = await api(duesRoute, "cashier", "?period=2026-12");
      expect(((await asStaff.json()).data as unknown[]).length).toBeGreaterThan(2);

      expect((await api(duesRoute, "chairman", "?period=nope")).status).toBe(400);
      expect((await api(duesRoute, "chairman", "?memberId=nope")).status).toBe(400);
    });
  });

  describe("summary", () => {
    it("adds up expected, collected, pending and overdue for staff", async () => {
      const summary = await duesSummary(handle.db, {
        viewer: { id: ownerId, role: "chairman" },
        period: "2026-12",
        now: DEC_6,
      });
      expect(summary.count).toBe(4);
      expect(summary.expectedPaise).toBe(100000 * 3 + 200000); // chairman, cashier, asha + ravi
      expect(summary.collectedPaise).toBe(40000 + 200000);
      expect(summary.pendingPaise).toBe(summary.expectedPaise - summary.collectedPaise);
      expect(summary.paidCount).toBe(1);
      expect(summary.overdueCount).toBe(3);
      expect(summary.overduePaise).toBe(100000 + 100000 + 60000);
    });

    it("gives a member only their own numbers", async () => {
      const summary = await duesSummary(handle.db, {
        viewer: { id: asha, role: "member" },
        period: "2026-12",
        now: DEC_6,
      });
      expect(summary).toMatchObject({ count: 1, expectedPaise: 100000, collectedPaise: 40000 });
      expect(Object.keys(summary)).not.toContain("noAmountCount");
    });

    it("tells the Chairman and Vice Chairman, not the Cashier, how many have no amount", async () => {
      const chairman = await duesSummary(handle.db, {
        viewer: { id: ownerId, role: "chairman" },
        period: "2026-12",
        now: DEC_6,
      });
      expect(typeof chairman.noAmountCount).toBe("number");
      const cash = await duesSummary(handle.db, {
        viewer: { id: cashier, role: "cashier" },
        period: "2026-12",
        now: DEC_6,
      });
      expect(Object.keys(cash)).not.toContain("noAmountCount");
    });

    it("is available over HTTP", async () => {
      const res = await api(summaryRoute, "chairman", "/summary?period=2026-12");
      expect(res.status).toBe(200);
      expect((await res.json()).data.period).toBe("2026-12");
    });
  });
});
