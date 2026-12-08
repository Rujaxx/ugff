import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET, PATCH } from "@/app/api/me/route";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle } from "@/lib/db/client";
import { auditLog, members } from "@/lib/db/schema";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;

describe.skipIf(!testUrl)("own profile (T4.6)", () => {
  let handle: DbHandle;
  let meId: string;
  let otherId: string;
  let token: string;

  const call = (method: "GET" | "PATCH", body?: unknown) => {
    const url = "http://localhost:3000/api/me";
    const headers: Record<string, string> = {
      cookie: `${SESSION_COOKIE}=${token}`,
      origin: "http://localhost:3000",
    };
    if (body !== undefined) headers["content-type"] = "application/json";
    const req = new Request(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return (method === "GET" ? GET : PATCH)(req, { params: Promise.resolve({}) });
  };

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    const [me] = await handle.db
      .insert(members)
      .values({
        name: "Mina",
        phone: "+919800000501",
        role: "cashier",
        status: "active",
        passwordHash: "x",
      })
      .returning({ id: members.id });
    const [other] = await handle.db
      .insert(members)
      .values({
        name: "Other",
        phone: "+919800000502",
        email: "taken@example.com",
        status: "active",
        passwordHash: "x",
      })
      .returning({ id: members.id });
    meId = me.id;
    otherId = other.id;
    token = (await createSession(handle.db, meId)).token;
  });
  afterAll(async () => {
    await handle.pool.end();
  });

  it("returns the member's own details", async () => {
    const res = await call("GET");
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data).toMatchObject({ id: meId, name: "Mina", phone: "+919800000501", language: "en" });
    expect(data.address).toBeNull();
  });

  it("saves address, emergency contact and email, and audits the previous values", async () => {
    const res = await call("PATCH", {
      address: "  12 Park Road, Pune ",
      emergencyContactName: "Asha",
      emergencyContactPhone: "98 7654 3210",
      email: "mina@example.com",
    });
    expect(res.status).toBe(200);
    const [row] = await handle.db.select().from(members).where(eq(members.id, meId));
    expect(row).toMatchObject({
      address: "12 Park Road, Pune",
      emergencyContactName: "Asha",
      emergencyContactPhone: "+919876543210",
      email: "mina@example.com",
    });
    const logs = await handle.db.select().from(auditLog).where(eq(auditLog.entityId, meId));
    const entry = logs.find((l) => l.action === "member.profile_update");
    expect(entry?.actorId).toBe(meId);
    expect(entry?.before).toMatchObject({ address: null, email: null });
  });

  it("clears a field with a blank value", async () => {
    await call("PATCH", { address: "" });
    const [row] = await handle.db.select().from(members).where(eq(members.id, meId));
    expect(row.address).toBeNull();
  });

  it("never changes role, status or phone", async () => {
    for (const body of [{ role: "chairman" }, { status: "inactive" }, { phone: "9800000599" }]) {
      const res = await call("PATCH", body);
      expect(res.status).toBe(400);
    }
    const [row] = await handle.db.select().from(members).where(eq(members.id, meId));
    expect(row).toMatchObject({ role: "cashier", status: "active", phone: "+919800000501" });
  });

  it("refuses a bad emergency phone and a bad email under their field", async () => {
    const phone = await call("PATCH", { emergencyContactPhone: "123" });
    expect(phone.status).toBe(400);
    const email = await call("PATCH", { email: "nope" });
    expect(email.status).toBe(400);
  });

  it("refuses an email another member has", async () => {
    const res = await call("PATCH", { email: "TAKEN@example.com" });
    expect(res.status).toBe(409);
    const { error } = await res.json();
    expect(error.field).toBe("email");
    expect(otherId).toBeTruthy();
  });

  it("saves the language on the member and in the cookie", async () => {
    const res = await call("PATCH", { language: "hi" });
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain("ugff_lang=hi");
    const [row] = await handle.db.select().from(members).where(eq(members.id, meId));
    expect(row.language).toBe("hi");
    const bad = await call("PATCH", { language: "fr" });
    expect(bad.status).toBe(400);
  });

  it("writes no audit row when nothing changed", async () => {
    const before = await handle.db.select().from(auditLog).where(eq(auditLog.entityId, meId));
    await call("PATCH", { language: "hi" });
    const after = await handle.db.select().from(auditLog).where(eq(auditLog.entityId, meId));
    expect(after.length).toBe(before.length);
  });
});
