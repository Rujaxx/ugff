import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as acceptRoute } from "@/app/api/invite/accept/route";
import { POST as inviteRoute } from "@/app/api/members/[id]/invite/route";
import { verifyPassword } from "@/lib/auth/password";
import { createSession, readSession, SESSION_COOKIE } from "@/lib/auth/session";
import { hashToken } from "@/lib/auth/tokens";
import { loadConfig } from "@/lib/config";
import { closeDb, createDb, type DbHandle } from "@/lib/db/client";
import { auditLog, invites, members, sessions } from "@/lib/db/schema";
import { login } from "@/lib/services/auth";
import { acceptInvite, INVITE_DAYS, inspectInvite, issueInvite } from "@/lib/services/invites";
import { changePassword, deactivateMember } from "@/lib/services/members";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const ORIGIN = "http://ugff.test";
const PASSWORD = "a-good-password-1";
const T0 = new Date("2026-12-01T10:00:00.000Z");
const days = (n: number) => n * 86_400_000;

describe.skipIf(!testUrl)("invites", () => {
  let handle: DbHandle;
  let ownerId: string;
  let newcomerId: string;

  const issue = (memberId = newcomerId, now = T0) =>
    handle.db.transaction((tx) => issueInvite(tx, { memberId, actorId: ownerId, now }));
  const accept = (
    token: string,
    extra: { password?: string; language?: "en" | "hi"; now?: Date } = {},
  ) =>
    handle.db.transaction((tx) =>
      acceptInvite(tx, {
        token,
        password: extra.password ?? PASSWORD,
        language: extra.language ?? "hi",
        now: extra.now ?? T0,
        ip: "203.0.113.9",
        userAgent: "UA/2",
      }),
    );
  const memberRow = async (id = newcomerId) =>
    (await handle.db.select().from(members).where(eq(members.id, id)))[0];
  const actions = async () => (await handle.db.select().from(auditLog)).map((row) => row.action);

  // The audit log cannot be cleared, so every test gets a freshly migrated database.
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
    [{ id: newcomerId }] = await handle.db
      .insert(members)
      .values({ name: "Newcomer", phone: "+919822222222", status: "invited" })
      .returning({ id: members.id });
  });

  afterAll(async () => {
    await handle?.pool.end();
    await closeDb();
  });

  describe("issuing", () => {
    it("stores only the hash, valid for seven days, and audits it", async () => {
      const { token, expiresAt } = await issue();
      expect(expiresAt.getTime()).toBe(T0.getTime() + days(INVITE_DAYS));
      expect(INVITE_DAYS).toBe(7);
      const [row] = await handle.db.select().from(invites);
      expect(row.tokenHash).toBe(hashToken(token));
      expect(row.tokenHash).not.toBe(token);
      expect(row).toMatchObject({ memberId: newcomerId, createdBy: ownerId, usedAt: null });
      expect(await actions()).toEqual(["invite.create"]);
      expect(JSON.stringify(await handle.db.select().from(auditLog))).not.toContain(token);
    });

    it("cancels older unused invites when it reissues", async () => {
      const first = await issue();
      const second = await issue(newcomerId, new Date(T0.getTime() + 60_000));
      await expect(
        accept(first.token, { now: new Date(T0.getTime() + 120_000) }),
      ).rejects.toMatchObject({ code: "invite_expired" });
      expect(
        (await accept(second.token, { now: new Date(T0.getTime() + 120_000) })).member.id,
      ).toBe(newcomerId);
    });

    it("refuses the joined Chairman, and a member who does not exist", async () => {
      await expect(issue(ownerId)).rejects.toMatchObject({ code: "wrong_state" });
      await expect(issue("00000000-0000-4000-8000-000000000000")).rejects.toMatchObject({
        code: "not_found",
      });
    });
  });

  describe("accepting", () => {
    it("sets the password and language, activates the member and signs them in", async () => {
      const { token } = await issue();
      const result = await accept(token, { language: "hi" });
      expect(result.member).toMatchObject({ id: newcomerId, name: "Newcomer", language: "hi" });

      const row = await memberRow();
      expect(row).toMatchObject({ status: "active", language: "hi", joinedOn: "2026-12-01" });
      expect(await verifyPassword(row.passwordHash, PASSWORD)).toBe(true);

      expect(await readSession(handle.db, result.token, T0)).toMatchObject({
        memberId: newcomerId,
      });
      const [stored] = await handle.db
        .select()
        .from(sessions)
        .where(eq(sessions.memberId, newcomerId));
      expect(stored.userAgent).toBe("UA/2");
      expect(await actions()).toEqual(["invite.create", "invite.accept"]);
    });

    it("lets the member log in afterwards with the new password", async () => {
      const { token } = await issue();
      await accept(token);
      const result = await handle.db.transaction((tx) =>
        login(tx, { phone: "9822222222", password: PASSWORD, now: T0 }),
      );
      expect(result.ok).toBe(true);
    });

    it("keeps an existing join date", async () => {
      await handle.db
        .update(members)
        .set({ joinedOn: "2024-09-01" })
        .where(eq(members.id, newcomerId));
      await accept((await issue()).token);
      expect((await memberRow()).joinedOn).toBe("2024-09-01");
    });

    it("fails clearly for a used link, and does not change the password", async () => {
      const { token } = await issue();
      await accept(token);
      await expect(accept(token, { password: "another-password-9" })).rejects.toMatchObject({
        code: "invite_used",
      });
      expect(await verifyPassword((await memberRow()).passwordHash, PASSWORD)).toBe(true);
    });

    it("fails clearly for an expired link, exactly at the seven-day mark", async () => {
      const { token } = await issue();
      await expect(accept(token, { now: new Date(T0.getTime() + days(7)) })).rejects.toMatchObject({
        code: "invite_expired",
      });
      expect((await memberRow()).status).toBe("invited");
      // One second earlier it still works.
      expect(
        (await accept(token, { now: new Date(T0.getTime() + days(7) - 1000) })).member.id,
      ).toBe(newcomerId);
    });

    it("fails clearly for a token that was never issued", async () => {
      await issue();
      await expect(accept("not-a-real-token")).rejects.toMatchObject({ code: "invite_invalid" });
    });

    it("does not use up the invite when it fails", async () => {
      const { token } = await issue();
      await expect(accept("nope")).rejects.toBeTruthy();
      await accept(token);
      expect((await handle.db.select().from(invites))[0].usedAt).toEqual(T0);
    });

    it("lets exactly one of several parallel accepts win", async () => {
      const { token } = await issue();
      const attempts = await Promise.allSettled(Array.from({ length: 5 }, () => accept(token)));
      expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1);
      const failures = attempts.filter((a) => a.status === "rejected");
      expect(failures).toHaveLength(4);
      for (const failure of failures) {
        expect((failure as PromiseRejectedResult).reason).toMatchObject({ code: "invite_used" });
      }
      const rows = await handle.db.select().from(sessions).where(eq(sessions.memberId, newcomerId));
      expect(rows).toHaveLength(1);
    });

    it("refuses if the member was deactivated after the invite went out", async () => {
      const { token } = await issue();
      await handle.db.update(members).set({ status: "inactive" }).where(eq(members.id, newcomerId));
      await expect(accept(token)).rejects.toMatchObject({ code: "wrong_state" });
    });
  });

  describe("resetting a forgotten password", () => {
    const OLD = "the-old-password-1";
    const NEW = "the-new-password-2";
    const signIn = (password: string) =>
      handle.db.transaction((tx) => login(tx, { phone: "+919822222222", password, now: T0 }));

    /** A member who joined earlier, with a password and two signed-in devices. */
    async function joined() {
      await accept((await issue()).token, { password: OLD });
      await createSession(handle.db, newcomerId, { now: T0 });
    }
    const sessionCount = async () =>
      (await handle.db.select().from(sessions).where(eq(sessions.memberId, newcomerId))).length;

    it("keeps the old password and sessions until the link is used", async () => {
      await joined();
      const { token } = await issue();

      expect(await inspectInvite(handle.db, token, T0)).toEqual({
        state: "ok",
        name: "Newcomer",
        purpose: "reset",
      });
      expect((await signIn(OLD)).ok).toBe(true);
      expect(await sessionCount()).toBe(3);
      expect(await actions()).toContain("password.reset_link");
    });

    it("sets the new password, ends the other sessions and keeps the join date", async () => {
      await joined();
      await handle.db
        .update(members)
        .set({ joinedOn: "2025-01-15", failedLogins: 3, lockedUntil: new Date(T0.getTime() + 1e6) })
        .where(eq(members.id, newcomerId));

      const result = await accept((await issue()).token, { password: NEW });

      expect(await sessionCount()).toBe(1);
      expect(await readSession(handle.db, result.token, T0)).toMatchObject({ name: "Newcomer" });
      expect(await memberRow()).toMatchObject({
        status: "active",
        joinedOn: "2025-01-15",
        failedLogins: 0,
        lockedUntil: null,
      });
      expect((await signIn(OLD)).ok).toBe(false);
      expect((await signIn(NEW)).ok).toBe(true);
      expect(await actions()).toContain("password.reset");
    });

    it("works once, and only the newest link works", async () => {
      await joined();
      const first = await issue();
      const second = await issue(newcomerId, new Date(T0.getTime() + 1000));
      const later = new Date(T0.getTime() + 2000);

      await expect(accept(first.token, { now: later })).rejects.toMatchObject({
        code: "invite_expired",
      });
      await accept(second.token, { password: NEW, now: later });
      await expect(accept(second.token, { now: later })).rejects.toMatchObject({
        code: "invite_used",
      });
    });

    it("is cancelled when the member changes the password themselves", async () => {
      await joined();
      const [session] = await handle.db
        .select()
        .from(sessions)
        .where(eq(sessions.memberId, newcomerId))
        .limit(1);
      const { token } = await issue();

      await handle.db.transaction((tx) =>
        changePassword(tx, {
          session: {
            id: session.id,
            memberId: newcomerId,
            role: "member",
            roles: ["member"],
            name: "Newcomer",
            language: "hi",
          },
          currentPassword: OLD,
          newPassword: NEW,
          now: T0,
        }),
      );

      await expect(accept(token, { now: new Date(T0.getTime() + 1000) })).rejects.toMatchObject({
        code: "invite_expired",
      });
    });

    it("stays dead after the member is deactivated and reactivated", async () => {
      await joined();
      const { token } = await issue();
      await handle.db.transaction((tx) =>
        deactivateMember(tx, { memberId: newcomerId, actorId: ownerId, now: T0 }),
      );
      await expect(issue()).rejects.toMatchObject({ code: "wrong_state" });
      await handle.db.update(members).set({ status: "active" }).where(eq(members.id, newcomerId));

      await expect(accept(token, { now: new Date(T0.getTime() + 1000) })).rejects.toMatchObject({
        code: "invite_expired",
      });
    });
  });

  describe("routes", () => {
    const post = (path: string, body: unknown, cookie?: string, origin: string | null = ORIGIN) =>
      new Request(`${ORIGIN}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(origin ? { origin } : {}),
          ...(cookie ? { cookie } : {}),
        },
        body: JSON.stringify(body),
      });
    // The routes use the shared pool; vitest.config points DATABASE_URL at the test database.
    const asRoute = async (
      route: (req: Request, ctx?: { params?: Promise<{ id: string }> }) => Promise<Response>,
      req: Request,
      id = newcomerId,
    ) => route(req, { params: Promise.resolve({ id }) });

    const cookieFor = async (memberId: string) => {
      const { token } = await createSession(handle.db, memberId, { now: new Date() });
      return `${SESSION_COOKIE}=${token}`;
    };

    it("lets only the Chairman create an invite, and returns the link once", async () => {
      const cookie = await cookieFor(ownerId);
      const response = await asRoute(
        inviteRoute,
        post(`/api/members/${newcomerId}/invite`, {}, cookie),
      );
      expect(response.status).toBe(201);
      const { data } = (await response.json()) as {
        data: { inviteUrl: string; expiresAt: string };
      };
      expect(data.inviteUrl).toMatch(new RegExp(`^${ORIGIN}/invite/[A-Za-z0-9_-]{43}$`));
      const token = data.inviteUrl.split("/").pop()!;
      expect((await handle.db.select().from(invites))[0].tokenHash).toBe(hashToken(token));
    });

    it("holds a Vice Chairman's invite for the Chairman, and refuses a Cashier, a member and a visitor", async () => {
      const added = await handle.db
        .insert(members)
        .values([
          { name: "Cash", phone: "+919844444444", role: "cashier", status: "active" },
          { name: "Plain", phone: "+919855555555", status: "active" },
        ])
        .returning({ id: members.id });
      for (const { id } of added) {
        const response = await asRoute(
          inviteRoute,
          post(`/api/members/${newcomerId}/invite`, {}, await cookieFor(id)),
        );
        expect(response.status).toBe(403);
      }
      const [vice] = await handle.db
        .insert(members)
        .values({ name: "Vice", phone: "+919833333333", role: "vice_chairman", status: "active" })
        .returning({ id: members.id });
      const held = await asRoute(
        inviteRoute,
        post(`/api/members/${newcomerId}/invite`, {}, await cookieFor(vice!.id)),
      );
      expect(held.status).toBe(202);
      expect(await handle.db.select().from(invites)).toHaveLength(0);
      const anonymous = await asRoute(inviteRoute, post(`/api/members/${newcomerId}/invite`, {}));
      expect(anonymous.status).toBe(401);
    });

    it("answers a malformed member id with 400, not a server error", async () => {
      const cookie = await cookieFor(ownerId);
      const response = await asRoute(
        inviteRoute,
        post("/api/members/xyz/invite", {}, cookie),
        "xyz",
      );
      expect(response.status).toBe(400);
    });

    it("accepts over HTTP: sets the session cookie, then the link is dead", async () => {
      const { token } = await issue(newcomerId, new Date());
      const body = { token, password: PASSWORD, language: "en" };
      const response = await acceptRoute(post("/api/invite/accept", body));
      expect(response.status).toBe(200);
      expect(response.headers.get("set-cookie")).toMatch(/^ugff_session=.+HttpOnly/);

      const again = await acceptRoute(post("/api/invite/accept", body));
      expect(again.status).toBe(409);
      expect(await again.json()).toMatchObject({ error: { code: "invite_used" } });
    });

    it("rejects a short password with the field named", async () => {
      const { token } = await issue(newcomerId, new Date());
      const response = await acceptRoute(
        post("/api/invite/accept", { token, password: "short", language: "en" }),
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: { code: "invalid_input", field: "password" },
      });
      expect((await memberRow()).status).toBe("invited");
    });

    it("refuses an unknown or expired link with the right status", async () => {
      const unknown = await acceptRoute(
        post("/api/invite/accept", { token: "nope", password: PASSWORD, language: "en" }),
      );
      expect(unknown.status).toBe(404);
      const { token } = await issue(newcomerId, new Date(Date.now() - days(8)));
      const expired = await acceptRoute(
        post("/api/invite/accept", { token, password: PASSWORD, language: "en" }),
      );
      expect(expired.status).toBe(410);
    });

    it("needs a matching Origin like every state-changing route", async () => {
      const response = await acceptRoute(
        post("/api/invite/accept", {}, undefined, "https://evil.example"),
      );
      expect(response.status).toBe(403);
    });
  });

  describe("inspecting a link for the page", () => {
    it("names the member for a good link and never uses it up", async () => {
      const { token } = await issue();
      const good = { state: "ok", name: "Newcomer", purpose: "join" };
      expect(await inspectInvite(handle.db, token, T0)).toEqual(good);
      expect(await inspectInvite(handle.db, token, T0)).toEqual(good);
      await accept(token); // still works after being inspected
    });

    it("tells unknown, used, expired and replaced links apart", async () => {
      expect(await inspectInvite(handle.db, "no-such-token", T0)).toEqual({ state: "invalid" });

      const first = await issue();
      const expiryEdge = new Date(T0.getTime() + days(INVITE_DAYS));
      expect(await inspectInvite(handle.db, first.token, expiryEdge)).toEqual({
        state: "expired",
      });

      const second = await issue(newcomerId, new Date(T0.getTime() + 1000));
      expect(
        (await inspectInvite(handle.db, first.token, new Date(T0.getTime() + 2000))).state,
      ).toBe("expired");

      await accept(second.token, { now: new Date(T0.getTime() + 3000) });
      expect(
        (await inspectInvite(handle.db, second.token, new Date(T0.getTime() + 4000))).state,
      ).toBe("used");
    });
  });
});
