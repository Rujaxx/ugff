import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as detailRoute } from "@/app/api/members/[id]/route";
import { GET as listRoute } from "@/app/api/members/route";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { closeDb, createDb, type DbHandle } from "@/lib/db/client";
import { contributionRules, dues, members, paymentAllocations, payments } from "@/lib/db/schema";
import { dueBadge, getMemberDetail, listMembers } from "@/lib/services/members";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const ORIGIN = "http://ugff.test";
// Before and after the 5th (IST) of December 2026.
const BEFORE_DUE = new Date("2026-12-03T06:00:00.000Z");
const AFTER_DUE = new Date("2026-12-08T06:00:00.000Z");

describe.skipIf(!testUrl)("reading members", () => {
  let handle: DbHandle;
  const id = {} as Record<string, string>;

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    const add = async (key: string, name: string, role: string, phone: string, extra = {}) => {
      const [row] = await handle.db
        .insert(members)
        .values({ name, phone, role, status: "active", ...extra })
        .returning({ id: members.id });
      id[key] = row.id;
    };
    await add("chairman", "Olive Chairman", "chairman", "+919800000001", {
      email: "olive@example.com",
    });
    await add("vice_chairman", "Priya Vice Chairman", "vice_chairman", "+919800000002");
    await add("cashier", "Chitra Cashier", "cashier", "+919800000003");
    await add("asha", "Asha Verma", "member", "+919800000004", { joinedOn: "2025-01-10" });
    await add("bala", "Bala Iyer", "member", "+919800000005");
    await add("chen", "Chen Wei", "member", "+919800000006");
    await add("dev", "Dev Patel", "member", "+919800000007", { status: "inactive" });

    const due = async (member: string, period: string, dueDate: string) => {
      const [row] = await handle.db
        .insert(dues)
        .values({ memberId: id[member], period, amountDuePaise: 100_000, dueDate })
        .returning({ id: dues.id });
      return row.id;
    };
    const pay = async (member: string, dueId: string, amount: number, status: string) => {
      const [row] = await handle.db
        .insert(payments)
        .values({
          memberId: id[member],
          amountPaise: amount,
          method: "cash",
          paidOn: "2026-12-01",
          status,
          recordedBy: id.cashier,
          ...(status === "verified"
            ? { verifiedBy: id.chairman, verifiedAt: new Date(), verifiedVia: "staff" }
            : {}),
        })
        .returning({ id: payments.id });
      await handle.db
        .insert(paymentAllocations)
        .values({ paymentId: row.id, dueId, amountPaise: amount });
    };
    // Asha paid in full; Bala paid only a pending one; Chen paid part; Dev has no due.
    await pay("asha", await due("asha", "2026-12", "2026-12-05"), 100_000, "verified");
    await pay("bala", await due("bala", "2026-12", "2026-12-05"), 100_000, "pending_verification");
    await pay("chen", await due("chen", "2026-12", "2026-12-05"), 40_000, "verified");
    // Older months for Asha: November paid, October unpaid.
    await pay("asha", await due("asha", "2026-11", "2026-11-05"), 100_000, "verified");
    await due("asha", "2026-10", "2026-10-05");

    await handle.db.insert(contributionRules).values([
      { memberId: null, amountPaise: 50_000, effectiveFrom: "2024-01-01" },
      { memberId: id.asha, amountPaise: 50_000, effectiveFrom: "2024-01-01" },
      { memberId: id.asha, amountPaise: 100_000, effectiveFrom: "2024-10-01" },
    ]);
  });

  afterAll(async () => {
    await handle?.pool.end();
    await closeDb();
  });

  const byName = (list: { name: string; dues: string }[]) =>
    Object.fromEntries(list.map((m) => [m.name, m.dues]));

  describe("the dues badge", () => {
    it("works out each state from the amount, the payments and the last on-time day", () => {
      const due = { amountDuePaise: 100, dueDate: "2026-12-05" };
      expect(dueBadge(due, 100, "2026-12-09")).toBe("paid");
      expect(dueBadge(due, 150, "2026-12-09")).toBe("paid");
      expect(dueBadge(due, 0, "2026-12-05")).toBe("due");
      expect(dueBadge(due, 0, "2026-12-06")).toBe("overdue");
      expect(dueBadge(due, 40, "2026-12-05")).toBe("part");
      expect(dueBadge(due, 40, "2026-12-06")).toBe("overdue");
    });
  });

  describe("listing", () => {
    it("shows each member's badge before the last on-time day", async () => {
      const list = await listMembers(handle.db, { viewerRole: "chairman", now: BEFORE_DUE });
      expect(byName(list)).toMatchObject({
        "Asha Verma": "paid",
        "Bala Iyer": "due", // a pending payment does not count
        "Chen Wei": "part",
        "Dev Patel": "none",
        "Olive Chairman": "none",
      });
    });

    it("turns unpaid and part-paid into overdue after the last on-time day", async () => {
      const list = await listMembers(handle.db, { viewerRole: "chairman", now: AFTER_DUE });
      expect(byName(list)).toMatchObject({
        "Asha Verma": "paid",
        "Bala Iyer": "overdue",
        "Chen Wei": "overdue",
      });
    });

    it("gives the Chairman and Vice Chairman roles and status", async () => {
      for (const viewerRole of ["chairman", "vice_chairman"] as const) {
        const list = await listMembers(handle.db, { viewerRole, now: BEFORE_DUE });
        const dev = list.find((m) => m.name === "Dev Patel")!;
        expect(dev).toMatchObject({ role: "member", status: "inactive" });
      }
    });

    it("gives the Cashier only id, name, phone and dues", async () => {
      const list = await listMembers(handle.db, { viewerRole: "cashier", now: BEFORE_DUE });
      expect(list).toHaveLength(7);
      for (const row of list) {
        expect(Object.keys(row).sort()).toEqual(["dues", "id", "name", "phone"]);
      }
    });

    it("ignores a role filter from the Cashier instead of leaking roles through it", async () => {
      const list = await listMembers(handle.db, { viewerRole: "cashier", role: "chairman" });
      expect(list).toHaveLength(7);
    });

    it("searches by name, by part of a name, and by phone digits", async () => {
      const search = async (text: string) =>
        (await listMembers(handle.db, { viewerRole: "chairman", search: text })).map((m) => m.name);
      expect(await search("asha")).toEqual(["Asha Verma"]);
      expect(await search("ver")).toEqual(["Asha Verma"]);
      expect(await search("98000 00005")).toEqual(["Bala Iyer"]);
      expect(await search("+91 9800000006")).toEqual(["Chen Wei"]);
      expect(await search("zzz")).toEqual([]);
      expect((await search("%")).length).toBe(0); // a wildcard is not a wildcard
    });

    it("filters by role and sorts by name, role or dues", async () => {
      const roles = (await listMembers(handle.db, { viewerRole: "chairman", role: "member" })).map(
        (m) => m.name,
      );
      expect(roles).toEqual(["Asha Verma", "Bala Iyer", "Chen Wei", "Dev Patel"]);

      const byRole = await listMembers(handle.db, { viewerRole: "chairman", sort: "role" });
      expect(byRole.slice(0, 3).map((m) => m.role)).toEqual([
        "chairman",
        "vice_chairman",
        "cashier",
      ]);

      const byDues = await listMembers(handle.db, {
        viewerRole: "chairman",
        sort: "dues",
        now: AFTER_DUE,
      });
      expect(byDues[0].dues).toBe("overdue");
      expect(byDues.at(-1)!.dues).toBe("paid");
    });
  });

  describe("detail", () => {
    it("gives the Chairman and Vice Chairman everything", async () => {
      for (const viewerRole of ["chairman", "vice_chairman"] as const) {
        const detail = await getMemberDetail(handle.db, {
          memberId: id.asha,
          viewerRole,
          now: AFTER_DUE,
        });
        expect(detail).toMatchObject({
          name: "Asha Verma",
          role: "member",
          status: "active",
          joinedOn: "2025-01-10",
          dues: "paid",
        });
        expect(detail.history.map((l) => [l.period, l.badge])).toEqual([
          ["2026-12", "paid"],
          ["2026-11", "paid"],
          ["2026-10", "overdue"],
        ]);
        expect(detail.history[0]).toMatchObject({ amountDuePaise: 100_000, paidPaise: 100_000 });
      }
    });

    it("shows the member's own contribution history, or the group default without one", async () => {
      const asha = await getMemberDetail(handle.db, { memberId: id.asha, viewerRole: "chairman" });
      expect(asha.contribution).toEqual([
        { amountPaise: 50_000, from: "2024-01-01" },
        { amountPaise: 100_000, from: "2024-10-01" },
      ]);
      const bala = await getMemberDetail(handle.db, { memberId: id.bala, viewerRole: "chairman" });
      expect(bala.contribution).toEqual([{ amountPaise: 50_000, from: "2024-01-01" }]);
    });

    it("limits the Cashier to name, phone and dues", async () => {
      const detail = await getMemberDetail(handle.db, {
        memberId: id.chairman,
        viewerRole: "cashier",
        now: BEFORE_DUE,
      });
      expect(Object.keys(detail).sort()).toEqual(["dues", "history", "id", "name", "phone"]);
      expect(JSON.stringify(detail)).not.toContain("olive@example.com");
    });

    it("answers not_found for an unknown member", async () => {
      await expect(
        getMemberDetail(handle.db, {
          memberId: "00000000-0000-4000-8000-000000000000",
          viewerRole: "chairman",
        }),
      ).rejects.toMatchObject({ code: "not_found" });
    });
  });

  describe("routes", () => {
    const cookieFor = async (memberId: string) =>
      `${SESSION_COOKIE}=${(await createSession(handle.db, memberId)).token}`;
    const get = (path: string, cookie?: string) =>
      new Request(`${ORIGIN}${path}`, { headers: cookie ? { cookie } : {} });
    const detail = (memberId: string, cookie?: string) =>
      detailRoute(get(`/api/members/${memberId}`, cookie), {
        params: Promise.resolve({ id: memberId }),
      });

    it("lets the Chairman, Vice Chairman and Cashier read the list; Members get 403, visitors 401", async () => {
      for (const who of ["chairman", "vice_chairman", "cashier"]) {
        const response = await listRoute(get("/api/members", await cookieFor(id[who])));
        expect(response.status, who).toBe(200);
      }
      expect((await listRoute(get("/api/members", await cookieFor(id.asha)))).status).toBe(403);
      expect((await listRoute(get("/api/members"))).status).toBe(401);
    });

    it("never sends the Cashier a role, status or email", async () => {
      const cookie = await cookieFor(id.cashier);
      const list = await listRoute(get("/api/members", cookie));
      expect(JSON.stringify(await list.json())).not.toMatch(/"role"|"status"|olive@example/);
      const one = await detail(id.chairman, cookie);
      expect(JSON.stringify(await one.json())).not.toMatch(/"role"|"status"|olive@example/);
    });

    it("reads one member, 404 for an unknown id, 400 for a malformed one, 403 for a member", async () => {
      const chairman = await cookieFor(id.chairman);
      expect((await detail(id.asha, chairman)).status).toBe(200);
      expect((await detail("00000000-0000-4000-8000-000000000000", chairman)).status).toBe(404);
      expect((await detail("not-a-uuid", chairman)).status).toBe(400);
      expect((await detail(id.asha, await cookieFor(id.bala))).status).toBe(403);
    });

    it("applies search, role and sort from the query string", async () => {
      const cookie = await cookieFor(id.chairman);
      const response = await listRoute(get("/api/members?search=asha&role=member", cookie));
      const { data } = (await response.json()) as { data: { members: { name: string }[] } };
      expect(data.members.map((m) => m.name)).toEqual(["Asha Verma"]);
      expect((await listRoute(get("/api/members?sort=bogus", cookie))).status).toBe(400);
    });
  });
});
