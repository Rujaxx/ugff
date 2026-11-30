import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as loginRoute } from "@/app/api/auth/login/route";
import { POST as localeRoute } from "@/app/api/locale/route";
import { hashPassword } from "@/lib/auth/password";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { closeDb, createDb, type DbHandle } from "@/lib/db/client";
import { auditLog, members, notifications } from "@/lib/db/schema";
import { unreadCount } from "@/lib/services/notifications";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const ORIGIN = "http://ugff.test";

describe.skipIf(!testUrl)("language cookie and saved language", () => {
  let handle: DbHandle;
  let memberId: string;
  let cookie: string;

  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    new Request(`${ORIGIN}${path}`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    [{ id: memberId }] = await handle.db
      .insert(members)
      .values({
        name: "Asha",
        phone: "+919876543210",
        passwordHash: await hashPassword("correct-password-1"),
        language: "hi",
      })
      .returning({ id: members.id });
    cookie = `${SESSION_COOKIE}=${(await createSession(handle.db, memberId)).token}`;
  });

  afterAll(async () => {
    await handle.pool.end();
    await closeDb();
  });

  it("login sets the session cookie and the member's language cookie", async () => {
    const response = await loginRoute(
      post("/api/auth/login", { phone: "9876543210", password: "correct-password-1" }),
    );
    expect(response.status).toBe(200);
    const cookies = response.headers.getSetCookie();
    expect(cookies).toHaveLength(2);
    expect(cookies[0]).toMatch(/^ugff_session=.+HttpOnly/);
    expect(cookies[1]).toMatch(/^ugff_lang=hi;/);
  });

  it("sets the cookie for a visitor without touching any member", async () => {
    const response = await localeRoute(post("/api/locale", { language: "en" }));
    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie()[0]).toMatch(/^ugff_lang=en;/);
    const [row] = await handle.db.select().from(members).where(eq(members.id, memberId));
    expect(row.language).toBe("hi");
  });

  it("saves the language on the signed-in member and audits the change", async () => {
    const response = await localeRoute(post("/api/locale", { language: "en" }, { cookie }));
    expect(response.status).toBe(200);
    const [row] = await handle.db.select().from(members).where(eq(members.id, memberId));
    expect(row.language).toBe("en");
    const rows = await handle.db.select().from(auditLog);
    expect(rows.filter((r) => r.action === "member.language_change")).toHaveLength(1);

    // Choosing the same language again writes nothing more.
    await localeRoute(post("/api/locale", { language: "en" }, { cookie }));
    const again = await handle.db.select().from(auditLog);
    expect(again.filter((r) => r.action === "member.language_change")).toHaveLength(1);
  });

  it("rejects an unsupported language", async () => {
    const response = await localeRoute(post("/api/locale", { language: "fr" }));
    expect(response.status).toBe(400);
  });

  it("counts only this member's unread notifications", async () => {
    const [other] = await handle.db
      .insert(members)
      .values({ name: "Other", phone: "+919811111119" })
      .returning({ id: members.id });
    await handle.db.insert(notifications).values([
      { memberId, type: "due_reminder" },
      { memberId, type: "due_reminder" },
      { memberId, type: "due_reminder", readAt: new Date() },
      { memberId: other.id, type: "due_reminder" },
    ]);
    expect(await unreadCount(handle.db, memberId)).toBe(2);
    expect(await unreadCount(handle.db, other.id)).toBe(1);
  });
});
