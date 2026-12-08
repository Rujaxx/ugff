/* eslint-disable @typescript-eslint/no-explicit-any */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as announcementsGet, POST as announcementsPost } from "@/app/api/announcements/route";
import { POST as approveRoute } from "@/app/api/changes/[id]/approve/route";
import { POST as rejectRoute } from "@/app/api/changes/[id]/reject/route";
import { GET as changesGet } from "@/app/api/changes/route";
import { POST as paymentsPost } from "@/app/api/payments/route";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { closeDb, createDb, type DbHandle } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import {
  announcements,
  auditLog,
  memberRoles,
  members,
  notifications,
  payments,
  pendingChanges,
} from "@/lib/db/schema";
import { HELD_ROUTES } from "@/lib/held-routes.generated";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const ORIGIN = "http://localhost";
type Who = "chairman" | "vice" | "dual" | "cashier" | "asha";

describe.skipIf(!testUrl)("held changes (AT-27)", () => {
  let handle: DbHandle;
  const ids = {} as Record<Who, string>;
  let phone = 0;

  const add = async (name: string, role: string) => {
    const [row] = await handle.db
      .insert(members)
      .values({
        name,
        phone: `+9198698${String(++phone).padStart(5, "0")}`,
        role,
        status: "active",
      })
      .returning({ id: members.id });
    return row!.id;
  };

  const call = async (
    who: Who,
    handler: (req: Request, ctx?: any) => Promise<Response>,
    method: string,
    url: string,
    body?: unknown,
    params: Record<string, string> = {},
  ) => {
    const { token } = await createSession(handle.db, ids[who]);
    const headers = new Headers({ cookie: `${SESSION_COOKIE}=${token}` });
    if (method !== "GET") {
      headers.set("origin", ORIGIN);
      headers.set("content-type", "application/json");
    }
    const response = await handler(
      new Request(`${ORIGIN}${url}`, {
        method,
        headers,
        body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
      }),
      { params: Promise.resolve(params) },
    );
    return {
      status: response.status,
      json: (await response.json()) as { data?: any; error?: any },
    };
  };

  const post = (who: Who, title = "Meeting", extra: object = {}) =>
    call(who, announcementsPost, "POST", "/api/announcements", {
      title,
      body: "Sunday at 5.",
      pinned: false,
      ...extra,
    });
  const approve = (who: Who, id: string) =>
    call(who, approveRoute, "POST", `/api/changes/${id}/approve`, {}, { id });
  const reject = (who: Who, id: string, note?: string) =>
    call(who, rejectRoute, "POST", `/api/changes/${id}/reject`, { note }, { id });
  const shown = async () => handle.db.select().from(announcements);

  beforeAll(async () => {
    handle = createDb(testUrl!);
  });
  beforeEach(async () => {
    await resetDatabase(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    await seedContributionRules(handle.db);
    ids.chairman = await add("Olive", "chairman");
    ids.vice = await add("Vikram", "vice_chairman");
    ids.dual = await add("Dual", "vice_chairman");
    await handle.db.insert(memberRoles).values({ memberId: ids.dual, role: "cashier" });
    ids.cashier = await add("Chetan", "cashier");
    ids.asha = await add("Asha", "member");
  });
  afterAll(async () => {
    await handle.pool.end();
    await closeDb();
  });

  it("holds a Vice Chairman's change: nothing happens until the Chairman approves", async () => {
    const held = await post("vice");
    expect(held.status).toBe(202);
    expect(held.json.data).toMatchObject({ held: true });
    expect(await shown()).toHaveLength(0);

    const [change] = await handle.db.select().from(pendingChanges);
    expect(change).toMatchObject({ status: "pending", route: "POST /announcements" });
    expect(change!.requestedBy).toBe(ids.vice);
    const told = await handle.db
      .select()
      .from(notifications)
      .where(eq(notifications.memberId, ids.chairman));
    expect(told.map((n) => n.type)).toEqual(["change_pending"]);

    const done = await approve("chairman", change!.id);
    expect(done.status).toBe(200);
    expect(done.json.data).toMatchObject({ status: "approved" });
    const [row] = await shown();
    expect(row).toMatchObject({ title: "Meeting", createdBy: ids.vice });
    const actions = (await handle.db.select({ a: auditLog.action }).from(auditLog)).map((r) => r.a);
    expect(actions).toEqual(
      expect.arrayContaining(["change.hold", "change.approve", "announcement.post"]),
    );
    const back = await handle.db
      .select()
      .from(notifications)
      .where(eq(notifications.memberId, ids.vice));
    expect(back.map((n) => n.type)).toContain("change_approved");
  });

  it("applies nothing when the Chairman rejects, and cannot decide twice", async () => {
    await post("vice");
    const [change] = await handle.db.select().from(pendingChanges);
    expect((await reject("chairman", change!.id, "Not now")).status).toBe(200);
    expect(await shown()).toHaveLength(0);
    const [after] = await handle.db.select().from(pendingChanges);
    expect(after).toMatchObject({ status: "rejected", decisionNote: "Not now" });
    expect((await approve("chairman", change!.id)).status).toBe(409);
    expect(await shown()).toHaveLength(0);
  });

  it("keeps a change that cannot be applied as failed, with the reason", async () => {
    await post("vice", "Old news", { endsOn: "2999-01-01" });
    await handle.db.update(pendingChanges).set({
      body: { title: "Old news", body: "x", pinned: false, endsOn: "2001-01-01" },
    });
    const [change] = await handle.db.select().from(pendingChanges);
    const result = await approve("chairman", change!.id);
    expect(result.json.data).toMatchObject({ status: "failed" });
    const [after] = await handle.db.select().from(pendingChanges);
    expect(after!.status).toBe("failed");
    expect((after!.result as { code: string }).code).toBe("invalid_input");
    expect(await shown()).toHaveLength(0);
  });

  it("lets only the Chairman decide, and a Vice Chairman see only their own", async () => {
    await post("vice");
    await post("dual", "Second");
    const [change] = await handle.db.select().from(pendingChanges);
    expect((await approve("vice", change!.id)).status).toBe(403);
    expect((await reject("cashier", change!.id)).status).toBe(403);
    const mine = await call("vice", changesGet, "GET", "/api/changes");
    expect(mine.json.data.changes).toHaveLength(1);
    const all = await call("chairman", changesGet, "GET", "/api/changes");
    expect(all.json.data.changes).toHaveLength(2);
    expect((await call("asha", changesGet, "GET", "/api/changes")).status).toBe(403);
  });

  it("does not hold the Chairman, reading, or what another role of the person allows", async () => {
    expect((await post("chairman")).status).toBe(201);
    // Reading is never held.
    const read = await call("vice", announcementsGet, "GET", "/api/announcements");
    expect(read.status).toBe(200);
    // Recording a payment is a Cashier's job: the person who is also Cashier does it directly.
    const body = { memberId: ids.asha, amountPaise: 50000, method: "cash", paidOn: "2026-12-08" };
    const direct = await call("dual", paymentsPost, "POST", "/api/payments", body);
    expect([200, 201]).toContain(direct.status);
    expect(await handle.db.select().from(payments)).toHaveLength(1);
    // The same call by a Vice Chairman alone is held.
    const held = await call("vice", paymentsPost, "POST", "/api/payments", body);
    expect(held.status).toBe(202);
    expect(await handle.db.select().from(payments)).toHaveLength(1);
    // The person's Vice Chairman acts (announcing) are still held.
    expect((await post("dual", "From dual")).status).toBe(202);
  });

  it("lists every staff write route, so a held change can always be run again", () => {
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name === "route.ts") {
          const text = readFileSync(full, "utf8");
          // The Chairman-only decision routes are never held.
          if (!text.includes("requireRole") || full.includes(`${path.sep}changes${path.sep}`))
            continue;
          const rel = "/" + path.relative("app/api", path.dirname(full)).split(path.sep).join("/");
          for (const m of text.matchAll(/export const (POST|PATCH|PUT|DELETE)\b/g)) {
            found.push(`${m[1]} ${rel === "/." ? "" : rel}`);
          }
        }
      }
    };
    walk("app/api");
    expect(found.sort()).toEqual(Object.keys(HELD_ROUTES).sort());
  });
});
