import { and, eq } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db/client";
import { periodClosings } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";

/** `YYYY-MM` of a `YYYY-MM-DD` date. */
export const periodOf = (date: string): string => date.slice(0, 7);

/** First and last day of a `YYYY-MM` period, as `YYYY-MM-DD`. */
export function periodBounds(period: string): { start: string; end: string } {
  const [y, m] = period.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${period}-01`, end: `${period}-${String(last).padStart(2, "0")}` };
}

/** Refuse a cash entry (or a correction of one) dated in a month that has been closed. */
export async function assertPeriodOpen(db: Db | Tx, date: string): Promise<void> {
  const [closed] = await db
    .select({ id: periodClosings.id })
    .from(periodClosings)
    .where(and(eq(periodClosings.period, periodOf(date)), eq(periodClosings.status, "closed")))
    .limit(1);
  if (closed) {
    throw new AppError(
      "period_closed",
      `The month ${periodOf(date)} is closed. Record an adjustment in the open month instead.`,
      { field: "date" },
    );
  }
}
