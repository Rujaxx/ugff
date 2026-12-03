import { AppError } from "@/lib/http/errors";
import { addMonths, currentPeriod, monthKey } from "@/lib/dates";

/**
 * Splits one payment across dues (FRD 6, AT-03). A pure function: no database, no clock of its own.
 * The caller loads the member's open dues, passes them in, and stores what comes back.
 *
 * - Default: oldest month first.
 * - Explicit: the recorder chooses; amounts must add up to the payment.
 * - Nothing may reach past the current month plus MAX_ADVANCE_MONTHS, and no due may be
 *   paid more than it still owes. Both break a rule, so both are 422 limit_exceeded.
 */

export interface OpenDue {
  dueId: string;
  /** "YYYY-MM". */
  period: string;
  /** Amount due minus verified payments. */
  outstandingPaise: number;
}

export interface Allocation {
  dueId: string;
  amountPaise: number;
}

export interface AllocateInput {
  amountPaise: number;
  openDues: OpenDue[];
  explicit?: Allocation[];
  now: Date;
}

export function allocatePayment(input: AllocateInput): Allocation[] {
  const { amountPaise, openDues, explicit, now } = input;
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
    throw new AppError("invalid_input", "The amount must be a whole number of paise above zero.", {
      field: "amountPaise",
    });
  }
  const latest = monthKey(addMonths(currentPeriod(now), 3));
  const beyondLimit = (period: string) => period > latest;

  if (explicit && explicit.length > 0)
    return checkExplicit(amountPaise, openDues, explicit, beyondLimit);

  const allocations: Allocation[] = [];
  let left = amountPaise;
  const ordered = openDues
    .filter((d) => d.outstandingPaise > 0 && !beyondLimit(d.period))
    .sort((a, b) => (a.period < b.period ? -1 : a.period > b.period ? 1 : 0));
  for (const d of ordered) {
    if (left === 0) break;
    const take = Math.min(left, d.outstandingPaise);
    allocations.push({ dueId: d.dueId, amountPaise: take });
    left -= take;
  }
  if (left > 0) {
    throw new AppError("limit_exceeded", "This is more than is owed, up to three months ahead.", {
      field: "amountPaise",
    });
  }
  return allocations;
}

function checkExplicit(
  amountPaise: number,
  openDues: OpenDue[],
  explicit: Allocation[],
  beyondLimit: (period: string) => boolean,
): Allocation[] {
  const byId = new Map(openDues.map((d) => [d.dueId, d]));
  const seen = new Set<string>();
  // Shape first (unknown, repeated, not above zero), then the rules (limit, over-allocation).
  for (const a of explicit) {
    if (!byId.has(a.dueId) || seen.has(a.dueId)) {
      throw new AppError("invalid_input", "That allocation points to a due that cannot be paid.", {
        field: "allocations",
      });
    }
    if (!Number.isInteger(a.amountPaise) || a.amountPaise <= 0) {
      throw new AppError("invalid_input", "Each allocation must be above zero.", {
        field: "allocations",
      });
    }
    seen.add(a.dueId);
  }
  let sum = 0;
  for (const a of explicit) {
    const target = byId.get(a.dueId)!;
    if (beyondLimit(target.period) || a.amountPaise > target.outstandingPaise) {
      throw new AppError("limit_exceeded", "An allocation is more than that month allows.", {
        field: "allocations",
      });
    }
    sum += a.amountPaise;
  }
  if (sum !== amountPaise) {
    throw new AppError("invalid_input", "The allocations must add up to the payment amount.", {
      field: "allocations",
    });
  }
  return explicit.map((a) => ({ dueId: a.dueId, amountPaise: a.amountPaise }));
}
