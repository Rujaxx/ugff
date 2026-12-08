import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { verifyPassword } from "@/lib/auth/password";
import { createSession, readSession } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle } from "@/lib/db/client";
import { auditLog, contributionRules, members, sessions } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { setupChairman } from "@/lib/services/setup-chairman";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const PASSWORD = "first-owner-password";

describe.skipIf(!testUrl)("setup-chairman", () => {
  let handle: DbHandle;

  const owners = () => handle.db.select().from(members).where(eq(members.role, "chairman"));
  const run = (input: Partial<Parameters<typeof setupChairman>[1]> = {}) =>
    handle.db.transaction((tx) =>
      setupChairman(tx, { phone: "98765 43210", password: PASSWORD, ...input }),
    );
  const expectCode = async (promise: Promise<unknown>, code: string) => {
    const error = await promise.then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
  };

  // Every test starts from a freshly migrated, empty database. (The protected tables cannot be
  // truncated, which is the point of them, so the whole schema is rebuilt.)
  beforeEach(async () => {
    await handle?.pool.end();
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("creates the single active Chairman from a phone number and password", async () => {
    expect(await run()).toMatchObject({ action: "created" });
    const rows = await owners();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      role: "chairman",
      status: "active",
      phone: "+919876543210",
      language: "en",
      failedLogins: 0,
    });
    expect(rows[0].passwordHash).not.toContain(PASSWORD);
    expect(await verifyPassword(rows[0].passwordHash, PASSWORD)).toBe(true);
    expect(await verifyPassword(rows[0].passwordHash, "wrong-password-1")).toBe(false);
  });

  it("seeds the contribution rules too", async () => {
    await run();
    const rules = await handle.db.select().from(contributionRules);
    expect(rules.map((r) => r.amountPaise).sort((a, b) => a - b)).toEqual([50000, 100000]);
  });

  it("records the creation in the audit log without any password material", async () => {
    await run({ ip: "203.0.113.5" });
    const [chairman] = await owners();
    const rows = await handle.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "chairman.create"));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorId: null,
      entityType: "members",
      entityId: chairman.id,
      ip: "203.0.113.5",
    });
    expect(JSON.stringify(rows[0])).not.toContain("argon2");
    expect(JSON.stringify(rows[0])).not.toContain(PASSWORD);
  });

  it("refuses to run twice and leaves the Chairman untouched", async () => {
    await run();
    const [before] = await owners();
    await expectCode(run({ password: "another-password-9" }), "wrong_state");
    const after = await owners();
    expect(after).toHaveLength(1);
    expect(after[0].passwordHash).toBe(before.passwordHash);
    const logged = await handle.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityType, "members"));
    expect(logged).toHaveLength(1);
  });

  it("with the reset flag, changes the password, clears the lockout and ends all sessions", async () => {
    await run();
    const [chairman] = await owners();
    await handle.db
      .update(members)
      .set({ failedLogins: 5, lockedUntil: new Date(Date.now() + 900_000) })
      .where(eq(members.id, chairman.id));
    const { token } = await createSession(handle.db, chairman.id);

    expect(await run({ password: "brand-new-password", resetPassword: true })).toMatchObject({
      action: "reset",
    });

    const [after] = await owners();
    expect(await verifyPassword(after.passwordHash, "brand-new-password")).toBe(true);
    expect(await verifyPassword(after.passwordHash, PASSWORD)).toBe(false);
    expect(after).toMatchObject({ id: chairman.id, failedLogins: 0, lockedUntil: null });
    expect(await readSession(handle.db, token)).toBeNull();
    expect(await handle.db.select().from(sessions)).toHaveLength(0);
    const rows = await handle.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "chairman.reset_password"));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actorId: null, entityId: chairman.id });
    expect(JSON.stringify(rows[0])).not.toContain("argon2");
  });

  it("refuses a reset for a phone number that is not the Chairman's", async () => {
    await run();
    const [before] = await owners();
    await expectCode(
      run({ phone: "9123456789", password: "brand-new-password", resetPassword: true }),
      "forbidden",
    );
    expect((await owners())[0].passwordHash).toBe(before.passwordHash);
  });

  it("the reset flag does nothing useful when there is no Chairman yet: it creates one", async () => {
    expect(await run({ resetPassword: true })).toMatchObject({ action: "created" });
    expect(await owners()).toHaveLength(1);
  });

  it("refuses a phone number that already belongs to another member, creating nothing", async () => {
    await handle.db.insert(members).values({ name: "M", phone: "+919876543210" });
    await expectCode(run(), "phone_taken");
    expect(await owners()).toHaveLength(0);
    expect(await handle.db.select().from(contributionRules)).toHaveLength(0);
  });

  it("rejects an invalid phone number and a short password", async () => {
    await expectCode(run({ phone: "12345" }), "invalid_input");
    await expectCode(run({ password: "short" }), "invalid_input");
    await expectCode(run({ password: "" }), "invalid_input");
    expect(await owners()).toHaveLength(0);
  });

  it("lets only one of two simultaneous runs create the Chairman", async () => {
    const results = await Promise.allSettled([run(), run({ phone: "9111111111" })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failure = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(failure.reason).toBeInstanceOf(AppError);
    expect(await owners()).toHaveLength(1);
  });

  it("allows a new Chairman when the previous one is inactive", async () => {
    await run();
    const [first] = await owners();
    await handle.db.update(members).set({ status: "inactive" }).where(eq(members.id, first.id));
    expect(await run({ phone: "9111111111" })).toMatchObject({ action: "created" });
    expect((await owners()).filter((o) => o.status === "active")).toHaveLength(1);
  });
});
