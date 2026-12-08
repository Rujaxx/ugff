import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as listRoute } from "@/app/api/notifications/route";
import { POST as readRoute } from "@/app/api/notifications/read/route";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { closeDb, createDb, type DbHandle } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import { members, notifications } from "@/lib/db/schema";
import { dayGroup, textArgs } from "@/lib/notification-text";
import { listNotifications, markRead, notify, unreadCount } from "@/lib/services/notifications";
import {
  confirmPayment,
  disputePayment,
  rejectPayment,
  verifyPayment,
} from "@/lib/services/payment-flow";
import { recordPayment } from "@/lib/services/payments";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-04T04:30:00.000Z");

describe("notification text helpers", () => {
  it("formats the amount as rupees and blanks missing params", () => {
    expect(textArgs({ amountPaise: 150000, memberName: "Asha", reason: null })).toEqual({
      amount: "₹1,500",
      memberName: "Asha",
      reason: "",
    });
  });
  it("groups by IST calendar day", () => {
    const now = new Date("2026-12-04T10:00:00Z"); // 15:30 IST on the 4th
    expect(dayGroup(new Date("2026-12-04T00:00:00Z"), now)).toBe("today");
    expect(dayGroup(new Date("2026-12-03T20:00:00Z"), now)).toBe("today"); // 01:30 IST on the 4th
    expect(dayGroup(new Date("2026-12-03T10:00:00Z"), now)).toBe("yesterday");
    expect(dayGroup(new Date("2026-11-30T10:00:00Z"), now)).toBe("earlier");
  });
});

describe.skipIf(!testUrl)("notifications", () => {
  let handle: DbHandle;
  let chairman: { id: string; role: "chairman" };
  let cashier: { id: string; role: "cashier" };
  let asha: string;
  let ravi: string;
  let phoneSeq = 0;
  const tokens: Record<string, string> = {};

  const add = async (name: string, role = "member") => {
    const [row] = await handle.db
      .insert(members)
      .values({
        name,
        phone: `+9198700${String(++phoneSeq).padStart(5, "0")}`,
        role,
        status: "active",
      })
      .returning({ id: members.id });
    return row.id;
  };
  const note = (memberId: string, type = "payment_recorded", at?: Date) =>
    handle.db
      .insert(notifications)
      .values({ memberId, type, params: { amountPaise: 100000 }, createdAt: at })
      .returning({ id: notifications.id })
      .then(([r]) => r.id);
  const api = (route: typeof listRoute, who: string, url: string, body?: unknown) =>
    route(
      new Request(`http://localhost:3000${url}`, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          cookie: `${SESSION_COOKIE}=${tokens[who]}`,
          "content-type": "application/json",
          origin: "http://localhost:3000",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    await seedContributionRules(handle.db);
    chairman = { id: await add("Chairman", "chairman"), role: "chairman" };
    cashier = { id: await add("Cleo", "cashier"), role: "cashier" };
    asha = await add("Asha");
    ravi = await add("Ravi");
    for (const [k, id] of Object.entries({ asha, ravi })) {
      tokens[k] = (await createSession(handle.db, id)).token;
    }
  });
  afterAll(async () => {
    await handle?.pool.end();
    await closeDb();
  });

  it("stores type and params, and counts unread", async () => {
    await notify(handle.db, {
      memberId: asha,
      type: "payment_recorded",
      params: { amountPaise: 100000, memberName: "Asha" },
      link: "/payments/x",
    });
    expect(await unreadCount(handle.db, asha)).toBe(1);
    const { items, unread } = await listNotifications(handle.db, asha);
    expect(unread).toBe(1);
    expect(items[0]).toMatchObject({
      type: "payment_recorded",
      params: { amountPaise: 100000, memberName: "Asha" },
      link: "/payments/x",
      read: false,
    });
  });

  it("skips a second notification with the same dedupe key", async () => {
    const input = { memberId: ravi, type: "dues_reminder", dedupeKey: "reminder:ravi:2026-12" };
    await notify(handle.db, input);
    await notify(handle.db, input);
    const rows = await handle.db
      .select()
      .from(notifications)
      .where(eq(notifications.memberId, ravi));
    expect(rows.filter((r) => r.dedupeKey === input.dedupeKey)).toHaveLength(1);
    await markRead(handle.db, ravi, { all: true });
  });

  it("lists newest first and pages back with nextBefore", async () => {
    const eve = await add("Eve");
    const ids: string[] = [];
    for (let i = 0; i < 5; i++)
      ids.push(await note(eve, "payment_recorded", new Date(NOW.getTime() + i * 60000)));
    const first = await listNotifications(handle.db, eve, { limit: 2 });
    expect(first.items.map((x) => x.id)).toEqual([ids[4], ids[3]]);
    expect(first.nextBefore).not.toBeNull();
    const second = await listNotifications(handle.db, eve, {
      limit: 2,
      before: new Date(first.nextBefore!),
    });
    expect(second.items.map((x) => x.id)).toEqual([ids[2], ids[1]]);
    const last = await listNotifications(handle.db, eve, {
      limit: 2,
      before: new Date(second.nextBefore!),
    });
    expect(last.items.map((x) => x.id)).toEqual([ids[0]]);
    expect(last.nextBefore).toBeNull();
  });

  it("marks only the member's own notifications read, never someone else's", async () => {
    const mine = await note(asha);
    const theirs = await note(ravi);
    expect(await markRead(handle.db, asha, { ids: [mine, theirs] })).toBe(1);
    const [row] = await handle.db.select().from(notifications).where(eq(notifications.id, theirs));
    expect(row.readAt).toBeNull();
    expect(await markRead(handle.db, asha, { ids: [mine] })).toBe(0); // already read
  });

  it("marks all of mine read, and lowers the unread count to zero", async () => {
    await note(asha);
    await note(asha);
    const before = await unreadCount(handle.db, asha);
    expect(before).toBeGreaterThan(1);
    expect(await markRead(handle.db, asha, { all: true })).toBe(before);
    expect(await unreadCount(handle.db, asha)).toBe(0);
  });

  describe("over HTTP", () => {
    it("lists my own with the unread count, and rejects bad input", async () => {
      const mine = await note(asha);
      await note(ravi);
      const res = await api(listRoute, "asha", "/api/notifications");
      const { data } = await res.json();
      expect(data.items.every((i: { id: string }) => i.id)).toBe(true);
      expect(data.items.map((i: { id: string }) => i.id)).toContain(mine);
      expect(data.unread).toBe(1);
      expect((await api(listRoute, "asha", "/api/notifications?limit=0")).status).toBe(400);
      expect((await api(listRoute, "asha", "/api/notifications?before=yesterday")).status).toBe(
        400,
      );
    });

    it("marks read by ids or all, and refuses an empty or mixed body", async () => {
      const id = await note(asha);
      const one = await api(readRoute, "asha", "/api/notifications/read", { ids: [id] });
      expect((await one.json()).data.marked).toBe(1);
      await note(asha);
      const unread = await unreadCount(handle.db, asha);
      expect(unread).toBeGreaterThanOrEqual(1);
      const all = await api(readRoute, "asha", "/api/notifications/read", { all: true });
      expect((await all.json()).data.marked).toBe(unread);
      expect(await unreadCount(handle.db, asha)).toBe(0);
      for (const bad of [
        {},
        { ids: [] },
        { ids: ["nope"] },
        { all: true, ids: [id] },
        { all: false },
      ]) {
        expect((await api(readRoute, "asha", "/api/notifications/read", bad)).status).toBe(400);
      }
    });
  });

  describe("events from payments reach the people in 6C", () => {
    const rec = async (memberId: string) =>
      (
        await handle.db.transaction((tx) =>
          recordPayment(tx, {
            actorId: cashier.id,
            now: NOW,
            data: { memberId, amountPaise: 100000, method: "cash", paidOn: "2026-12-03" },
          }),
        )
      ).payment;
    const typesFor = async (memberId: string) =>
      (
        await handle.db.select().from(notifications).where(eq(notifications.memberId, memberId))
      ).map((n) => n.type);

    it("covers record, confirm, verify, reject and dispute, with the member's name", async () => {
      const zed = await add("Zed Zee");
      const p = await rec(zed);
      expect(await typesFor(zed)).toContain("payment_recorded");
      await handle.db.transaction((tx) =>
        confirmPayment(tx, { paymentId: p.id, actor: { id: zed, role: "member" }, now: NOW }),
      );
      const confirmed = (
        await handle.db.select().from(notifications).where(eq(notifications.memberId, cashier.id))
      ).filter((n) => n.type === "payment_confirmed");
      expect(confirmed.at(-1)?.params).toMatchObject({
        memberName: "Zed Zee",
        amountPaise: 100000,
      });

      const q = await rec(zed);
      await handle.db.transaction((tx) =>
        verifyPayment(tx, { paymentId: q.id, actor: chairman, now: NOW }),
      );
      expect(await typesFor(zed)).toContain("payment_verified");

      const r = await rec(zed);
      await handle.db.transaction((tx) =>
        rejectPayment(tx, { paymentId: r.id, actor: chairman, reason: "Wrong", now: NOW }),
      );
      expect(await typesFor(zed)).toContain("payment_rejected");

      await handle.db.transaction((tx) =>
        disputePayment(tx, {
          paymentId: q.id,
          actor: { id: zed, role: "member" },
          note: "Hmm",
          now: NOW,
        }),
      );
      expect(await typesFor(chairman.id)).toContain("payment_disputed");
    });
  });
});
