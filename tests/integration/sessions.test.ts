import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as passwordRoute } from "@/app/api/me/password/route";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { createSession, readSession, SESSION_COOKIE } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { closeDb, createDb, type DbHandle } from "@/lib/db/client";
import { auditLog, invites, members, sessions } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { login } from "@/lib/services/auth";
import { issueInvite } from "@/lib/services/invites";
import { changePassword, deactivateMember } from "@/lib/services/members";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const ORIGIN = "http://ugff.test";
const OLD = "old-password-123";
const NEW = "brand-new-password-9";
const T0 = new Date("2026-12-01T10:00:00.000Z");

describe.skipIf(!testUrl)("password change and deactivation", () => {
  let handle: DbHandle;
  let ownerId: string;
  let memberId: string;

  const memberRow = async (id = memberId) =>
    (await handle.db.select().from(members).where(eq(members.id, id)))[0];
  const sessionCount = async (id = memberId) =>
    (await handle.db.select().from(sessions).where(eq(sessions.memberId, id))).length;
  const actions = async () => (await handle.db.select().from(auditLog)).map((r) => r.action);
  const startSession = (id = memberId) => createSession(handle.db, id, { now: T0 });
  const asSession = async (token: string) => (await readSession(handle.db, token, T0))!;
  const change = (session: Awaited<ReturnType<typeof asSession>>, current: string, next: string) =>
    handle.db.transaction((tx) =>
      changePassword(tx, { session, currentPassword: current, newPassword: next, now: T0 }),
    );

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
    [{ id: memberId }] = await handle.db
      .insert(members)
      .values({
        name: "Asha",
        phone: "+919822222222",
        status: "active",
        passwordHash: await hashPassword(OLD),
      })
      .returning({ id: members.id });
  });

  afterAll(async () => {
    await handle?.pool.end();
    await closeDb();
  });

  describe("changing your own password", () => {
    it("ends every other session, keeps this one, and swaps the password", async () => {
      const here = await startSession();
      await startSession();
      await startSession();
      expect(await sessionCount()).toBe(3);

      const result = await change(await asSession(here.token), OLD, NEW);
      expect(result).toEqual({ ok: true, endedSessions: 2 });
      expect(await sessionCount()).toBe(1);
      expect(await readSession(handle.db, here.token, T0)).not.toBeNull();

      const row = await memberRow();
      expect(await verifyPassword(row.passwordHash, NEW)).toBe(true);
      expect(await verifyPassword(row.passwordHash, OLD)).toBe(false);
    });

    it("lets the new password log in and not the old one", async () => {
      const here = await startSession();
      await change(await asSession(here.token), OLD, NEW);
      const attempt = (password: string) =>
        handle.db.transaction((tx) => login(tx, { phone: "+919822222222", password, now: T0 }));
      expect((await attempt(NEW)).ok).toBe(true);
      expect((await attempt(OLD)).ok).toBe(false);
    });

    it("refuses a wrong current password, changes nothing, and counts the strike", async () => {
      const here = await startSession();
      const other = await startSession();
      const result = await change(await asSession(here.token), "nope nope nope", NEW);
      expect(result).toEqual({ ok: false, reason: "wrong_current" });
      expect(await sessionCount()).toBe(2);
      expect(await readSession(handle.db, other.token, T0)).not.toBeNull();
      const row = await memberRow();
      expect(await verifyPassword(row.passwordHash, OLD)).toBe(true);
      expect(row.failedLogins).toBe(1);
    });

    it("locks after five wrong current passwords, even for the right one", async () => {
      const here = await startSession();
      const session = await asSession(here.token);
      for (let i = 0; i < 4; i++) {
        expect((await change(session, "wrong wrong", NEW)).ok).toBe(false);
      }
      const fifth = await change(session, "wrong wrong", NEW);
      expect(fifth).toMatchObject({ ok: false, reason: "locked" });
      expect(await change(session, OLD, NEW)).toMatchObject({ ok: false, reason: "locked" });
      expect(await verifyPassword((await memberRow()).passwordHash, OLD)).toBe(true);
    });

    it("refuses a new password equal to the current one", async () => {
      const here = await startSession();
      await expect(change(await asSession(here.token), OLD, OLD)).rejects.toMatchObject({
        code: "invalid_input",
        field: "newPassword",
      });
    });

    it("audits the change without any password in the log", async () => {
      const here = await startSession();
      await change(await asSession(here.token), OLD, NEW);
      expect(await actions()).toContain("member.password_change");
      const text = JSON.stringify(await handle.db.select().from(auditLog));
      expect(text).not.toContain(OLD);
      expect(text).not.toContain(NEW);
    });
  });

  describe("POST /api/me/password", () => {
    const post = (body: unknown, cookie?: string) =>
      passwordRoute(
        new Request(`${ORIGIN}/api/me/password`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: ORIGIN,
            ...(cookie ? { cookie } : {}),
          },
          body: JSON.stringify(body),
        }),
      );

    it("changes the password for the signed-in member and ends their other sessions", async () => {
      const here = await createSession(handle.db, memberId);
      await createSession(handle.db, memberId);
      const response = await post(
        { currentPassword: OLD, newPassword: NEW },
        `${SESSION_COOKIE}=${here.token}`,
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ data: { endedSessions: 1 } });
      expect(await sessionCount()).toBe(1);
    });

    it("answers 400 under the current-password field when it is wrong", async () => {
      const here = await createSession(handle.db, memberId);
      const response = await post(
        { currentPassword: "not it at all", newPassword: NEW },
        `${SESSION_COOKIE}=${here.token}`,
      );
      expect(response.status).toBe(400);
      const { error } = (await response.json()) as { error: { code: string; field: string } };
      expect(error).toMatchObject({ code: "invalid_input", field: "currentPassword" });
    });

    it("answers 403 with Retry-After when locked", async () => {
      const here = await createSession(handle.db, memberId);
      const cookie = `${SESSION_COOKIE}=${here.token}`;
      let last = await post({ currentPassword: "bad bad bad", newPassword: NEW }, cookie);
      for (let i = 0; i < 4; i++) {
        last = await post({ currentPassword: "bad bad bad", newPassword: NEW }, cookie);
      }
      expect(last.status).toBe(403);
      expect(Number(last.headers.get("retry-after"))).toBeGreaterThan(0);
    });

    it("rejects a too-short new password and a missing session", async () => {
      const here = await createSession(handle.db, memberId);
      const short = await post(
        { currentPassword: OLD, newPassword: "short" },
        `${SESSION_COOKIE}=${here.token}`,
      );
      expect(short.status).toBe(400);
      const anon = await post({ currentPassword: OLD, newPassword: NEW });
      expect(anon.status).toBe(401);
    });
  });

  describe("deactivating a member", () => {
    const deactivate = (id = memberId) =>
      handle.db.transaction((tx) =>
        deactivateMember(tx, { memberId: id, actorId: ownerId, now: T0, ip: "203.0.113.9" }),
      );

    it("deletes every session at once and the old tokens stop working", async () => {
      const tokens = [await startSession(), await startSession(), await startSession()];
      expect(await deactivate()).toEqual({ endedSessions: 3 });
      expect(await sessionCount()).toBe(0);
      for (const { token } of tokens) {
        expect(await readSession(handle.db, token, T0)).toBeNull();
      }
      expect((await memberRow()).status).toBe("inactive");
    });

    it("leaves other members' sessions alone", async () => {
      const ownerSession = await startSession(ownerId);
      await startSession();
      await deactivate();
      expect(await readSession(handle.db, ownerSession.token, T0)).not.toBeNull();
    });

    it("blocks login afterwards", async () => {
      await deactivate();
      const result = await handle.db.transaction((tx) =>
        login(tx, { phone: "+919822222222", password: OLD, now: T0 }),
      );
      expect(result.ok).toBe(false);
    });

    it("audits who did it, with the before and after status", async () => {
      await startSession();
      await deactivate();
      const row = (await handle.db.select().from(auditLog)).find(
        (r) => r.action === "member.deactivate",
      )!;
      expect(row.actorId).toBe(ownerId);
      expect(row.entityId).toBe(memberId);
      expect(row.before).toEqual({ status: "active" });
      expect(row.after).toEqual({ status: "inactive", endedSessions: 1 });
    });

    it("cancels an unused invite for a member who never joined", async () => {
      const [{ id }] = await handle.db
        .insert(members)
        .values({ name: "Not yet", phone: "+919833333333", status: "invited" })
        .returning({ id: members.id });
      await handle.db.transaction((tx) =>
        issueInvite(tx, { memberId: id, actorId: ownerId, now: T0 }),
      );
      await deactivate(id);
      const [invite] = await handle.db.select().from(invites).where(eq(invites.memberId, id));
      expect(invite.expiresAt.getTime()).toBeLessThanOrEqual(T0.getTime());
    });

    it("refuses the Chairman, an unknown member, and one already inactive", async () => {
      await expect(deactivate(ownerId)).rejects.toMatchObject({ code: "last_owner" });
      await expect(deactivate("00000000-0000-4000-8000-000000000000")).rejects.toMatchObject({
        code: "not_found",
      });
      await deactivate();
      await expect(deactivate()).rejects.toBeInstanceOf(AppError);
      await expect(deactivate()).rejects.toMatchObject({ code: "wrong_state" });
      expect((await memberRow(ownerId)).status).toBe("active");
    });
  });
});
