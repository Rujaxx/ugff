import { and, eq, inArray, isNull, sum } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db/client";
import { paymentAllocations, payments } from "@/lib/db/schema";
import { lateFeeOf } from "@/lib/late-fee";

export interface DueFee {
  dueId: string;
  days: number;
  feePaise: number;
  /** Verified money already paid towards this fee. */
  paidPaise: number;
  outstandingPaise: number;
}

/**
 * The late fee of each given due as of `today`, with what has been paid towards it. Only dues
 * that earned a fee are returned. Counts verified, live payments only, like the dues themselves.
 */
export async function feesForDues(
  db: Db | Tx,
  dueRows: { id: string; dueDate: string; amountDuePaise: number }[],
  today: string,
): Promise<Map<string, DueFee>> {
  const found = new Map<string, DueFee>();
  if (dueRows.length === 0) return found;
  const ids = dueRows.map((d) => d.id);
  const live = await db
    .select({
      dueId: paymentAllocations.dueId,
      kind: paymentAllocations.kind,
      paidOn: payments.paidOn,
      amountPaise: paymentAllocations.amountPaise,
    })
    .from(paymentAllocations)
    .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
    .where(
      and(
        inArray(paymentAllocations.dueId, ids),
        eq(payments.status, "verified"),
        isNull(paymentAllocations.reversedAt),
      ),
    );
  for (const due of dueRows) {
    const rows = live.filter((r) => r.dueId === due.id);
    const fee = lateFeeOf({
      dueDate: due.dueDate,
      amountDuePaise: due.amountDuePaise,
      paid: rows.filter((r) => r.kind === "due"),
      today,
    });
    if (fee.feePaise === 0) continue;
    const paidPaise = rows
      .filter((r) => r.kind === "late_fee")
      .reduce((n, r) => n + r.amountPaise, 0);
    found.set(due.id, {
      dueId: due.id,
      days: fee.days,
      feePaise: fee.feePaise,
      paidPaise,
      outstandingPaise: Math.max(0, fee.feePaise - paidPaise),
    });
  }
  return found;
}

/** Verified money paid towards late fees of the given dues. */
export async function sumFeePaid(db: Db | Tx, dueIds: string[]): Promise<number> {
  if (dueIds.length === 0) return 0;
  const [row] = await db
    .select({ total: sum(paymentAllocations.amountPaise) })
    .from(paymentAllocations)
    .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
    .where(
      and(
        inArray(paymentAllocations.dueId, dueIds),
        eq(paymentAllocations.kind, "late_fee"),
        eq(payments.status, "verified"),
        isNull(paymentAllocations.reversedAt),
      ),
    );
  return Number(row?.total ?? 0);
}
