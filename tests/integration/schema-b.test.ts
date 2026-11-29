import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle } from "@/lib/db/client";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;

describe.skipIf(!testUrl)("schema B", () => {
  let handle: DbHandle;
  let memberId: string;
  let staffId: string;

  const run = (query: ReturnType<typeof sql>) => handle.db.execute(query);
  const idOf = (result: { rows: unknown[] }) => (result.rows[0] as { id: string }).id;

  const addPayment = (
    fields: { amount?: number; method?: string; reference?: string | null } = {},
  ) =>
    run(
      sql`insert into payments (member_id, amount_paise, method, reference, paid_on, recorded_by)
          values (${memberId}, ${fields.amount ?? 100000}, ${fields.method ?? "cash"},
                  ${fields.reference ?? null}, '2025-03-02', ${staffId})
          returning id`,
    );

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    memberId = idOf(
      await run(sql`insert into members (name, phone) values ('M', '+919811111111') returning id`),
    );
    staffId = idOf(
      await run(
        sql`insert into members (name, phone, role) values ('C', '+919822222222', 'cashier') returning id`,
      ),
    );
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("defaults a new payment to pending verification with no response", async () => {
    const id = idOf(await addPayment());
    const row = await run(
      sql`select status, member_response, receipt_no, recorded_at from payments where id = ${id}`,
    );
    expect(row.rows[0]).toMatchObject({
      status: "pending_verification",
      member_response: "none",
      receipt_no: null,
    });
    expect((row.rows[0] as { recorded_at: string }).recorded_at).toBeTruthy();
  });

  it("rejects a zero or negative amount", async () => {
    await expect(addPayment({ amount: 0 })).rejects.toThrow();
    await expect(addPayment({ amount: -5 })).rejects.toThrow();
  });

  it("rejects an unknown method, status, response or verified_via", async () => {
    await expect(addPayment({ method: "cheque" })).rejects.toThrow();
    const id = idOf(await addPayment());
    await expect(run(sql`update payments set status = 'done' where id = ${id}`)).rejects.toThrow();
    await expect(
      run(sql`update payments set member_response = 'maybe' where id = ${id}`),
    ).rejects.toThrow();
    await expect(
      run(sql`update payments set verified_via = 'robot' where id = ${id}`),
    ).rejects.toThrow();
  });

  it("rejects a repeated (method, reference) but allows the same reference on another method", async () => {
    await addPayment({ method: "upi", reference: "UTR-1" });
    await expect(addPayment({ method: "upi", reference: "UTR-1" })).rejects.toThrow();
    await addPayment({ method: "bank", reference: "UTR-1" });
  });

  it("allows many payments without a reference", async () => {
    await addPayment({ reference: null });
    await addPayment({ reference: null });
  });

  it("rejects a duplicate receipt number", async () => {
    const a = idOf(await addPayment());
    const b = idOf(await addPayment());
    await run(sql`update payments set receipt_no = 'UGFF-2025-0001' where id = ${a}`);
    await expect(
      run(sql`update payments set receipt_no = 'UGFF-2025-0001' where id = ${b}`),
    ).rejects.toThrow();
  });

  it("allows one due per member per period and validates the period", async () => {
    await run(
      sql`insert into dues (member_id, period, amount_due_paise, due_date)
          values (${memberId}, '2025-03', 100000, '2025-03-05')`,
    );
    await expect(
      run(
        sql`insert into dues (member_id, period, amount_due_paise, due_date)
            values (${memberId}, '2025-03', 100000, '2025-03-05')`,
      ),
    ).rejects.toThrow();
    await expect(
      run(
        sql`insert into dues (member_id, period, amount_due_paise, due_date)
            values (${memberId}, '2025-13', 100000, '2025-03-05')`,
      ),
    ).rejects.toThrow();
  });

  it("allocates a payment to a due once, with a positive amount", async () => {
    const paymentId = idOf(await addPayment());
    const dueId = idOf(
      await run(
        sql`insert into dues (member_id, period, amount_due_paise, due_date)
            values (${memberId}, '2025-04', 100000, '2025-04-05') returning id`,
      ),
    );
    await run(
      sql`insert into payment_allocations (payment_id, due_id, amount_paise)
          values (${paymentId}, ${dueId}, 100000)`,
    );
    await expect(
      run(
        sql`insert into payment_allocations (payment_id, due_id, amount_paise)
            values (${paymentId}, ${dueId}, 1)`,
      ),
    ).rejects.toThrow();
    await expect(run(sql`delete from payments where id = ${paymentId}`)).rejects.toThrow();
  });

  it("keeps one receipt counter row per year and increments atomically", async () => {
    await run(sql`insert into receipt_counters (year) values (2025)`);
    await expect(run(sql`insert into receipt_counters (year) values (2025)`)).rejects.toThrow();
    const next = await run(
      sql`update receipt_counters set last = last + 1 where year = 2025 returning last`,
    );
    expect((next.rows[0] as { last: number }).last).toBe(1);
  });
});
