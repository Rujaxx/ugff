import { sql } from "drizzle-orm";
import { istParts } from "@/lib/dates";
import type { Tx } from "@/lib/db/client";
import { receiptCounters } from "@/lib/db/schema";

/** UGFF-YYYY-NNNN, e.g. UGFF-2026-0001. */
export function formatReceiptNo(year: number, n: number): string {
  return `UGFF-${year}-${String(n).padStart(4, "0")}`;
}

/**
 * The next receipt number for the IST year of `now`. One counter row per year, shared with loan
 * repayments. The upsert takes the row lock, so parallel callers get different numbers, and a
 * rollback gives the number back (no gaps from failed attempts).
 */
export async function nextReceiptNo(tx: Tx, now: Date): Promise<string> {
  const year = istParts(now).year;
  const [row] = await tx
    .insert(receiptCounters)
    .values({ year, last: 1 })
    .onConflictDoUpdate({
      target: receiptCounters.year,
      set: { last: sql`${receiptCounters.last} + 1` },
    })
    .returning({ last: receiptCounters.last });
  return formatReceiptNo(year, row!.last);
}
