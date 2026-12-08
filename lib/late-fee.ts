import { daysBetween } from "@/lib/dates";

/** ₹50 for every day a monthly contribution stays unpaid after its last on-time day (the 5th). */
export const LATE_FEE_PER_DAY_PAISE = 5000;

export interface LateFee {
  /** Days late: 1 on the 6th, counted until the day the contribution was fully paid (or today). */
  days: number;
  feePaise: number;
  /** The date the contribution was fully paid, or null while it is still owed. */
  clearedOn: string | null;
}

/**
 * The late fee of one due, worked out from its dates and the verified payments that cleared it.
 * Nothing is stored for the days: paying the month stops the clock, and reversing that payment
 * starts it again, so the fee always agrees with the payments on record.
 */
export function lateFeeOf(input: {
  dueDate: string;
  amountDuePaise: number;
  /** Live, verified payments to this month's contribution (not to its fee). */
  paid: { paidOn: string; amountPaise: number }[];
  /** IST date today. */
  today: string;
}): LateFee {
  let running = 0;
  let clearedOn: string | null = null;
  for (const p of [...input.paid].sort((a, b) => (a.paidOn < b.paidOn ? -1 : 1))) {
    running += p.amountPaise;
    if (running >= input.amountDuePaise) {
      clearedOn = p.paidOn;
      break;
    }
  }
  const until = clearedOn ?? input.today;
  const days = Math.max(0, daysBetween(input.dueDate, until));
  return { days, feePaise: days * LATE_FEE_PER_DAY_PAISE, clearedOn };
}
