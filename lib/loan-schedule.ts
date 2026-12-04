/** Pure calculations about a repayment schedule. Money is whole paise. */

export interface PlannedInstallment {
  seq: number;
  dueDate: string;
  amountPaise: number;
}

export type InstallmentStatus = "paid" | "partial" | "due" | "overdue";

export interface InstallmentState extends PlannedInstallment {
  paidPaise: number;
  status: InstallmentStatus;
}

/** Verified repayments fill the oldest installment first. Overdue from the day after its date. */
export function scheduleState(
  installments: PlannedInstallment[],
  repaidPaise: number,
  today: string,
): InstallmentState[] {
  let left = repaidPaise;
  return [...installments]
    .sort((a, b) => a.seq - b.seq)
    .map((item) => {
      const paidPaise = Math.min(left, item.amountPaise);
      left -= paidPaise;
      const status: InstallmentStatus =
        paidPaise >= item.amountPaise
          ? "paid"
          : today > item.dueDate
            ? "overdue"
            : paidPaise > 0
              ? "partial"
              : "due";
      return { ...item, paidPaise, status };
    });
}

/** The same day of the month `months` later, never past that month's end. */
export function addMonthsToDate(date: string, months: number): string {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const first = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(day, last));
  return first.toISOString().slice(0, 10);
}

/**
 * Split an amount into equal monthly installments from `firstDueDate`. The split is in whole
 * rupees where the amount allows it; the last installment takes what is left, so they always add
 * up exactly. Returns nothing when the amount cannot be split that many ways.
 */
export function equalSplit(
  amountPaise: number,
  count: number,
  firstDueDate: string,
): PlannedInstallment[] {
  if (!Number.isInteger(count) || count < 1 || amountPaise < count) return [];
  const step = amountPaise >= count * 100 ? 100 : 1;
  const base = Math.floor(amountPaise / count / step) * step;
  return Array.from({ length: count }, (_, i) => ({
    seq: i + 1,
    dueDate: addMonthsToDate(firstDueDate, i),
    amountPaise: i === count - 1 ? amountPaise - base * (count - 1) : base,
  }));
}
