import { sql } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db/client";

type Executor = Pick<Db | Tx, "execute">;

export interface FundReport {
  /** Sum of `opening` entries, net of any reversed by a correction. */
  openingPaise: number;
  inPaise: number;
  outPaise: number;
  /** Σ in − Σ out over the whole cash book: the fund balance. */
  balancePaise: number;
  cashPaise: number;
  bankPaise: number;
  /** Empty when the books are consistent. */
  problems: string[];
}

const num = (value: unknown) => Number(value ?? 0);

/** The fund balance, as one query reused by every caller (loan and expense approval, reports). */
export async function fundBalance(db: Executor): Promise<number> {
  const result = await db.execute(
    sql`select coalesce(sum(case direction when 'in' then amount_paise else -amount_paise end), 0)
        as balance from cash_entries`,
  );
  return num((result.rows[0] as { balance: unknown }).balance);
}

const SOURCE_TABLES = [
  ["payment", "payments"],
  ["loan_repayment", "loan_repayments"],
  ["loan", "loans"],
  ["expense", "expenses"],
  ["member_adjustment", "member_adjustments"],
  ["fine_payment", "fine_payments"],
  ["investment", "investments"],
  ["investment_event", "investment_events"],
] as const;

/**
 * Compute the fund (opening + Σin − Σout) and look for drift: anything that makes the cash
 * book disagree with itself or with the rest of the data. Read-only.
 */
export async function checkFund(db: Executor): Promise<FundReport> {
  const problems: string[] = [];

  const totals = (
    await db.execute(
      sql`select
            coalesce(sum(case direction when 'in' then amount_paise else -amount_paise end)
                     filter (where category = 'opening'), 0) as opening,
            coalesce(sum(amount_paise) filter (where direction = 'in'), 0) as total_in,
            coalesce(sum(amount_paise) filter (where direction = 'out'), 0) as total_out,
            coalesce(sum(case direction when 'in' then amount_paise else -amount_paise end)
                     filter (where account = 'cash'), 0) as cash,
            coalesce(sum(case direction when 'in' then amount_paise else -amount_paise end)
                     filter (where account = 'bank'), 0) as bank
          from cash_entries`,
    )
  ).rows[0] as Record<string, unknown>;

  const inPaise = num(totals.total_in);
  const outPaise = num(totals.total_out);
  const cashPaise = num(totals.cash);
  const bankPaise = num(totals.bank);
  const balancePaise = inPaise - outPaise;

  // Two independent ways of adding up the same book must agree.
  if (cashPaise + bankPaise !== balancePaise) {
    problems.push(
      `cash (${cashPaise}) + bank (${bankPaise}) differs from the fund balance (${balancePaise})`,
    );
  }
  if (balancePaise < 0) problems.push(`the fund balance is negative (${balancePaise} paise)`);

  // Opening balances recorded in settings must match the opening entries, per account.
  const openings = await db.execute(
    sql`select s.key, s.value::text as value,
               coalesce((select sum(case direction when 'in' then amount_paise else -amount_paise end)
                         from cash_entries
                         where category = 'opening'
                           and account = replace(replace(s.key, 'opening_', ''), '_paise', '')), 0) as booked
        from settings s where s.key in ('opening_cash_paise', 'opening_bank_paise')`,
  );
  for (const row of openings.rows as { key: string; value: string; booked: unknown }[]) {
    if (num(row.value) !== num(row.booked)) {
      problems.push(
        `${row.key} is ${row.value} but the opening entries add up to ${num(row.booked)}`,
      );
    }
  }

  // Every entry that names a source must point at a row that exists.
  for (const [sourceType, table] of SOURCE_TABLES) {
    const orphans = await db.execute(
      sql`select count(*)::int as n from cash_entries c
          where c.source_type = ${sourceType}
            and not exists (select 1 from ${sql.identifier(table)} t where t.id = c.source_id)`,
    );
    const n = num((orphans.rows[0] as { n: unknown }).n);
    if (n > 0) problems.push(`${n} cash entries point at a missing ${sourceType}`);
  }
  const unknownSources = await db.execute(
    sql`select count(*)::int as n from cash_entries
        where source_type is not null
          and source_type not in ('payment', 'loan_repayment', 'loan', 'expense', 'transfer', 'member_adjustment', 'investment', 'investment_event', 'fine_payment')`,
  );
  const unknown = num((unknownSources.rows[0] as { n: unknown }).n);
  if (unknown > 0) problems.push(`${unknown} cash entries have an unknown source type`);

  // The legs of a transfer cancel out: what leaves one account enters the other.
  const lopsided = await db.execute(
    sql`select count(*)::int as n from (
          select source_id from cash_entries where source_type = 'transfer'
          group by source_id
          having sum(case direction when 'in' then amount_paise else -amount_paise end) <> 0
        ) t`,
  );
  const lop = num((lopsided.rows[0] as { n: unknown }).n);
  if (lop > 0) problems.push(`${lop} transfers between cash and bank do not balance`);

  // A reversal must mirror its original: same account and amount, opposite direction.
  const badReversals = await db.execute(
    sql`select count(*)::int as n from cash_entries r
        join cash_entries o on o.id = r.reverses_entry_id
        where r.account <> o.account
           or r.amount_paise <> o.amount_paise
           or r.direction = o.direction`,
  );
  const bad = num((badReversals.rows[0] as { n: unknown }).n);
  if (bad > 0) problems.push(`${bad} reversing entries do not mirror the entry they reverse`);

  return {
    openingPaise: num(totals.opening),
    inPaise,
    outPaise,
    balancePaise,
    cashPaise,
    bankPaise,
    problems,
  };
}
