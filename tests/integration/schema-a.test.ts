import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle } from "@/lib/db/client";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;

describe.skipIf(!testUrl)("schema A", () => {
  let handle: DbHandle;

  const run = (query: ReturnType<typeof sql>) => handle.db.execute(query);
  const addMember = (phone: string, extra = "", role = "member", status = "active") =>
    run(
      sql.raw(
        `insert into members (name, phone, role, status${extra ? ", email" : ""})
         values ('Test', '${phone}', '${role}', '${status}'${extra ? `, '${extra}'` : ""})`,
      ),
    );

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("seeds the default settings", async () => {
    const rows = await run(sql`select key, value from settings order by key`);
    expect(rows.rows).toEqual([
      { key: "due_day", value: 5 },
      { key: "members_can_submit_expenses", value: false },
      { key: "require_member_confirmation", value: true },
    ]);
  });

  it("rejects a duplicate phone", async () => {
    await addMember("+919800000001");
    await expect(addMember("+919800000001")).rejects.toThrow();
  });

  it("rejects a phone that is not a +91 mobile number", async () => {
    await expect(addMember("9800000002")).rejects.toThrow();
    await expect(addMember("+915800000002")).rejects.toThrow();
  });

  it("rejects a duplicate email, ignoring case, but allows many without one", async () => {
    await addMember("+919800000003", "A@Example.com");
    await expect(addMember("+919800000004", "a@example.com")).rejects.toThrow();
    await addMember("+919800000005");
    await addMember("+919800000006");
  });

  it("rejects a second active chairman but allows an inactive one", async () => {
    await addMember("+919800000010", "", "chairman");
    await expect(addMember("+919800000011", "", "chairman")).rejects.toThrow();
    await addMember("+919800000012", "", "chairman", "inactive");
  });

  it("rejects an unknown role or status", async () => {
    await expect(addMember("+919800000020", "", "admin")).rejects.toThrow();
    await expect(addMember("+919800000021", "", "member", "gone")).rejects.toThrow();
  });

  it("refuses to delete a member who has an invite", async () => {
    const created = await run(
      sql`insert into members (name, phone) values ('Inv', '+919800000030') returning id`,
    );
    const memberId = (created.rows[0] as { id: string }).id;
    await run(
      sql`insert into invites (member_id, token_hash, expires_at)
          values (${memberId}, 'hash-1', now() + interval '1 day')`,
    );
    await expect(run(sql`delete from members where id = ${memberId}`)).rejects.toThrow();
  });

  it("allows one contribution rule per member per month and one group default", async () => {
    await run(
      sql`insert into contribution_rules (member_id, amount_paise, effective_from)
          values (null, 50000, '2024-01-01')`,
    );
    await expect(
      run(
        sql`insert into contribution_rules (member_id, amount_paise, effective_from)
            values (null, 60000, '2024-01-01')`,
      ),
    ).rejects.toThrow();
    const m = await run(sql`select id from members where phone = '+919800000001'`);
    const memberId = (m.rows[0] as { id: string }).id;
    await run(
      sql`insert into contribution_rules (member_id, amount_paise, effective_from)
          values (${memberId}, 70000, '2024-01-01')`,
    );
    await expect(
      run(
        sql`insert into contribution_rules (member_id, amount_paise, effective_from)
            values (${memberId}, 80000, '2024-01-01')`,
      ),
    ).rejects.toThrow();
  });

  it("rejects a non-positive amount and a rule that does not start on the 1st", async () => {
    await expect(
      run(
        sql`insert into contribution_rules (amount_paise, effective_from) values (0, '2024-02-01')`,
      ),
    ).rejects.toThrow();
    await expect(
      run(
        sql`insert into contribution_rules (amount_paise, effective_from) values (100, '2024-02-15')`,
      ),
    ).rejects.toThrow();
  });
});
