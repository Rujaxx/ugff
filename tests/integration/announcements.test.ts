import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { auditLog, members, notifications } from "@/lib/db/schema";
import { endAnnouncement, listAnnouncements, postAnnouncement } from "@/lib/services/announcements";
import type { Viewer } from "@/lib/services/dues";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-08T04:30:00.000Z"); // 8 Dec 2026, IST

describe.skipIf(!testUrl)("announcements (AT-25)", () => {
  let handle: DbHandle;
  let chairman: Viewer;
  let vice_chairman: Viewer;
  let cashier: Viewer;
  let asha: Viewer;
  let phone = 0;

  const add = async (name: string, role: Viewer["role"], status = "active") => {
    const [row] = await handle.db
      .insert(members)
      .values({ name, phone: `+9198696${String(++phone).padStart(5, "0")}`, role, status })
      .returning({ id: members.id });
    return { id: row!.id, role };
  };
  const tx = <T>(fn: (t: Tx) => Promise<T>) => handle.db.transaction(fn);
  const post = (
    actor: Viewer,
    data: Partial<Parameters<typeof postAnnouncement>[1]["data"]> = {},
  ) =>
    tx((t) =>
      postAnnouncement(t, {
        actor,
        now: NOW,
        data: { title: "Meeting", body: "Sunday at 5.", pinned: false, ...data },
      }),
    );
  const read = (viewer: Viewer, includeEnded = false, now = NOW) =>
    listAnnouncements(handle.db, { viewer, includeEnded, now });

  beforeAll(async () => {
    handle = createDb(testUrl!);
  });

  beforeEach(async () => {
    await resetDatabase(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    chairman = await add("Olive", "chairman");
    vice_chairman = await add("Priya", "vice_chairman");
    cashier = await add("Chetan", "cashier");
    asha = await add("Asha", "member");
    await add("Gone", "member", "inactive");
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("is posted by the Chairman or Vice Chairman, not by anyone else", async () => {
    await post(chairman);
    await post(vice_chairman);
    await expect(post(cashier)).rejects.toMatchObject({ code: "forbidden" });
    await expect(post(asha)).rejects.toMatchObject({ code: "forbidden" });
  });

  it("is seen by every member, pinned first, then newest", async () => {
    await post(chairman, { title: "Old" });
    await post(vice_chairman, { title: "Pinned", pinned: true });
    await post(chairman, { title: "New" });
    for (const viewer of [asha, cashier, vice_chairman, chairman]) {
      expect((await read(viewer)).map((a) => a.title)).toEqual(["Pinned", "New", "Old"]);
    }
  });

  it("notifies every active member except the poster, once", async () => {
    await post(chairman);
    const count = async (id: string) =>
      (await handle.db.select().from(notifications).where(eq(notifications.memberId, id))).filter(
        (n) => n.type === "announcement_posted",
      ).length;
    expect(await count(asha.id)).toBe(1);
    expect(await count(cashier.id)).toBe(1);
    expect(await count(vice_chairman.id)).toBe(1);
    expect(await count(chairman.id)).toBe(0);
    expect((await handle.db.select().from(notifications)).length).toBe(3);
  });

  it("disappears after its end date, and one with no date stays", async () => {
    await post(chairman, { title: "Short", endsOn: "2026-12-10" });
    await post(chairman, { title: "Open" });
    expect((await read(asha)).map((a) => a.title).sort()).toEqual(["Open", "Short"]);
    const later = new Date("2026-12-11T04:30:00.000Z");
    expect((await read(asha, false, later)).map((a) => a.title)).toEqual(["Open"]);
    // The Chairman can still look back at the ended one.
    expect((await read(chairman, true, later)).map((a) => a.active)).toEqual(
      [false, true].reverse(),
    );
  });

  it("refuses an end date in the past", async () => {
    await expect(post(chairman, { endsOn: "2026-12-07" })).rejects.toMatchObject({
      code: "invalid_input",
    });
  });

  it("is ended early by the poster or the Chairman, and leaves Home at once", async () => {
    const { id } = await post(vice_chairman, { title: "Soon over" });
    await expect(
      tx((t) => endAnnouncement(t, { actor: asha, id, now: NOW })),
    ).rejects.toMatchObject({ code: "forbidden" });
    const other = await add("Pia", "vice_chairman");
    await expect(
      tx((t) => endAnnouncement(t, { actor: other, id, now: NOW })),
    ).rejects.toMatchObject({ code: "forbidden" });
    expect((await read(vice_chairman))[0]!.canEnd).toBe(true);
    expect((await read(other))[0]!.canEnd).toBe(false);
    expect((await read(chairman))[0]!.canEnd).toBe(true);
    await tx((t) => endAnnouncement(t, { actor: vice_chairman, id, now: NOW }));
    expect(await read(asha)).toEqual([]);
    await expect(
      tx((t) => endAnnouncement(t, { actor: chairman, id, now: NOW })),
    ).rejects.toMatchObject({ code: "wrong_state" });
    expect((await handle.db.select({ a: auditLog.action }).from(auditLog)).map((r) => r.a)).toEqual(
      expect.arrayContaining(["announcement.post", "announcement.end"]),
    );
  });
});
