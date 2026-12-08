import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { GET as getRoute, PATCH as patchRoute } from "@/app/api/settings/route";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { closeDb, createDb, type DbHandle } from "@/lib/db/client";
import { auditLog, expenses, members, settings } from "@/lib/db/schema";
import { getSettings, SETTING_DEFAULTS, updateSettings } from "@/lib/services/settings";
import type { SettingsPatch } from "@/lib/validation/settings.schema";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const ORIGIN = "http://ugff.test";

describe.skipIf(!testUrl)("settings", () => {
  let handle: DbHandle;
  let ownerId: string;

  const update = (changes: SettingsPatch) =>
    handle.db.transaction((tx) => updateSettings(tx, { actorId: ownerId, changes }));
  const settingsAudit = async () =>
    (await handle.db.select().from(auditLog)).filter((row) => row.action === "settings.update");

  beforeEach(async () => {
    await handle?.pool.end();
    await closeDb();
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    [{ id: ownerId }] = await handle.db
      .insert(members)
      .values({ name: "Chairman", phone: "+919811111111", role: "chairman", status: "active" })
      .returning({ id: members.id });
  });

  afterAll(async () => {
    await handle?.pool.end();
    await closeDb();
  });

  it("reads the seeded values and fills in defaults for the rest", async () => {
    const current = await getSettings(handle.db);
    expect(current).toEqual(SETTING_DEFAULTS);
    expect(current.dueDay).toBe(5);
    expect(current.requireMemberConfirmation).toBe(true);
    expect(current.membersCanSubmitExpenses).toBe(false);
    expect(current.loanMaxAmountPaise).toBeNull();
    expect(current.expenseCategories).toEqual(["Meeting", "Administration", "Charity", "Other"]);
  });

  it("changes a setting, stores it, and audits the previous value", async () => {
    const result = await update({ requireMemberConfirmation: false, dueDay: 7 });
    expect(result.changed.sort()).toEqual(["dueDay", "requireMemberConfirmation"]);
    expect((await getSettings(handle.db)).requireMemberConfirmation).toBe(false);
    expect((await getSettings(handle.db)).dueDay).toBe(7);

    const rows = await settingsAudit();
    expect(rows).toHaveLength(2);
    const due = rows.find((row) => row.entityId === "due_day")!;
    expect(due.actorId).toBe(ownerId);
    expect(due.before).toEqual({ value: 5 });
    expect(due.after).toEqual({ value: 7 });
    const [stored] = await handle.db.select().from(settings).where(eq(settings.key, "due_day"));
    expect(stored.updatedBy).toBe(ownerId);
  });

  it("audits the effective default as the previous value of a never-set key", async () => {
    await update({ groupName: "Our Fund" });
    const [row] = await settingsAudit();
    expect(row.before).toEqual({ value: SETTING_DEFAULTS.groupName });
    expect(row.after).toEqual({ value: "Our Fund" });
  });

  it("writes and audits nothing when the value is unchanged", async () => {
    const result = await update({ dueDay: 5, requireMemberConfirmation: true });
    expect(result.changed).toEqual([]);
    expect(await settingsAudit()).toHaveLength(0);
  });

  it("sets and clears the optional loan limits and default contribution", async () => {
    await update({
      loanMaxAmountPaise: 5_000_000,
      loanMaxInstallments: 12,
      defaultContributionPaise: 100_000,
    });
    expect(await getSettings(handle.db)).toMatchObject({
      loanMaxAmountPaise: 5_000_000,
      loanMaxInstallments: 12,
      defaultContributionPaise: 100_000,
    });
    await update({ loanMaxAmountPaise: null, loanMaxInstallments: null });
    expect(await getSettings(handle.db)).toMatchObject({
      loanMaxAmountPaise: null,
      loanMaxInstallments: null,
    });
    const last = (await settingsAudit()).find(
      (row) =>
        row.entityId === "loan_max_amount_paise" &&
        row.after &&
        (row.after as { value: unknown }).value === null,
    )!;
    expect(last.before).toEqual({ value: 5_000_000 });
  });

  it("lets an unused expense category be renamed or removed", async () => {
    await update({ expenseCategories: ["Meeting", "Admin", "Charity"] });
    expect((await getSettings(handle.db)).expenseCategories).toEqual([
      "Meeting",
      "Admin",
      "Charity",
    ]);
  });

  it("refuses to remove a category an expense uses, and changes nothing", async () => {
    await handle.db.insert(expenses).values({
      submittedBy: ownerId,
      category: "Charity",
      amountPaise: 50_000,
      purpose: "Food drive",
    });
    await expect(
      update({ expenseCategories: ["Meeting", "Administration", "Other"], dueDay: 9 }),
    ).rejects.toMatchObject({ code: "wrong_state", field: "expenseCategories" });
    expect((await getSettings(handle.db)).expenseCategories).toContain("Charity");
    expect((await getSettings(handle.db)).dueDay).toBe(5);
    // Adding a category is always fine.
    await update({
      expenseCategories: ["Meeting", "Administration", "Charity", "Other", "Travel"],
    });
  });

  it("keeps two simultaneous updates from losing either", async () => {
    await Promise.all([update({ dueDay: 8 }), update({ groupName: "Parallel" })]);
    expect(await getSettings(handle.db)).toMatchObject({ dueDay: 8, groupName: "Parallel" });
    expect(await settingsAudit()).toHaveLength(2);
  });

  describe("routes", () => {
    const cookieFor = async (id: string) =>
      `${SESSION_COOKIE}=${(await createSession(handle.db, id)).token}`;
    const call = (
      method: "GET" | "PATCH",
      cookie?: string,
      body?: unknown,
      origin: string | null = ORIGIN,
    ) => {
      const req = new Request(`${ORIGIN}/api/settings`, {
        method,
        headers: {
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...(origin && method !== "GET" ? { origin } : {}),
          ...(cookie ? { cookie } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return method === "GET" ? getRoute(req) : patchRoute(req);
    };
    const addMember = async (role: string, phone: string) =>
      (
        await handle.db
          .insert(members)
          .values({ name: role, phone, role, status: "active" })
          .returning({ id: members.id })
      )[0].id;

    it("lets the Chairman read and change settings", async () => {
      const cookie = await cookieFor(ownerId);
      const read = await call("GET", cookie);
      expect(read.status).toBe(200);
      expect(((await read.json()) as { data: { settings: unknown } }).data.settings).toEqual(
        SETTING_DEFAULTS,
      );

      const patch = await call("PATCH", cookie, { requireMemberConfirmation: false });
      expect(patch.status).toBe(200);
      const { data } = (await patch.json()) as {
        data: { settings: { requireMemberConfirmation: boolean }; changed: string[] };
      };
      expect(data.settings.requireMemberConfirmation).toBe(false);
      expect(data.changed).toEqual(["requireMemberConfirmation"]);
    });

    it("gives a Cashier and a member a 403, a Vice Chairman a held change, and a visitor a 401, for read and write", async () => {
      // A Vice Chairman may read, and what they change is held for the Chairman (202).
      const vice = await cookieFor(await addMember("vice_chairman", "+919833333333"));
      expect((await call("GET", vice)).status).toBe(200);
      expect((await call("PATCH", vice, { dueDay: 9 })).status).toBe(202);
      for (const [role, phone] of [
        ["cashier", "+919844444444"],
        ["member", "+919855555555"],
      ] as const) {
        const cookie = await cookieFor(await addMember(role, phone));
        expect((await call("GET", cookie)).status).toBe(403);
        expect((await call("PATCH", cookie, { dueDay: 9 })).status).toBe(403);
      }
      expect((await call("GET")).status).toBe(401);
      expect((await call("PATCH", undefined, { dueDay: 9 })).status).toBe(401);
      expect((await getSettings(handle.db)).dueDay).toBe(5);
    });

    it("rejects bad input with a field-level 400", async () => {
      const cookie = await cookieFor(ownerId);
      for (const body of [
        {},
        { dueDay: 0 },
        { dueDay: 29 },
        { dueDay: 5.5 },
        { loanMaxInstallments: 0 },
        { defaultContributionPaise: -1 },
        { expenseCategories: [] },
        { expenseCategories: ["A", "a"] },
        { requireMemberConfirmation: "yes" },
        { notASetting: true },
      ]) {
        const response = await call("PATCH", cookie, body);
        expect(response.status, JSON.stringify(body)).toBe(400);
      }
      expect((await settingsAudit()).length).toBe(0);
    });

    it("refuses a cross-site write", async () => {
      const cookie = await cookieFor(ownerId);
      const response = await call("PATCH", cookie, { dueDay: 9 }, "https://evil.example");
      expect(response.status).toBe(403);
      expect((await getSettings(handle.db)).dueDay).toBe(5);
    });
  });
});
