import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POST as loginRoute } from "@/app/api/auth/login/route";
import { POST as logoutRoute } from "@/app/api/auth/logout/route";
import { hashPassword } from "@/lib/auth/password";
import { readSession, SESSION_COOKIE } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { closeDb, createDb, type DbHandle } from "@/lib/db/client";
import { auditLog, members, sessions } from "@/lib/db/schema";
import { login, logout, LOCKOUT_MINUTES, MAX_FAILED_LOGINS } from "@/lib/services/auth";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const PASSWORD = "correct-password-1";
const ORIGIN = "http://ugff.test";
const T0 = new Date("2026-12-01T10:00:00.000Z");
const minutes = (n: number) => n * 60_000;

describe.skipIf(!testUrl)("login, logout and lockout", () => {
  let handle: DbHandle;
  let hash: string;
  let memberId: string;

  const attempt = (password: string, now: Date = T0, phone = "9876543210") =>
    handle.db.transaction((tx) =>
      login(tx, { phone, password, now, ip: "203.0.113.4", userAgent: "UA/1" }),
    );
  const memberRow = async (id = memberId) =>
    (await handle.db.select().from(members).where(eq(members.id, id)))[0];
  const auditActions = async () =>
    (await handle.db.select().from(auditLog)).map((row) => row.action);

  beforeAll(async () => {
    hash = await hashPassword(PASSWORD);
  });

  // A freshly migrated database per test: the audit log cannot be cleared.
  beforeEach(async () => {
    await handle?.pool.end();
    await closeDb();
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    [{ id: memberId }] = await handle.db
      .insert(members)
      .values({ name: "Asha", phone: "+919876543210", passwordHash: hash, role: "member" })
      .returning({ id: members.id });
  });

  afterAll(async () => {
    await handle.pool.end();
    await closeDb();
  });

  describe("login service", () => {
    it("signs in with the right phone and password and starts a session", async () => {
      const result = await attempt(PASSWORD);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.member).toMatchObject({ id: memberId, name: "Asha", role: "member" });
      expect(result.expiresAt.getTime()).toBe(T0.getTime() + 14 * 86_400_000);
      expect(await readSession(handle.db, result.token, T0)).toMatchObject({ memberId });
      const [stored] = await handle.db.select().from(sessions);
      expect(stored.userAgent).toBe("UA/1");
    });

    it("accepts the phone number in any supported format", async () => {
      expect((await attempt(PASSWORD, T0, "+91 98765-43210")).ok).toBe(true);
      expect((await attempt(PASSWORD, T0, "09876543210")).ok).toBe(true);
    });

    it("gives the same failure for a wrong password and for an unknown phone", async () => {
      const wrong = await attempt("wrong-password-1");
      const unknown = await attempt("wrong-password-1", T0, "9123456789");
      expect(wrong).toEqual({ ok: false, reason: "invalid" });
      expect(unknown).toEqual(wrong);
    });

    it("treats an inactive member, or one with no password yet, as an unknown phone", async () => {
      await handle.db.update(members).set({ status: "inactive" }).where(eq(members.id, memberId));
      expect(await attempt(PASSWORD)).toEqual({ ok: false, reason: "invalid" });
      await handle.db
        .update(members)
        .set({ status: "invited", passwordHash: null })
        .where(eq(members.id, memberId));
      expect(await attempt(PASSWORD)).toEqual({ ok: false, reason: "invalid" });
    });

    it("counts wrong passwords on the member and audits each one", async () => {
      await attempt("nope-nope-nope-1");
      await attempt("nope-nope-nope-2");
      expect((await memberRow()).failedLogins).toBe(2);
      expect(await auditActions()).toEqual(["auth.login_failed", "auth.login_failed"]);
    });

    it("does not write an audit row for an unknown phone (the table is insert-only)", async () => {
      await attempt("whatever-1234", T0, "9123456789");
      expect(await auditActions()).toEqual([]);
    });

    it("locks the phone for 15 minutes on the 5th wrong password", async () => {
      for (let i = 1; i < MAX_FAILED_LOGINS; i++) {
        expect(await attempt("nope-nope-nope-1")).toEqual({ ok: false, reason: "invalid" });
      }
      const fifth = await attempt("nope-nope-nope-1");
      const until = new Date(T0.getTime() + minutes(LOCKOUT_MINUTES));
      expect(fifth).toEqual({ ok: false, reason: "locked", lockedUntil: until });
      expect(LOCKOUT_MINUTES).toBe(15);
      expect(MAX_FAILED_LOGINS).toBe(5);
      const row = await memberRow();
      expect(row.lockedUntil?.getTime()).toBe(until.getTime());
      expect(row.failedLogins).toBe(0);
      expect(await auditActions()).toContain("auth.locked");
    });

    it("refuses even the right password while locked, without counting or auditing it", async () => {
      for (let i = 0; i < MAX_FAILED_LOGINS; i++) await attempt("nope-nope-nope-1");
      const auditBefore = (await auditActions()).length;
      const during = await attempt(PASSWORD, new Date(T0.getTime() + minutes(14)));
      expect(during).toMatchObject({ ok: false, reason: "locked" });
      expect(await handle.db.select().from(sessions)).toHaveLength(0);
      expect((await auditActions()).length).toBe(auditBefore);
      expect((await memberRow()).failedLogins).toBe(0);
    });

    it("unlocks exactly when the 15 minutes are over", async () => {
      for (let i = 0; i < MAX_FAILED_LOGINS; i++) await attempt("nope-nope-nope-1");
      const justBefore = new Date(T0.getTime() + minutes(15) - 1);
      expect(await attempt(PASSWORD, justBefore)).toMatchObject({ ok: false, reason: "locked" });
      const atExpiry = new Date(T0.getTime() + minutes(15));
      expect((await attempt(PASSWORD, atExpiry)).ok).toBe(true);
    });

    it("starts counting from zero again after a lock ends", async () => {
      for (let i = 0; i < MAX_FAILED_LOGINS; i++) await attempt("nope-nope-nope-1");
      const later = new Date(T0.getTime() + minutes(20));
      for (let i = 1; i < MAX_FAILED_LOGINS; i++) {
        expect(await attempt("nope-nope-nope-1", later)).toEqual({ ok: false, reason: "invalid" });
      }
      expect(await attempt("nope-nope-nope-1", later)).toMatchObject({ reason: "locked" });
    });

    it("a successful login resets the counter", async () => {
      for (let i = 0; i < MAX_FAILED_LOGINS - 1; i++) await attempt("nope-nope-nope-1");
      expect((await memberRow()).failedLogins).toBe(4);
      expect((await attempt(PASSWORD)).ok).toBe(true);
      expect((await memberRow()).failedLogins).toBe(0);
      for (let i = 0; i < MAX_FAILED_LOGINS - 1; i++) {
        expect(await attempt("nope-nope-nope-1")).toEqual({ ok: false, reason: "invalid" });
      }
    });

    it("clears a past lock on success", async () => {
      for (let i = 0; i < MAX_FAILED_LOGINS; i++) await attempt("nope-nope-nope-1");
      await attempt(PASSWORD, new Date(T0.getTime() + minutes(16)));
      expect((await memberRow()).lockedUntil).toBeNull();
    });

    it("counts per phone: one member's lock does not affect another", async () => {
      const [other] = await handle.db
        .insert(members)
        .values({ name: "Ravi", phone: "+919811122233", passwordHash: hash })
        .returning({ id: members.id });
      for (let i = 0; i < MAX_FAILED_LOGINS; i++) await attempt("nope-nope-nope-1");
      expect((await attempt(PASSWORD, T0, "9811122233")).ok).toBe(true);
      expect((await memberRow(other.id)).failedLogins).toBe(0);
    });

    it("audits a successful login with the actor and IP", async () => {
      await attempt(PASSWORD);
      const [row] = await handle.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "auth.login"));
      expect(row).toMatchObject({
        actorId: memberId,
        entityType: "members",
        entityId: memberId,
        ip: "203.0.113.4",
      });
      expect(JSON.stringify(row)).not.toContain(PASSWORD);
      expect(JSON.stringify(row)).not.toContain("argon2");
    });

    it("parallel guesses cannot beat the limit: exactly 4 wrong, then everything is locked", async () => {
      const results = await Promise.all(
        Array.from({ length: 10 }, () => attempt("nope-nope-nope-1")),
      );
      expect(results.filter((r) => !r.ok && r.reason === "invalid")).toHaveLength(
        MAX_FAILED_LOGINS - 1,
      );
      expect(results.filter((r) => !r.ok && r.reason === "locked")).toHaveLength(
        10 - (MAX_FAILED_LOGINS - 1),
      );
      expect(await attempt(PASSWORD)).toMatchObject({ ok: false, reason: "locked" });
    });
  });

  describe("logout service", () => {
    it("deletes the session so the token stops working, and audits it", async () => {
      const result = await attempt(PASSWORD);
      if (!result.ok) throw new Error("login failed");
      const session = (await readSession(handle.db, result.token, T0))!;
      await handle.db.transaction((tx) => logout(tx, session, result.token, { ip: "203.0.113.4" }));
      expect(await readSession(handle.db, result.token, T0)).toBeNull();
      expect(await handle.db.select().from(sessions)).toHaveLength(0);
      const [row] = await handle.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "auth.logout"));
      expect(row).toMatchObject({ actorId: memberId, entityId: memberId });
    });

    it("a deactivated member's session stops working at once (AT-15)", async () => {
      const result = await attempt(PASSWORD);
      if (!result.ok) throw new Error("login failed");
      expect(await readSession(handle.db, result.token, T0)).not.toBeNull();
      await handle.db.update(members).set({ status: "inactive" }).where(eq(members.id, memberId));
      expect(await readSession(handle.db, result.token, T0)).toBeNull();
    });
  });

  describe("HTTP routes", () => {
    const post = (path: string, body: unknown, extra: Record<string, string> = {}) =>
      new Request(`${ORIGIN}${path}`, {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/json", ...extra },
        body: JSON.stringify(body),
      });
    const login = (phone: string, password: string) =>
      loginRoute(post("/api/auth/login", { phone, password }));
    const body = async (response: Response) =>
      (await response.json()) as {
        data?: { member: { id: string; name: string; role: string; language: string } };
        error?: { code: string; message: string; field?: string; requestId: string };
      };

    it("logs in, returns the member and sets a hardened session cookie", async () => {
      const response = await login("98765 43210", PASSWORD);
      expect(response.status).toBe(200);
      expect((await body(response)).data?.member).toEqual({
        id: memberId,
        name: "Asha",
        role: "member",
        language: "en",
      });
      const cookie = response.headers.get("set-cookie")!;
      expect(cookie).toMatch(new RegExp(`^${SESSION_COOKIE}=[A-Za-z0-9_-]{43};`));
      for (const flag of [
        "HttpOnly",
        "Secure",
        "SameSite=Lax",
        "Path=/",
        `Max-Age=${14 * 86_400}`,
      ]) {
        expect(cookie).toContain(flag);
      }
      expect(JSON.stringify(await handle.db.select().from(sessions))).not.toContain(
        cookie.split("=")[1].split(";")[0],
      );
    });

    it("answers 401 with one message for a wrong password and an unknown phone", async () => {
      const wrong = await login("9876543210", "wrong-password-1");
      const unknown = await login("9123456789", "wrong-password-1");
      expect(wrong.status).toBe(401);
      expect(unknown.status).toBe(401);
      const a = (await body(wrong)).error!;
      const b = (await body(unknown)).error!;
      expect(a.code).toBe("unauthenticated");
      expect({ ...a, requestId: "" }).toEqual({ ...b, requestId: "" });
      expect(a.message).toBe("Phone number or password is incorrect.");
      expect(wrong.headers.get("set-cookie")).toBeNull();
    });

    it("answers 403 account_locked with a Retry-After header once locked", async () => {
      let last!: Response;
      for (let i = 0; i < MAX_FAILED_LOGINS; i++)
        last = await login("9876543210", "wrong-password-1");
      expect(last.status).toBe(403);
      const { error } = await body(last);
      expect(error?.code).toBe("account_locked");
      expect(error?.message).toMatch(/15 minutes/);
      const retryAfter = Number(last.headers.get("retry-after"));
      expect(retryAfter).toBeGreaterThan(14 * 60);
      expect(retryAfter).toBeLessThanOrEqual(15 * 60);
      const right = await login("9876543210", PASSWORD);
      expect(right.status).toBe(403);
      expect(right.headers.get("set-cookie")).toBeNull();
    });

    it("rejects a malformed phone or a missing password with 400 and the field", async () => {
      const badPhone = await login("12345", PASSWORD);
      expect(badPhone.status).toBe(400);
      expect((await body(badPhone)).error?.field).toBe("phone");
      const noPassword = await login("9876543210", "");
      expect(noPassword.status).toBe(400);
      expect((await body(noPassword)).error?.field).toBe("password");
    });

    it("refuses a login from a foreign Origin", async () => {
      const response = await loginRoute(
        post(
          "/api/auth/login",
          { phone: "9876543210", password: PASSWORD },
          { origin: "https://evil.example" },
        ),
      );
      expect(response.status).toBe(403);
      expect((await body(response)).error?.code).toBe("bad_origin");
    });

    it("logout deletes the session, clears the cookie, and the old cookie no longer works", async () => {
      const loggedIn = await login("9876543210", PASSWORD);
      const cookie = loggedIn.headers.get("set-cookie")!.split(";")[0];
      const out = await logoutRoute(post("/api/auth/logout", {}, { cookie }));
      expect(out.status).toBe(200);
      expect(out.headers.get("set-cookie")).toMatch(/Max-Age=0/);
      expect(await handle.db.select().from(sessions)).toHaveLength(0);
      const again = await logoutRoute(post("/api/auth/logout", {}, { cookie }));
      expect(again.status).toBe(200);
      expect(await auditActions()).toContain("auth.logout");
    });

    it("logout without a session still succeeds and clears the cookie", async () => {
      const out = await logoutRoute(post("/api/auth/logout", {}));
      expect(out.status).toBe(200);
      expect(out.headers.get("set-cookie")).toMatch(/Max-Age=0/);
    });
  });
});
