import { sql } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db/client";
import { rupeesToPaise } from "@/lib/money";

type Executor = Pick<Db | Tx, "execute">;

/**
 * Group-default contribution rules (member_id null), as templates: Rs 500 a month until
 * Sep 2024, Rs 1,000 from Oct 2024. The first rule starts at 2000-01-01 so it covers any
 * period the group could have existed in; dues are only generated from a member's join date.
 * Safe to run twice: a rule already present for that month is left alone.
 */
export const SEED_CONTRIBUTION_RULES = [
  { effectiveFrom: "2000-01-01", amountPaise: rupeesToPaise(500) },
  { effectiveFrom: "2024-10-01", amountPaise: rupeesToPaise(1000) },
] as const;

/** Inserts the seed rules. Returns how many were newly added. */
export async function seedContributionRules(db: Executor): Promise<number> {
  let added = 0;
  for (const rule of SEED_CONTRIBUTION_RULES) {
    const result = await db.execute(
      sql`insert into contribution_rules (member_id, amount_paise, effective_from)
          values (null, ${rule.amountPaise}, ${rule.effectiveFrom})
          on conflict (effective_from) where member_id is null do nothing
          returning id`,
    );
    added += result.rows.length;
  }
  return added;
}
