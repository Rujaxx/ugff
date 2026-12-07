import { readdirSync, readFileSync } from "node:fs";
import { sql, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle } from "@/lib/db/client";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const dialect = new PgDialect();

type Ids = { memberId: string; staffId: string };
type Locked = [string, (ids: Ids) => SQL][];

/** AT-12 and the other database-level integrity rules (FRD section 3). */
describe.skipIf(!testUrl)("triggers", () => {
  let handle: DbHandle;
  let memberId: string;
  let staffId: string;
  let loanId: string;
  let seq = 0;
  let dueSeq = 0;

  /** Drizzle wraps Postgres errors ("Failed query"); the database's own message is in `cause`. */
  const failsWith = async (attempt: Promise<unknown>, pattern: RegExp) => {
    try {
      await attempt;
    } catch (error) {
      const { message, cause } = error as { message: string; cause?: { message?: string } };
      expect(`${message} ${cause?.message ?? ""}`).toMatch(pattern);
      return;
    }
    throw new Error("expected the statement to be rejected");
  };

  const run = (query: ReturnType<typeof sql>) => handle.db.execute(query);
  const idOf = (result: { rows: unknown[] }) => (result.rows[0] as { id: string }).id;
  const uniq = () => `ref-${++seq}`;

  const addPayment = async (amount = 100000) =>
    idOf(
      await run(
        sql`insert into payments (member_id, amount_paise, method, reference, paid_on, recorded_by)
            values (${memberId}, ${amount}, 'upi', ${uniq()}, '2025-03-02', ${staffId})
            returning id`,
      ),
    );

  const addRepayment = async (amount = 100000) =>
    idOf(
      await run(
        sql`insert into loan_repayments (loan_id, amount_paise, method, reference, paid_on, recorded_by)
            values (${loanId}, ${amount}, 'upi', ${uniq()}, '2025-03-02', ${staffId})
            returning id`,
      ),
    );

  const addDue = async (amount = 100000) => {
    const n = dueSeq++;
    const period = `${2030 + Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
    return idOf(
      await run(
        sql`insert into dues (member_id, period, amount_due_paise, due_date)
            values (${memberId}, ${period}, ${amount}, '2030-01-05') returning id`,
      ),
    );
  };

  const addEntry = async () =>
    idOf(
      await run(
        sql`insert into cash_entries (account, direction, amount_paise, category, entry_date, created_by)
            values ('cash', 'in', 5000, 'contribution', '2025-03-02', ${staffId}) returning id`,
      ),
    );

  const addAudit = async () =>
    idOf(
      await run(
        sql`insert into audit_log (actor_id, action, entity_type, entity_id)
            values (${staffId}, 'test.write', 'payments', 'x') returning id`,
      ),
    );

  /** Run statements in one transaction and report whether COMMIT succeeded. */
  const inTransaction = async (statements: ReturnType<typeof sql>[]) => {
    const client = await handle.pool.connect();
    try {
      await client.query("begin");
      for (const statement of statements) {
        const compiled = dialect.sqlToQuery(statement);
        await client.query(compiled.sql, compiled.params as unknown[]);
      }
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  };

  const allocate = (paymentId: string, dueId: string, amount: number) =>
    sql`insert into payment_allocations (payment_id, due_id, amount_paise)
        values (${paymentId}, ${dueId}, ${amount})`;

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
    loanId = idOf(
      await run(
        sql`insert into loans (member_id, requested_paise, purpose, installments_requested)
            values (${memberId}, 500000, 'Tuition', 5) returning id`,
      ),
    );
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("keeps the trigger migration in step with lib/db/triggers/*.sql", () => {
    const dir = "lib/db/triggers/";
    const source = readdirSync(dir)
      .filter((file) => file.endsWith(".sql"))
      .sort()
      .map((file) => readFileSync(dir + file, "utf8").trim());
    // Later trigger changes ship in later migrations, so look at every migration file.
    const migration = readdirSync("lib/db/migrations")
      .filter((file) => file.endsWith(".sql"))
      .map((file) => readFileSync("lib/db/migrations/" + file, "utf8"))
      .join("\n");
    for (const part of source) expect(migration).toContain(part);
  });

  describe("cash_entries and audit_log are insert-only (AT-12)", () => {
    it("still accepts inserts", async () => {
      await addEntry();
      await addAudit();
    });

    it("rejects UPDATE on cash_entries, even a no-op", async () => {
      const id = await addEntry();
      await failsWith(
        run(sql`update cash_entries set narration = 'edited' where id = ${id}`),
        /insert-only/i,
      );
      await failsWith(
        run(sql`update cash_entries set amount_paise = amount_paise where id = ${id}`),
        /insert-only/i,
      );
    });

    it("rejects DELETE and TRUNCATE on cash_entries", async () => {
      const id = await addEntry();
      await failsWith(run(sql`delete from cash_entries where id = ${id}`), /insert-only/i);
      await failsWith(run(sql`truncate cash_entries`), /insert-only/i);
    });

    it("rejects UPDATE on audit_log", async () => {
      const id = await addAudit();
      await failsWith(
        run(sql`update audit_log set action = 'forged' where id = ${id}`),
        /insert-only/i,
      );
    });

    it("rejects DELETE and TRUNCATE on audit_log", async () => {
      const id = await addAudit();
      await failsWith(run(sql`delete from audit_log where id = ${id}`), /insert-only/i);
      await failsWith(run(sql`truncate audit_log`), /insert-only/i);
    });

    it("rejects a TRUNCATE ... CASCADE that would reach any protected table", async () => {
      await failsWith(run(sql`truncate members cascade`), /insert-only|cannot be deleted/i);
    });

    it("leaves the rows untouched after all the failed attempts", async () => {
      const result = await run(
        sql`select count(*)::int as n from audit_log where action = 'forged'`,
      );
      expect(result.rows[0]).toMatchObject({ n: 0 });
    });
  });

  describe.each([
    {
      table: "payments",
      make: () => addPayment(),
      locked: [
        ["amount_paise", () => sql`amount_paise = amount_paise + 1`],
        ["member_id", (ids) => sql`member_id = ${ids.staffId}`],
        ["method", () => sql`method = 'bank'`],
        ["reference", () => sql`reference = 'changed'`],
        ["paid_on", () => sql`paid_on = '2024-01-01'`],
        ["recorded_by", (ids) => sql`recorded_by = ${ids.memberId}`],
        ["recorded_at", () => sql`recorded_at = now() - interval '1 day'`],
        ["reverses_payment_id", () => sql`reverses_payment_id = gen_random_uuid()`],
        ["batch_id", () => sql`batch_id = gen_random_uuid()`],
      ] as Locked,
    },
    {
      table: "loan_repayments",
      make: () => addRepayment(),
      locked: [
        ["amount_paise", () => sql`amount_paise = amount_paise + 1`],
        ["loan_id", () => sql`loan_id = gen_random_uuid()`],
        ["method", () => sql`method = 'bank'`],
        ["reference", () => sql`reference = 'changed'`],
        ["paid_on", () => sql`paid_on = '2024-01-01'`],
        ["recorded_by", (ids) => sql`recorded_by = ${ids.memberId}`],
        ["recorded_at", () => sql`recorded_at = now() - interval '1 day'`],
        ["reverses_repayment_id", () => sql`reverses_repayment_id = gen_random_uuid()`],
        ["batch_id", () => sql`batch_id = gen_random_uuid()`],
      ] as Locked,
    },
  ])("$table accepts updates only to the verification columns", ({ table, make, locked }) => {
    const update = (id: string, assignment: ReturnType<typeof sql>) =>
      run(sql`update ${sql.identifier(table)} set ${assignment} where id = ${id}`);

    it.each(locked)("rejects a change to %s", async (_column, assignment) => {
      const id = await make();
      await expect(update(id, assignment({ memberId, staffId }))).rejects.toThrow();
    });

    it("allows status, verified_by, verified_at, verified_via, member_response, dispute_note and receipt_no", async () => {
      const id = await make();
      await update(id, sql`status = 'verified'`);
      await update(id, sql`verified_by = ${staffId}`);
      await update(id, sql`verified_at = now()`);
      await update(id, sql`verified_via = 'staff'`);
      await update(id, sql`member_response = 'disputed'`);
      await update(id, sql`dispute_note = 'I paid less'`);
      await update(id, sql`receipt_no = ${`UGFF-2031-${String(++seq).padStart(4, "0")}`}`);
      const row = await run(
        sql`select status, member_response, dispute_note from ${sql.identifier(table)} where id = ${id}`,
      );
      expect(row.rows[0]).toMatchObject({
        status: "verified",
        member_response: "disputed",
        dispute_note: "I paid less",
      });
    });

    it("allows several allowed columns in one statement", async () => {
      const id = await make();
      await update(id, sql`status = 'verified', verified_by = ${staffId}, verified_via = 'member'`);
    });

    it("rejects an update that mixes an allowed and a locked column", async () => {
      const id = await make();
      await expect(update(id, sql`status = 'verified', amount_paise = 1`)).rejects.toThrow();
      const row = await run(sql`select status from ${sql.identifier(table)} where id = ${id}`);
      expect(row.rows[0]).toMatchObject({ status: "pending_verification" });
    });

    it("rejects DELETE and TRUNCATE", async () => {
      const id = await make();
      await failsWith(
        run(sql`delete from ${sql.identifier(table)} where id = ${id}`),
        /cannot be deleted|insert-only|not allowed/i,
      );
      await expect(run(sql`truncate ${sql.identifier(table)} cascade`)).rejects.toThrow();
    });
  });

  describe("payment allocations", () => {
    it("commits when allocations equal the payment and fit the dues", async () => {
      const payment = await addPayment(100000);
      const dueA = await addDue(60000);
      const dueB = await addDue(60000);
      await inTransaction([allocate(payment, dueA, 60000), allocate(payment, dueB, 40000)]);
    });

    it("commits when allocations are less than the payment (advance or part-allocated)", async () => {
      const payment = await addPayment(100000);
      const due = await addDue(100000);
      await inTransaction([allocate(payment, due, 30000)]);
    });

    it("fails at commit when allocations exceed the payment", async () => {
      const payment = await addPayment(100000);
      const dueA = await addDue(100000);
      const dueB = await addDue(100000);
      await failsWith(
        inTransaction([allocate(payment, dueA, 100000), allocate(payment, dueB, 1)]),
        /exceed/i,
      );
    });

    it("fails at commit when a due would be over-allocated, across payments", async () => {
      const due = await addDue(100000);
      const first = await addPayment(80000);
      const second = await addPayment(80000);
      await inTransaction([allocate(first, due, 80000)]);
      await failsWith(inTransaction([allocate(second, due, 30000)]), /exceed/i);
    });

    it("lets a due be filled exactly by two payments", async () => {
      const due = await addDue(100000);
      const first = await addPayment(60000);
      const second = await addPayment(40000);
      await inTransaction([allocate(first, due, 60000)]);
      await inTransaction([allocate(second, due, 40000)]);
    });

    it("checks at commit, not per statement: a temporary excess that is fixed in the same transaction passes", async () => {
      const payment = await addPayment(100000);
      const due = await addDue(100000);
      await inTransaction([
        allocate(payment, due, 100000),
        sql`update payment_allocations set amount_paise = 50000 where payment_id = ${payment}`,
      ]);
    });

    it("checks updates to an existing allocation too", async () => {
      const payment = await addPayment(100000);
      const due = await addDue(100000);
      await inTransaction([allocate(payment, due, 50000)]);
      await failsWith(
        inTransaction([
          sql`update payment_allocations set amount_paise = 100001 where payment_id = ${payment}`,
        ]),
        /exceed/i,
      );
    });

    it("refuses to delete an allocation, but a reversed one frees the due", async () => {
      const due = await addDue(100000);
      const first = await addPayment(100000);
      const second = await addPayment(100000);
      await inTransaction([allocate(first, due, 100000)]);
      await expect(
        inTransaction([sql`delete from payment_allocations where payment_id = ${first}`]),
      ).rejects.toThrow(/insert-only|not allowed/i);
      await inTransaction([
        sql`update payment_allocations set reversed_at = now() where payment_id = ${first}`,
      ]);
      await inTransaction([allocate(second, due, 100000)]);
    });

    it("lets only one of two concurrent transactions fill the same due", async () => {
      const due = await addDue(100000);
      const first = await addPayment(100000);
      const second = await addPayment(100000);
      const results = await Promise.allSettled([
        inTransaction([allocate(first, due, 100000)]),
        inTransaction([allocate(second, due, 100000)]),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const total = await run(
        sql`select sum(amount_paise)::int as total from payment_allocations where due_id = ${due} and reversed_at is null`,
      );
      expect(total.rows[0]).toMatchObject({ total: 100000 });
    });
  });
});
