import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle } from "@/lib/db/client";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;

describe.skipIf(!testUrl)("schema C", () => {
  let handle: DbHandle;
  let staffId: string;
  let phoneSeq = 0;

  const run = (query: ReturnType<typeof sql>) => handle.db.execute(query);
  const idOf = (result: { rows: unknown[] }) => (result.rows[0] as { id: string }).id;

  const newMember = async () =>
    idOf(
      await run(
        sql`insert into members (name, phone) values ('X', ${`+9198000${String(10000 + phoneSeq++)}`}) returning id`,
      ),
    );

  const addLoan = (member: string, status = "requested") =>
    run(
      sql`insert into loans (member_id, requested_paise, purpose, installments_requested, status)
          values (${member}, 500000, 'Tuition', 5, ${status}) returning id`,
    );

  const addRepayment = (
    loanId: string,
    fields: { amount?: number; method?: string; reference?: string | null } = {},
  ) =>
    run(
      sql`insert into loan_repayments (loan_id, amount_paise, method, reference, paid_on, recorded_by)
          values (${loanId}, ${fields.amount ?? 100000}, ${fields.method ?? "cash"},
                  ${fields.reference ?? null}, '2025-03-02', ${staffId})
          returning id`,
    );

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    staffId = idOf(
      await run(
        sql`insert into members (name, phone, role) values ('C', '+919822222222', 'cashier') returning id`,
      ),
    );
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  describe("loans", () => {
    it("starts as requested and rejects bad amounts, counts and statuses", async () => {
      const m = await newMember();
      const id = idOf(await addLoan(m));
      const row = await run(sql`select status from loans where id = ${id}`);
      expect(row.rows[0]).toMatchObject({ status: "requested" });
      const bad = await newMember();
      await expect(
        run(
          sql`insert into loans (member_id, requested_paise, purpose, installments_requested)
              values (${bad}, 0, 'x', 3)`,
        ),
      ).rejects.toThrow();
      await expect(
        run(
          sql`insert into loans (member_id, requested_paise, purpose, installments_requested)
              values (${bad}, 1000, 'x', 0)`,
        ),
      ).rejects.toThrow();
      await expect(addLoan(bad, "paused")).rejects.toThrow();
    });

    it("allows only one loan in requested/approved/disbursed per member", async () => {
      const m = await newMember();
      const first = idOf(await addLoan(m));
      await expect(addLoan(m)).rejects.toThrow();
      await run(sql`update loans set status = 'approved' where id = ${first}`);
      await expect(addLoan(m, "disbursed")).rejects.toThrow();
      await run(sql`update loans set status = 'disbursed' where id = ${first}`);
      await expect(addLoan(m)).rejects.toThrow();
    });

    it("allows a new loan once the old one is closed, rejected or cancelled", async () => {
      const m = await newMember();
      for (const finished of ["closed", "rejected", "cancelled"]) {
        await addLoan(m, finished);
      }
      const active = idOf(await addLoan(m));
      await run(sql`update loans set status = 'closed' where id = ${active}`);
      await addLoan(m);
    });

    it("lets different members each hold an active loan", async () => {
      await addLoan(await newMember());
      await addLoan(await newMember());
    });

    it("lets exactly one of many concurrent requests for the same member win", async () => {
      const m = await newMember();
      const attempts = await Promise.allSettled(Array.from({ length: 8 }, () => addLoan(m)));
      expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1);
      expect(attempts.filter((a) => a.status === "rejected")).toHaveLength(7);
      const count = await run(sql`select count(*)::int as n from loans where member_id = ${m}`);
      expect(count.rows[0]).toMatchObject({ n: 1 });
    });
  });

  describe("loan installments", () => {
    it("keeps seq unique per loan and amounts positive", async () => {
      const loanId = idOf(await addLoan(await newMember()));
      await run(
        sql`insert into loan_installments (loan_id, seq, due_date, amount_paise)
            values (${loanId}, 1, '2025-04-05', 100000)`,
      );
      await expect(
        run(
          sql`insert into loan_installments (loan_id, seq, due_date, amount_paise)
              values (${loanId}, 1, '2025-05-05', 100000)`,
        ),
      ).rejects.toThrow();
      await expect(
        run(
          sql`insert into loan_installments (loan_id, seq, due_date, amount_paise)
              values (${loanId}, 2, '2025-05-05', 0)`,
        ),
      ).rejects.toThrow();
      await expect(
        run(
          sql`insert into loan_installments (loan_id, seq, due_date, amount_paise)
              values (${loanId}, 0, '2025-05-05', 100)`,
        ),
      ).rejects.toThrow();
    });

    it("blocks deleting a loan that has installments", async () => {
      const loanId = idOf(await addLoan(await newMember()));
      await run(
        sql`insert into loan_installments (loan_id, seq, due_date, amount_paise)
            values (${loanId}, 1, '2025-04-05', 100000)`,
      );
      await expect(run(sql`delete from loans where id = ${loanId}`)).rejects.toThrow();
    });
  });

  describe("loan repayments", () => {
    let loanId: string;
    beforeAll(async () => {
      loanId = idOf(await addLoan(await newMember()));
    });

    it("defaults to pending verification with no response", async () => {
      const id = idOf(await addRepayment(loanId));
      const row = await run(
        sql`select status, member_response, receipt_no from loan_repayments where id = ${id}`,
      );
      expect(row.rows[0]).toMatchObject({
        status: "pending_verification",
        member_response: "none",
        receipt_no: null,
      });
    });

    it("rejects bad amounts, methods, statuses, responses and verified_via", async () => {
      await expect(addRepayment(loanId, { amount: 0 })).rejects.toThrow();
      await expect(addRepayment(loanId, { amount: -1 })).rejects.toThrow();
      await expect(addRepayment(loanId, { method: "cheque" })).rejects.toThrow();
      const id = idOf(await addRepayment(loanId));
      await expect(
        run(sql`update loan_repayments set status = 'done' where id = ${id}`),
      ).rejects.toThrow();
      await expect(
        run(sql`update loan_repayments set member_response = 'maybe' where id = ${id}`),
      ).rejects.toThrow();
      await expect(
        run(sql`update loan_repayments set verified_via = 'robot' where id = ${id}`),
      ).rejects.toThrow();
    });

    it("rejects a repeated (method, reference) but allows the same reference on another method", async () => {
      await addRepayment(loanId, { method: "upi", reference: "R-1" });
      await expect(addRepayment(loanId, { method: "upi", reference: "R-1" })).rejects.toThrow();
      await addRepayment(loanId, { method: "bank", reference: "R-1" });
    });

    it("allows many repayments without a reference", async () => {
      await addRepayment(loanId);
      await addRepayment(loanId);
    });

    it("rejects a duplicate receipt number", async () => {
      const a = idOf(await addRepayment(loanId));
      const b = idOf(await addRepayment(loanId));
      await run(sql`update loan_repayments set receipt_no = 'UGFF-2025-0100' where id = ${a}`);
      await expect(
        run(sql`update loan_repayments set receipt_no = 'UGFF-2025-0100' where id = ${b}`),
      ).rejects.toThrow();
    });

    it("blocks deleting a loan that has repayments", async () => {
      await addRepayment(loanId);
      await expect(run(sql`delete from loans where id = ${loanId}`)).rejects.toThrow();
    });
  });

  describe("expenses", () => {
    const addExpense = (
      fields: { amount?: number; status?: string; method?: string | null } = {},
    ) =>
      run(
        sql`insert into expenses (submitted_by, category, amount_paise, purpose, status, method)
            values (${staffId}, 'Printing', ${fields.amount ?? 25000}, 'Receipts book',
                    ${fields.status ?? "requested"}, ${fields.method ?? null})
            returning id`,
      );

    it("defaults to requested and rejects bad amounts, statuses and methods", async () => {
      const id = idOf(await addExpense());
      const row = await run(sql`select status from expenses where id = ${id}`);
      expect(row.rows[0]).toMatchObject({ status: "requested" });
      await expect(addExpense({ amount: 0 })).rejects.toThrow();
      await expect(addExpense({ status: "reversed" })).rejects.toThrow();
      await expect(addExpense({ method: "cheque" })).rejects.toThrow();
    });

    it("accepts every FRD status", async () => {
      for (const status of ["requested", "approved", "rejected", "paid", "cancelled"]) {
        await addExpense({ status });
      }
    });

    it("rejects a repeated (method, reference) on expenses", async () => {
      const insert = () =>
        run(
          sql`insert into expenses (submitted_by, category, amount_paise, purpose, method, reference)
              values (${staffId}, 'Misc', 1000, 'x', 'upi', 'E-1')`,
        );
      await insert();
      await expect(insert()).rejects.toThrow();
    });
  });

  describe("corrections", () => {
    const addCorrection = (targetType: string, reason = "Wrong amount", status = "requested") =>
      run(
        sql`insert into corrections (target_type, target_id, reason, requested_by, status)
            values (${targetType}, gen_random_uuid(), ${reason}, ${staffId}, ${status})
            returning id`,
      );

    it("accepts the four target types and defaults to requested", async () => {
      for (const type of ["payment", "loan_repayment", "expense", "cash_entry"]) {
        await addCorrection(type);
      }
      const row = await run(
        sql`select status from corrections where id = ${idOf(await addCorrection("payment"))}`,
      );
      expect(row.rows[0]).toMatchObject({ status: "requested" });
    });

    it("rejects an unknown target type, status or an empty reason", async () => {
      await expect(addCorrection("loan")).rejects.toThrow();
      await expect(addCorrection("payment", "Wrong amount", "paid")).rejects.toThrow();
      await expect(addCorrection("payment", "")).rejects.toThrow();
      await expect(addCorrection("payment", "   ")).rejects.toThrow();
    });
  });
});
