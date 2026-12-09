import { sql } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db/client";

/**
 * File-charge income, counted as it is collected. A member receives the approved amount less 5%
 * and repays the whole approved amount, so the first repayments return what was received and the
 * last ones are the charge. Worked out per loan from verified repayments, so a reversed repayment
 * takes its share back out. Nothing is stored: the cash book keeps one `loan_back` line.
 */
export async function feeCollected(
  db: Db | Tx,
  limit: { onOrBefore?: string; before?: string } = {},
): Promise<number> {
  const upTo = limit.onOrBefore
    ? sql`and paid_on <= ${limit.onOrBefore}`
    : limit.before
      ? sql`and paid_on < ${limit.before}`
      : sql``;
  const result = await db.execute(
    sql`select coalesce(sum(least(l.file_charge_paise,
                                  greatest(0, r.repaid - (l.approved_paise - l.file_charge_paise)))), 0) as fee
        from loans l
        join (select loan_id, sum(amount_paise) as repaid from loan_repayments
              where status = 'verified' ${upTo} group by loan_id) r on r.loan_id = l.id
        where l.status in ('disbursed', 'closed')`,
  );
  return Number((result.rows[0] as { fee: unknown }).fee ?? 0);
}

/** The charge collected within [from, to], either end open. */
export async function feeCollectedBetween(
  db: Db | Tx,
  range: { from?: string | null; to?: string | null },
): Promise<number> {
  const upper = await feeCollected(db, range.to ? { onOrBefore: range.to } : {});
  const lower = range.from ? await feeCollected(db, { before: range.from }) : 0;
  return upper - lower;
}
