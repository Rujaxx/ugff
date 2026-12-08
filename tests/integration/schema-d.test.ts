import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle } from "@/lib/db/client";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;

describe.skipIf(!testUrl)("schema D", () => {
  let handle: DbHandle;
  let memberId: string;

  const run = (query: ReturnType<typeof sql>) => handle.db.execute(query);
  const idOf = (result: { rows: unknown[] }) => (result.rows[0] as { id: string }).id;

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    memberId = idOf(
      await run(sql`insert into members (name, phone) values ('M', '+919811111111') returning id`),
    );
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("has the FRD tables plus receipt_counters and the Release 2 tables", async () => {
    const result = await run(
      sql`select table_name from information_schema.tables
          where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name`,
    );
    const names = (result.rows as { table_name: string }[]).map((r) => r.table_name);
    expect(names).toEqual([
      "announcements",
      "audit_log",
      "cash_entries",
      "contribution_rules",
      "corrections",
      "dues",
      "expenses",
      "fine_payments",
      "fines",
      "installment_changes",
      "investment_events",
      "investments",
      "invites",
      "loan_fees",
      "loan_installments",
      "loan_repayments",
      "loans",
      "member_adjustments",
      "member_roles",
      "members",
      "notifications",
      "payment_allocations",
      "payments",
      "pending_changes",
      "period_closings",
      "proposal_voters",
      "proposal_votes",
      "proposals",
      "push_subscriptions",
      "receipt_counters",
      "sessions",
      "settings",
    ]);
  });

  describe("cash_entries", () => {
    const addEntry = (
      f: {
        account?: string;
        direction?: string;
        amount?: number;
        category?: string;
        sourceType?: string | null;
        sourceId?: string | null;
        reverses?: string | null;
      } = {},
    ) =>
      run(
        sql`insert into cash_entries (account, direction, amount_paise, category, source_type,
                                      source_id, entry_date, created_by, reverses_entry_id)
            values (${f.account ?? "cash"}, ${f.direction ?? "in"}, ${f.amount ?? 100000},
                    ${f.category ?? "contribution"}, ${f.sourceType ?? null},
                    ${f.sourceId ?? null}, '2025-03-02', ${memberId}, ${f.reverses ?? null})
            returning id`,
      );

    it("accepts a valid entry and rejects bad amount, account, direction or category", async () => {
      await addEntry();
      await expect(addEntry({ amount: 0 })).rejects.toThrow();
      await expect(addEntry({ amount: -100 })).rejects.toThrow();
      await expect(addEntry({ account: "wallet" })).rejects.toThrow();
      await expect(addEntry({ direction: "sideways" })).rejects.toThrow();
      await expect(addEntry({ category: "gift" })).rejects.toThrow();
    });

    it("accepts every FRD category", async () => {
      for (const category of [
        "opening",
        "contribution",
        "loan_out",
        "loan_back",
        "expense",
        "adjustment",
      ]) {
        await addEntry({ category });
      }
    });

    it("requires source_type and source_id together", async () => {
      const source = idOf(await run(sql`select gen_random_uuid() as id`));
      await addEntry({ sourceType: "payment", sourceId: source });
      await expect(addEntry({ sourceType: "payment", sourceId: null })).rejects.toThrow();
      await expect(addEntry({ sourceType: null, sourceId: source })).rejects.toThrow();
    });

    it("allows an entry to be reversed once, by an opposite-direction row", async () => {
      const original = idOf(await addEntry());
      await addEntry({ direction: "out", reverses: original });
      await expect(addEntry({ direction: "out", reverses: original })).rejects.toThrow();
    });

    it("rejects a reversal that points at a missing entry", async () => {
      const ghost = idOf(await run(sql`select gen_random_uuid() as id`));
      await expect(addEntry({ direction: "out", reverses: ghost })).rejects.toThrow();
    });
  });

  describe("notifications", () => {
    const addNote = (f: { type?: string; dedupeKey?: string | null; member?: string } = {}) =>
      run(
        sql`insert into notifications (member_id, type, dedupe_key)
            values (${f.member ?? memberId}, ${f.type ?? "due_reminder"}, ${f.dedupeKey ?? null})
            returning id`,
      );

    it("stores type with params defaulting to an empty object and unread", async () => {
      const id = idOf(await addNote());
      const row = await run(
        sql`select params, read_at, title, body from notifications where id = ${id}`,
      );
      expect(row.rows[0]).toMatchObject({ params: {}, read_at: null, title: null, body: null });
    });

    it("stores structured params as JSONB", async () => {
      const id = idOf(
        await run(
          sql`insert into notifications (member_id, type, params)
              values (${memberId}, 'payment_verified', ${JSON.stringify({ period: "2025-03" })}::jsonb)
              returning id`,
        ),
      );
      const row = await run(
        sql`select params->>'period' as period from notifications where id = ${id}`,
      );
      expect(row.rows[0]).toMatchObject({ period: "2025-03" });
    });

    it("rejects a blank type", async () => {
      await expect(addNote({ type: "  " })).rejects.toThrow();
    });

    it("enforces a unique dedupe key but allows many without one", async () => {
      await addNote({ dedupeKey: "due:2025-03:m1" });
      await expect(addNote({ dedupeKey: "due:2025-03:m1" })).rejects.toThrow();
      await addNote({ dedupeKey: null });
      await addNote({ dedupeKey: null });
    });

    it("lets ON CONFLICT DO NOTHING make a reminder idempotent", async () => {
      const insert = () =>
        run(
          sql`insert into notifications (member_id, type, dedupe_key)
              values (${memberId}, 'due_reminder', 'due:2025-04:m1')
              on conflict do nothing returning id`,
        );
      expect((await insert()).rows).toHaveLength(1);
      expect((await insert()).rows).toHaveLength(0);
    });
  });

  describe("audit_log", () => {
    it("stores before/after JSON and a timestamp, with a null actor for system jobs", async () => {
      const id = idOf(
        await run(
          sql`insert into audit_log (actor_id, action, entity_type, entity_id, before, after, ip)
              values (null, 'dues.generate', 'dues', 'batch-1', null,
                      ${JSON.stringify({ count: 11 })}::jsonb, '127.0.0.1')
              returning id`,
        ),
      );
      const row = await run(sql`select at, actor_id, after from audit_log where id = ${id}`);
      expect(row.rows[0]).toMatchObject({ actor_id: null, after: { count: 11 } });
      expect((row.rows[0] as { at: string }).at).toBeTruthy();
    });

    it("rejects a blank action or entity type and a missing actor reference", async () => {
      await expect(
        run(sql`insert into audit_log (action, entity_type) values ('', 'members')`),
      ).rejects.toThrow();
      await expect(
        run(sql`insert into audit_log (action, entity_type) values ('x', ' ')`),
      ).rejects.toThrow();
      await expect(
        run(
          sql`insert into audit_log (actor_id, action, entity_type)
              values (gen_random_uuid(), 'x', 'members')`,
        ),
      ).rejects.toThrow();
    });
  });

  describe("push_subscriptions", () => {
    const addSub = (endpoint: string) =>
      run(
        sql`insert into push_subscriptions (member_id, endpoint, p256dh, auth)
            values (${memberId}, ${endpoint}, 'key', 'secret') returning id`,
      );

    it("keeps endpoint unique", async () => {
      await addSub("https://push.example/abc");
      await expect(addSub("https://push.example/abc")).rejects.toThrow();
      await addSub("https://push.example/def");
    });

    it("blocks deleting a member who has a subscription", async () => {
      await expect(run(sql`delete from members where id = ${memberId}`)).rejects.toThrow();
    });
  });
});
