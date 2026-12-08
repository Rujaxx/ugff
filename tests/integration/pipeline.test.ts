import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { requireOwnRecord, requireRole } from "@/lib/auth/guards";
import {
  SESSION_COOKIE,
  SESSION_DAYS,
  clearedSessionCookie,
  createSession,
  deleteAllSessions,
  deleteSession,
  readSession,
  sessionCookie,
  tokenFromCookieHeader,
} from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle } from "@/lib/db/client";
import { auditLog, members, sessions } from "@/lib/db/schema";
import { AppError, errorBody } from "@/lib/http/errors";
import { withHandler } from "@/lib/http/handler";
import { audit } from "@/lib/services/audit";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const ORIGIN = "http://ugff.test";

describe.skipIf(!testUrl)("request pipeline", () => {
  let handle: DbHandle;
  let ownerId: string;
  let memberId: string;
  let otherId: string;
  let phoneSeq = 0;

  const addMember = async (role = "member", status = "active") => {
    const [row] = await handle.db
      .insert(members)
      .values({
        name: `${role} ${phoneSeq}`,
        phone: `+9198000${String(20000 + phoneSeq++)}`,
        role,
        status,
      })
      .returning({ id: members.id });
    return row.id;
  };

  const request = (
    path: string,
    init: { method?: string; origin?: string | null; cookie?: string; body?: unknown } = {},
  ) => {
    const headers = new Headers();
    if (init.origin !== null && init.method && init.method !== "GET") {
      headers.set("origin", init.origin ?? ORIGIN);
    }
    if (init.cookie) headers.set("cookie", init.cookie);
    if (init.body !== undefined) headers.set("content-type", "application/json");
    return new Request(`${ORIGIN}${path}`, {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  };

  const cookieFor = (token: string) => `${SESSION_COOKIE}=${token}`;
  const json = async (response: Response) =>
    (await response.json()) as {
      data: unknown;
      error: { code: string; message: string; field?: string; requestId: string };
    };

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    ownerId = await addMember("chairman");
    memberId = await addMember("member");
    otherId = await addMember("member");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  describe("errors", () => {
    it("gives each code its FRD status", () => {
      expect(new AppError("invalid_input", "x").status).toBe(400);
      expect(new AppError("unauthenticated", "x").status).toBe(401);
      expect(new AppError("forbidden", "x").status).toBe(403);
      expect(new AppError("not_found", "x").status).toBe(404);
      expect(new AppError("wrong_state", "x").status).toBe(409);
      expect(new AppError("insufficient_funds", "x").status).toBe(422);
    });

    it("builds the envelope { error: { code, message, field?, requestId } }", () => {
      const error = new AppError("invalid_input", "Enter an amount", { field: "amount" });
      expect(errorBody(error, "req-1")).toEqual({
        error: {
          code: "invalid_input",
          message: "Enter an amount",
          field: "amount",
          requestId: "req-1",
        },
      });
      expect(errorBody(new AppError("not_found", "Gone"), "req-2").error).not.toHaveProperty(
        "field",
      );
    });
  });

  describe("withHandler", () => {
    it("wraps a result in { data } with a request id header", async () => {
      const handler = withHandler(async () => ({ hello: "world" }), { db: handle.db });
      const response = await handler(request("/api/x"));
      expect(response.status).toBe(200);
      expect(await json(response)).toEqual({ data: { hello: "world" } });
      expect(response.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
    });

    it("uses a fresh request id each time", async () => {
      const handler = withHandler(async () => null, { db: handle.db });
      const a = (await handler(request("/api/x"))).headers.get("x-request-id");
      const b = (await handler(request("/api/x"))).headers.get("x-request-id");
      expect(a).not.toBe(b);
    });

    it("passes route params through", async () => {
      const handler = withHandler<{ id: string }>(async ({ params }) => params.id, {
        db: handle.db,
      });
      const response = await handler(request("/api/x/7"), { params: Promise.resolve({ id: "7" }) });
      expect((await json(response)).data).toBe("7");
    });

    it("turns an AppError into the envelope, with the same request id in the header", async () => {
      const handler = withHandler(
        async () => {
          throw new AppError("wrong_state", "Already verified");
        },
        { db: handle.db },
      );
      const response = await handler(request("/api/x"));
      const body = await json(response);
      expect(response.status).toBe(409);
      expect(body.error).toMatchObject({ code: "wrong_state", message: "Already verified" });
      expect(body.error.requestId).toBe(response.headers.get("x-request-id"));
    });

    it("rejects a body that fails the schema with 400 and the field name", async () => {
      const schema = z.object({ amount: z.number().int().positive() });
      const handler = withHandler(async ({ body }) => (await body(schema)).amount, {
        db: handle.db,
      });
      const bad = await handler(request("/api/x", { method: "POST", body: { amount: -5 } }));
      expect(bad.status).toBe(400);
      expect((await json(bad)).error).toMatchObject({ code: "invalid_input", field: "amount" });
      const good = await handler(request("/api/x", { method: "POST", body: { amount: 5 } }));
      expect((await json(good)).data).toBe(5);
    });

    it("rejects a body that is not JSON with 400", async () => {
      const handler = withHandler(async ({ body }) => body(z.object({})), { db: handle.db });
      const req = new Request(`${ORIGIN}/api/x`, {
        method: "POST",
        headers: { origin: ORIGIN },
        body: "{not json",
      });
      const response = await handler(req);
      expect(response.status).toBe(400);
      expect((await json(response)).error.code).toBe("invalid_input");
    });

    it("validates the query string", async () => {
      const handler = withHandler(
        async ({ query }) => query(z.object({ limit: z.coerce.number().int().max(200) })).limit,
        { db: handle.db },
      );
      expect((await json(await handler(request("/api/x?limit=50")))).data).toBe(50);
      const bad = await handler(request("/api/x?limit=500"));
      expect(bad.status).toBe(400);
      expect((await json(bad)).error.field).toBe("limit");
    });

    it("hides unexpected errors behind a generic 500 and logs no message text", async () => {
      const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const handler = withHandler(
        async () => {
          throw new Error("secret-password-hunter2 leaked in message");
        },
        { db: handle.db },
      );
      const response = await handler(request("/api/x"));
      const body = await json(response);
      expect(response.status).toBe(500);
      expect(body.error.code).toBe("internal_error");
      expect(JSON.stringify(body)).not.toContain("hunter2");
      const logged = JSON.stringify(spy.mock.calls);
      expect(logged).toContain(body.error.requestId);
      expect(logged).not.toContain("hunter2");
    });

    it("lets a handler return its own Response and still adds the request id", async () => {
      const handler = withHandler(async () => new Response(null, { status: 204 }), {
        db: handle.db,
      });
      const response = await handler(request("/api/x"));
      expect(response.status).toBe(204);
      expect(response.headers.get("x-request-id")).toBeTruthy();
    });
  });

  describe("Origin check on state-changing requests", () => {
    const handler = () => withHandler(async () => "ok", { db: handle.db });

    it.each(["POST", "PUT", "PATCH", "DELETE"])(
      "accepts %s with a matching Origin",
      async (method) => {
        expect((await handler()(request("/api/x", { method }))).status).toBe(200);
      },
    );

    it.each(["POST", "PUT", "PATCH", "DELETE"])(
      "refuses %s with a foreign Origin",
      async (method) => {
        const response = await handler()(
          request("/api/x", { method, origin: "https://evil.example" }),
        );
        expect(response.status).toBe(403);
        expect((await json(response)).error.code).toBe("bad_origin");
      },
    );

    it("accepts an Origin that matches the Host the browser used (dev by LAN address)", async () => {
      const post = (origin: string, host: string) =>
        handler()(new Request(`${ORIGIN}/api/x`, { method: "POST", headers: { origin, host } }));
      expect((await post("http://192.168.29.87:3000", "192.168.29.87:3000")).status).toBe(200);
      // A page on another site still carries its own origin, whatever Host says.
      expect((await post("https://evil.example", "192.168.29.87:3000")).status).toBe(403);
      expect((await post("http://192.168.29.87:9999", "192.168.29.87:3000")).status).toBe(403);
    });

    it("refuses a missing Origin and the literal 'null' Origin", async () => {
      expect((await handler()(request("/api/x", { method: "POST", origin: null }))).status).toBe(
        403,
      );
      expect((await handler()(request("/api/x", { method: "POST", origin: "null" }))).status).toBe(
        403,
      );
    });

    it("refuses a look-alike Origin (same host, different scheme or port)", async () => {
      for (const origin of [
        "https://ugff.test",
        "http://ugff.test:8080",
        "http://ugff.test.evil.example",
      ]) {
        expect((await handler()(request("/api/x", { method: "POST", origin }))).status).toBe(403);
      }
    });

    it("does not check Origin on GET", async () => {
      const response = await handler()(request("/api/x", { origin: "https://evil.example" }));
      expect(response.status).toBe(200);
    });

    it("runs the Origin check before the handler does anything", async () => {
      const ran = vi.fn();
      const guarded = withHandler(async () => ran(), { db: handle.db });
      await guarded(request("/api/x", { method: "POST", origin: "https://evil.example" }));
      expect(ran).not.toHaveBeenCalled();
    });
  });

  describe("sessions", () => {
    it("stores only the SHA-256 of the token, never the token", async () => {
      const { token, expiresAt } = await createSession(handle.db, memberId, { userAgent: "UA/1" });
      const rows = await handle.db.select().from(sessions).where(eq(sessions.memberId, memberId));
      const row = rows.find(
        (r) => r.tokenHash === createHash("sha256").update(token).digest("hex"),
      );
      expect(row).toBeDefined();
      expect(JSON.stringify(rows)).not.toContain(token);
      expect(row!.userAgent).toBe("UA/1");
      expect(expiresAt.getTime() - Date.now()).toBeGreaterThan((SESSION_DAYS - 0.01) * 86_400_000);
      expect(expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(SESSION_DAYS * 86_400_000);
    });

    it("reads a valid session with the member's role", async () => {
      const { token } = await createSession(handle.db, ownerId);
      const session = await readSession(handle.db, token);
      expect(session).toMatchObject({ memberId: ownerId, role: "chairman" });
    });

    it("returns null for an unknown token, an empty token and a revoked session", async () => {
      expect(await readSession(handle.db, "nope")).toBeNull();
      expect(await readSession(handle.db, "")).toBeNull();
      const { token } = await createSession(handle.db, memberId);
      await handle.db
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(eq(sessions.memberId, memberId));
      expect(await readSession(handle.db, token)).toBeNull();
      await handle.db.delete(sessions).where(eq(sessions.memberId, memberId));
    });

    it("returns null once the session has expired", async () => {
      const { token } = await createSession(handle.db, memberId);
      const later = new Date(Date.now() + (SESSION_DAYS + 1) * 86_400_000);
      expect(await readSession(handle.db, token, later)).toBeNull();
      expect(await readSession(handle.db, token)).not.toBeNull();
    });

    it("returns null when the member is no longer active", async () => {
      const inactive = await addMember("member", "inactive");
      const { token } = await createSession(handle.db, inactive);
      expect(await readSession(handle.db, token)).toBeNull();
    });

    it("logout deletes the row", async () => {
      const { token } = await createSession(handle.db, memberId);
      const hash = createHash("sha256").update(token).digest("hex");
      await deleteSession(handle.db, token);
      expect(await readSession(handle.db, token)).toBeNull();
      const left = await handle.db.select().from(sessions).where(eq(sessions.tokenHash, hash));
      expect(left).toHaveLength(0);
    });

    it("deactivating a member can end all their sessions at once", async () => {
      const a = await createSession(handle.db, otherId);
      const b = await createSession(handle.db, otherId);
      const keep = await createSession(handle.db, memberId);
      expect(await deleteAllSessions(handle.db, otherId)).toBe(2);
      expect(await readSession(handle.db, a.token)).toBeNull();
      expect(await readSession(handle.db, b.token)).toBeNull();
      expect(await readSession(handle.db, keep.token)).not.toBeNull();
    });
  });

  describe("session cookie", () => {
    it("is httpOnly, Secure, SameSite=Lax, site-wide, and lasts 14 days", () => {
      const expiresAt = new Date("2030-01-15T00:00:00Z");
      const header = sessionCookie("tok_123", expiresAt);
      expect(header).toContain(`${SESSION_COOKIE}=tok_123`);
      expect(header).toContain("HttpOnly");
      expect(header).toContain("Secure");
      expect(header).toContain("SameSite=Lax");
      expect(header).toContain("Path=/");
      expect(header).toContain(`Max-Age=${14 * 86_400}`);
      expect(header).toContain(`Expires=${expiresAt.toUTCString()}`);
      expect(SESSION_DAYS).toBe(14);
    });

    it("clears the cookie with the same flags", () => {
      const header = clearedSessionCookie();
      expect(header).toContain(`${SESSION_COOKIE}=;`);
      expect(header).toContain("Max-Age=0");
      expect(header).toContain("HttpOnly");
      expect(header).toContain("Secure");
      expect(header).toContain("SameSite=Lax");
    });

    it("finds the token among other cookies, and returns null when absent", () => {
      expect(tokenFromCookieHeader(`a=1; ${SESSION_COOKIE}=abc_-123; b=2`)).toBe("abc_-123");
      expect(tokenFromCookieHeader(`${SESSION_COOKIE}=only`)).toBe("only");
      expect(tokenFromCookieHeader("a=1; b=2")).toBeNull();
      expect(tokenFromCookieHeader(null)).toBeNull();
      expect(tokenFromCookieHeader(`${SESSION_COOKIE}=`)).toBeNull();
      expect(tokenFromCookieHeader(`x${SESSION_COOKIE}=abc`)).toBeNull();
    });
  });

  describe("guards", () => {
    const whoAmI = () =>
      withHandler(async ({ requireSession }) => (await requireSession()).role, { db: handle.db });

    it("answers 401 with no session, with a garbage cookie, and after logout", async () => {
      const none = await whoAmI()(request("/api/me"));
      expect(none.status).toBe(401);
      expect((await json(none)).error.code).toBe("unauthenticated");
      expect((await whoAmI()(request("/api/me", { cookie: cookieFor("garbage") }))).status).toBe(
        401,
      );
      const { token } = await createSession(handle.db, memberId);
      await deleteSession(handle.db, token);
      expect((await whoAmI()(request("/api/me", { cookie: cookieFor(token) }))).status).toBe(401);
    });

    it("lets a valid session through", async () => {
      const { token } = await createSession(handle.db, memberId);
      const response = await whoAmI()(request("/api/me", { cookie: cookieFor(token) }));
      expect(response.status).toBe(200);
      expect((await json(response)).data).toBe("member");
    });

    it("answers 403 for the wrong role and passes the right one", async () => {
      const handler = withHandler(
        async ({ requireSession }) => {
          const session = await requireSession();
          requireRole(session, ["chairman", "vice_chairman"]);
          return "approved";
        },
        { db: handle.db },
      );
      const asMember = await createSession(handle.db, memberId);
      const forbidden = await handler(request("/api/x", { cookie: cookieFor(asMember.token) }));
      expect(forbidden.status).toBe(403);
      expect((await json(forbidden)).error.code).toBe("forbidden");
      const asOwner = await createSession(handle.db, ownerId);
      expect((await handler(request("/api/x", { cookie: cookieFor(asOwner.token) }))).status).toBe(
        200,
      );
    });

    it("checks the session before the role, and the role before the body", async () => {
      const handler = withHandler(
        async ({ requireSession, body }) => {
          requireRole(await requireSession(), ["chairman"]);
          return body(z.object({ a: z.string() }));
        },
        { db: handle.db },
      );
      const anon = await handler(request("/api/x", { method: "POST", body: {} }));
      expect(anon.status).toBe(401);
      const asMember = await createSession(handle.db, memberId);
      const wrongRole = await handler(
        request("/api/x", { method: "POST", body: {}, cookie: cookieFor(asMember.token) }),
      );
      expect(wrongRole.status).toBe(403);
    });

    it("requireOwnRecord: a member sees their own record, not someone else's", async () => {
      const handler = withHandler<{ id: string }>(
        async ({ requireSession, params }) => {
          requireOwnRecord(await requireSession(), params.id);
          return "ok";
        },
        { db: handle.db },
      );
      const asMember = await createSession(handle.db, memberId);
      const cookie = cookieFor(asMember.token);
      expect(
        (
          await handler(request("/api/m", { cookie }), {
            params: Promise.resolve({ id: memberId }),
          })
        ).status,
      ).toBe(200);
      const other = await handler(request("/api/m", { cookie }), {
        params: Promise.resolve({ id: otherId }),
      });
      expect(other.status).toBe(403);
      expect((await json(other)).error.code).toBe("forbidden");
    });

    it("requireOwnRecord: staff roles may read any member's record", async () => {
      const staff = await addMember("cashier");
      const { token } = await createSession(handle.db, staff);
      const handler = withHandler(
        async ({ requireSession }) => {
          requireOwnRecord(await requireSession(), memberId);
          return "ok";
        },
        { db: handle.db },
      );
      expect((await handler(request("/api/m", { cookie: cookieFor(token) }))).status).toBe(200);
    });
  });

  describe("audit log", () => {
    it("writes the row inside the caller's transaction", async () => {
      await handle.db.transaction(async (tx) => {
        await audit.log(tx, {
          actorId: ownerId,
          action: "member.update",
          entityType: "members",
          entityId: memberId,
          before: { name: "Old" },
          after: { name: "New" },
          ip: "203.0.113.9",
        });
      });
      const rows = await handle.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "member.update"));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        actorId: ownerId,
        entityType: "members",
        entityId: memberId,
        before: { name: "Old" },
        after: { name: "New" },
        ip: "203.0.113.9",
      });
    });

    it("disappears with the transaction when the transaction rolls back", async () => {
      await expect(
        handle.db.transaction(async (tx) => {
          await audit.log(tx, {
            actorId: ownerId,
            action: "rolled.back",
            entityType: "x",
            entityId: "1",
          });
          throw new Error("boom");
        }),
      ).rejects.toThrow("boom");
      const rows = await handle.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "rolled.back"));
      expect(rows).toHaveLength(0);
    });

    it("rolls back with a handler that fails after auditing", async () => {
      const handler = withHandler(
        async ({ db }) => {
          await db.transaction(async (tx) => {
            await audit.log(tx, {
              actorId: ownerId,
              action: "handler.fail",
              entityType: "x",
              entityId: "1",
            });
            throw new AppError("wrong_state", "nope");
          });
        },
        { db: handle.db },
      );
      expect((await handler(request("/api/x"))).status).toBe(409);
      const rows = await handle.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "handler.fail"));
      expect(rows).toHaveLength(0);
    });

    it("accepts a system actor (null) and never stores password or token hashes", async () => {
      await handle.db.transaction(async (tx) => {
        await audit.log(tx, {
          actorId: null,
          action: "secrets.check",
          entityType: "members",
          entityId: memberId,
          before: { name: "A", passwordHash: "$argon2id$abc", nested: { token_hash: "deadbeef" } },
          after: { password_hash: "$argon2id$xyz", tokenHash: "cafe", ok: 1 },
        });
      });
      const [row] = await handle.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "secrets.check"));
      expect(row.actorId).toBeNull();
      const stored = JSON.stringify([row.before, row.after]);
      expect(stored).not.toContain("argon2id");
      expect(stored).not.toContain("deadbeef");
      expect(stored).not.toContain("cafe");
      expect(row.after).toMatchObject({ ok: 1 });
      expect(row.before).toMatchObject({ name: "A" });
    });

    it("the handler context offers the client IP for the audit row", async () => {
      const handler = withHandler(async ({ ip }) => ip, { db: handle.db });
      const req = request("/api/x");
      req.headers.set("x-forwarded-for", "198.51.100.7, 10.0.0.1");
      expect((await json(await handler(req))).data).toBe("198.51.100.7");
      expect((await json(await handler(request("/api/x")))).data).toBeNull();
    });
  });
});
