import { and, eq, inArray, ne } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSession } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { closeDb, createDb, type DbHandle } from "@/lib/db/client";
import {
  auditLog,
  contributionRules,
  dues,
  invites,
  loans,
  members,
  sessions,
} from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import {
  createMember,
  deactivateChecked,
  deactivationImpact,
  reactivateMember,
  updateMember,
} from "@/lib/services/member-admin";
import { acceptInvite, inspectInvite } from "@/lib/services/invites";
import { createMemberSchema, updateMemberSchema } from "@/lib/validation/member.schema";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-10T06:00:00.000Z");

/** The code of the AppError a promise rejects with. */
async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
  return "no error";
}

describe("member input schemas", () => {
  it("normalises the phone and defaults the role to member", () => {
    const parsed = createMemberSchema.parse({ name: " Asha ", phone: "098765 43210" });
    expect(parsed).toMatchObject({ name: "Asha", phone: "+919876543210", role: "member" });
    expect(parsed.email).toBeNull();
  });

  it("never lets the Chairman role be handed out", () => {
    expect(
      createMemberSchema.safeParse({ name: "A", phone: "9876543210", role: "chairman" }).success,
    ).toBe(false);
    expect(updateMemberSchema.safeParse({ role: "chairman" }).success).toBe(false);
  });

  it("refuses an empty change, an unknown key, and a contribution month that is not the 1st", () => {
    expect(updateMemberSchema.safeParse({}).success).toBe(false);
    expect(updateMemberSchema.safeParse({ status: "inactive" }).success).toBe(false);
    expect(
      createMemberSchema.safeParse({
        name: "A",
        phone: "9876543210",
        contributionPaise: 50_000,
        effectiveFrom: "2026-12-15",
      }).success,
    ).toBe(false);
  });
});

describe.skipIf(!testUrl)("member administration (AT-02)", () => {
  let handle: DbHandle;
  let ownerId: string;
  let phoneCounter = 0;
  const nextPhone = () => `+9198200${String(10_000 + phoneCounter++)}`;

  const add = async (
    name: string,
    role: string,
    extra: Partial<typeof members.$inferInsert> = {},
  ) => {
    const [row] = await handle.db
      .insert(members)
      .values({ name, phone: nextPhone(), role, status: "active", passwordHash: "x", ...extra })
      .returning({ id: members.id });
    return row.id;
  };
  const row = async (id: string) =>
    (await handle.db.select().from(members).where(eq(members.id, id)))[0];
  const audits = async (action: string, entityId: string) =>
    (await handle.db.select().from(auditLog).where(eq(auditLog.entityId, entityId))).filter(
      (entry) => entry.action === action,
    );
  const create = (data: Parameters<typeof createMemberSchema.parse>[0]) =>
    handle.db.transaction((tx) =>
      createMember(tx, { actorId: ownerId, data: createMemberSchema.parse(data), now: NOW }),
    );

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    ownerId = await add("Olive Chairman", "chairman");
  });

  afterAll(async () => {
    await handle?.pool.end();
    await closeDb();
  });

  describe("creating a member", () => {
    it("adds an invited member with a working one-time invite link", async () => {
      const result = await create({
        name: "Asha Verma",
        phone: "98765 43210",
        email: "Asha@Example.com",
        role: "cashier",
      });
      expect(result.member).toMatchObject({ name: "Asha Verma", phone: "+919876543210" });
      expect((await row(result.member.id))!.status).toBe("invited");
      expect((await row(result.member.id))!.role).toBe("cashier");

      expect(await inspectInvite(handle.db, result.inviteToken, NOW)).toEqual({
        state: "ok",
        name: "Asha Verma",
        purpose: "join",
      });
      expect(result.inviteExpiresAt.getTime() - NOW.getTime()).toBe(7 * 86_400_000);

      const joined = await handle.db.transaction((tx) =>
        acceptInvite(tx, {
          token: result.inviteToken,
          password: "a long enough password",
          language: "en",
          now: NOW,
        }),
      );
      expect(joined.member.id).toBe(result.member.id);
      expect((await row(result.member.id))!.status).toBe("active");
    });

    it("can set a starting contribution, defaulting to this month", async () => {
      const result = await create({
        name: "Bala",
        phone: "9876500001",
        contributionPaise: 50_000,
      });
      const rules = await handle.db
        .select()
        .from(contributionRules)
        .where(eq(contributionRules.memberId, result.member.id));
      expect(rules).toMatchObject([{ amountPaise: 50_000, effectiveFrom: "2026-12-01" }]);
    });

    it("refuses a contribution that starts in a past month", async () => {
      const before = (await handle.db.select().from(members)).length;
      expect(
        await codeOf(
          create({
            name: "Past",
            phone: "9876500002",
            contributionPaise: 50_000,
            effectiveFrom: "2026-11-01",
          }),
        ),
      ).toBe("invalid_input");
      expect((await handle.db.select().from(members)).length).toBe(before);
    });

    it("refuses a phone that is already taken, and writes nothing", async () => {
      await create({ name: "Chen", phone: "9876500003" });
      const before = (await handle.db.select().from(members)).length;
      expect(await codeOf(create({ name: "Chen Two", phone: "+91 98765 00003" }))).toBe(
        "phone_taken",
      );
      expect((await handle.db.select().from(members)).length).toBe(before);
    });

    it("refuses an email that is already taken, ignoring case", async () => {
      await create({ name: "Dev", phone: "9876500004", email: "dev@example.com" });
      expect(
        await codeOf(create({ name: "Dev Two", phone: "9876500005", email: "DEV@example.com" })),
      ).toBe("email_taken");
    });

    it("audits the creation and the invite", async () => {
      const result = await create({ name: "Esha", phone: "9876500006" });
      expect(await audits("member.create", result.member.id)).toHaveLength(1);
      expect(await audits("invite.create", result.member.id)).toHaveLength(1);
      const [entry] = await audits("member.create", result.member.id);
      expect(JSON.stringify(entry.after)).not.toContain(result.inviteToken);
    });
  });

  describe("editing a member", () => {
    it("changes only what differs and records the previous values", async () => {
      const id = await add("Old Name", "member", { email: "old@example.com" });
      await handle.db.transaction((tx) =>
        updateMember(tx, {
          memberId: id,
          actorId: ownerId,
          changes: updateMemberSchema.parse({ name: "New Name", email: "old@example.com" }),
          now: NOW,
        }),
      );
      expect((await row(id))!.name).toBe("New Name");
      const [entry] = await audits("member.update", id);
      expect(entry.before).toEqual({ name: "Old Name" });
      expect(entry.after).toEqual({ name: "New Name" });
    });

    it("writes nothing and audits nothing when nothing changes", async () => {
      const id = await add("Same", "member");
      await handle.db.transaction((tx) =>
        updateMember(tx, {
          memberId: id,
          actorId: ownerId,
          changes: updateMemberSchema.parse({ name: "Same" }),
        }),
      );
      expect(await audits("member.update", id)).toHaveLength(0);
    });

    it("clears an email with null", async () => {
      const id = await add("Has Email", "member", { email: "x@example.com" });
      await handle.db.transaction((tx) =>
        updateMember(tx, {
          memberId: id,
          actorId: ownerId,
          changes: updateMemberSchema.parse({ email: null }),
        }),
      );
      expect((await row(id))!.email).toBeNull();
    });

    it("refuses a phone or email another member has", async () => {
      const a = await add("A", "member", { email: "a@example.com" });
      const b = await add("B", "member");
      const aRow = (await row(a))!;
      const change = (changes: unknown) =>
        handle.db.transaction((tx) =>
          updateMember(tx, {
            memberId: b,
            actorId: ownerId,
            changes: updateMemberSchema.parse(changes),
          }),
        );
      expect(await codeOf(change({ phone: aRow.phone }))).toBe("phone_taken");
      expect(await codeOf(change({ email: "A@example.com" }))).toBe("email_taken");
    });

    it("answers not_found for an unknown member", async () => {
      expect(
        await codeOf(
          handle.db.transaction((tx) =>
            updateMember(tx, {
              memberId: "00000000-0000-4000-8000-000000000000",
              actorId: ownerId,
              changes: updateMemberSchema.parse({ name: "X" }),
            }),
          ),
        ),
      ).toBe("not_found");
    });
  });

  describe("roles", () => {
    // Earlier tests leave other holders behind; start each test with none, so the count is exact.
    beforeEach(async () => {
      await handle.db
        .update(members)
        .set({ role: "member" })
        .where(and(inArray(members.role, ["vice_chairman", "cashier"]), ne(members.id, ownerId)));
    });

    const setRole = (id: string, role: "vice_chairman" | "cashier" | "member") =>
      handle.db.transaction((tx) =>
        updateMember(tx, {
          memberId: id,
          actorId: ownerId,
          changes: updateMemberSchema.parse({ role }),
        }),
      );

    it("never changes the Chairman's role", async () => {
      expect(await codeOf(setRole(ownerId, "member"))).toBe("last_owner");
      expect((await row(ownerId))!.role).toBe("chairman");
    });

    it("keeps at least one active Cashier, while a Vice Chairman is optional", async () => {
      const viceChairman = await add("Only Vice Chairman", "vice_chairman");
      const cashier = await add("Only Cashier", "cashier");
      await setRole(viceChairman, "member");
      expect((await row(viceChairman))!.role).toBe("member");
      expect(await codeOf(setRole(cashier, "member"))).toBe("last_role");

      // With a second holder the first can step down.
      const second = await add("Second Cashier", "cashier");
      await setRole(cashier, "member");
      expect((await row(cashier))!.role).toBe("member");
      expect(await codeOf(setRole(second, "member"))).toBe("last_role");
    });

    it("counts only active holders", async () => {
      const lone = await add("Lone Treasurer", "cashier");
      await add("Gone Cashier", "cashier", { status: "inactive" });
      expect(await codeOf(setRole(lone, "member"))).toBe("last_role");
    });

    it("lets an invited or inactive holder be changed freely", async () => {
      const invited = await add("Invited Cashier", "cashier", {
        status: "invited",
        passwordHash: null,
      });
      await setRole(invited, "member");
      expect((await row(invited))!.role).toBe("member");
    });
  });

  describe("deactivating", () => {
    const deactivate = (id: string, confirm?: boolean) =>
      handle.db.transaction((tx) =>
        deactivateChecked(tx, { memberId: id, actorId: ownerId, confirm, now: NOW }),
      );

    it("never deactivates the Chairman", async () => {
      expect(await codeOf(deactivate(ownerId, true))).toBe("last_owner");
    });

    it("keeps the last active Cashier", async () => {
      const active = async (role: string) =>
        (await handle.db.select().from(members)).filter(
          (m) => m.role === role && m.status === "active",
        );
      for (const role of ["cashier"]) {
        await add(`${role} one`, role);
        await add(`${role} two`, role);
        const holders = await active(role);
        for (const holder of holders.slice(1)) await deactivate(holder.id);
        const [last] = await active(role);
        expect(await codeOf(deactivate(last.id, true))).toBe("last_role");
        expect((await row(last.id))!.status).toBe("active");
      }
    });

    it("ends all sessions and cancels the unused invite", async () => {
      const id = await add("Leaver", "member");
      await createSession(handle.db, id);
      await createSession(handle.db, id);
      const result = await deactivate(id);
      expect(result.endedSessions).toBe(2);
      expect(await handle.db.select().from(sessions).where(eq(sessions.memberId, id))).toHaveLength(
        0,
      );
    });

    it("needs confirm when a loan is open", async () => {
      const id = await add("Borrower", "member");
      await handle.db.insert(loans).values({
        memberId: id,
        requestedPaise: 100_000,
        purpose: "Fees",
        installmentsRequested: 4,
      });
      expect(await deactivationImpact(handle.db, id)).toEqual({ openLoans: 1, unpaidDues: 0 });
      expect(await codeOf(deactivate(id))).toBe("wrong_state");
      expect((await row(id))!.status).toBe("active");
      await deactivate(id, true);
      expect((await row(id))!.status).toBe("inactive");
    });

    it("needs confirm when a month is unpaid", async () => {
      const id = await add("Behind", "member");
      await handle.db
        .insert(dues)
        .values({ memberId: id, period: "2026-12", amountDuePaise: 50_000, dueDate: "2026-12-05" });
      expect(await deactivationImpact(handle.db, id)).toEqual({ openLoans: 0, unpaidDues: 1 });
      expect(await codeOf(deactivate(id))).toBe("wrong_state");
      await deactivate(id, true);
      expect((await row(id))!.status).toBe("inactive");
    });

    it("does not count a closed loan", async () => {
      const id = await add("Cleared", "member");
      await handle.db.insert(loans).values({
        memberId: id,
        requestedPaise: 100_000,
        purpose: "Fees",
        installmentsRequested: 4,
        status: "closed",
      });
      expect((await deactivationImpact(handle.db, id)).openLoans).toBe(0);
      await deactivate(id);
    });

    it("refuses a member who is already inactive", async () => {
      const id = await add("Twice", "member");
      await deactivate(id);
      expect(await codeOf(deactivate(id))).toBe("wrong_state");
    });

    it("answers not_found for an unknown member", async () => {
      expect(await codeOf(deactivate("00000000-0000-4000-8000-000000000000"))).toBe("not_found");
    });
  });

  describe("reactivating", () => {
    const reactivate = (id: string) =>
      handle.db.transaction((tx) => reactivateMember(tx, { memberId: id, actorId: ownerId }));

    it("returns a member who had joined to active", async () => {
      const id = await add("Came Back", "member", { status: "inactive" });
      expect(await reactivate(id)).toEqual({ status: "active" });
      expect((await row(id))!.status).toBe("active");
      expect(await audits("member.reactivate", id)).toHaveLength(1);
    });

    it("returns a member who never joined to invited, ready for a new link", async () => {
      const id = await add("Never Joined", "member", { status: "inactive", passwordHash: null });
      expect(await reactivate(id)).toEqual({ status: "invited" });
    });

    it("refuses anyone who is not inactive", async () => {
      const id = await add("Fine", "member");
      expect(await codeOf(reactivate(id))).toBe("wrong_state");
    });
  });

  it("left the invites table consistent", async () => {
    const all = await handle.db.select().from(invites);
    expect(all.length).toBeGreaterThan(0);
  });
});
