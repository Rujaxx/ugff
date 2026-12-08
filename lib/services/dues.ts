import { feesForDues } from "@/lib/services/late-fees";
import { and, asc, desc, eq } from "drizzle-orm";
import type { Role } from "@/lib/auth/roles";
import { currentPeriod, isWithinAdvanceLimit, istParts, monthKey, type Period } from "@/lib/dates";
import type { Db, Tx } from "@/lib/db/client";
import { dues, members } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { allRules, resolveAmount } from "@/lib/services/contribution-rules";
import { paidByDue } from "@/lib/services/members";
import { getSettings } from "@/lib/services/settings";

/** `upcoming`: before the 1st. `due`: on time. `partial`: some paid, still on time. `overdue`: unpaid past the due date. */
export type DueStatus = "upcoming" | "due" | "partial" | "paid" | "overdue";

export function parsePeriod(key: string): Period {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(key);
  if (!match)
    throw new AppError("invalid_input", "Choose a month, like 2026-12.", { field: "period" });
  return { year: Number(match[1]), month: Number(match[2]) };
}

/** The last on-time day of a period: `dueDay` of that month (never past the month's end). */
export function dueDateFor(period: Period, dueDay: number): string {
  const lastDay = new Date(Date.UTC(period.year, period.month, 0)).getUTCDate();
  const day = Math.min(Math.max(dueDay, 1), lastDay);
  return `${monthKey(period)}-${String(day).padStart(2, "0")}`;
}

/** Today in IST as YYYY-MM-DD. */
export function istDate(now: Date): string {
  const p = istParts(now);
  return `${monthKey(p)}-${String(p.day).padStart(2, "0")}`;
}

/**
 * Status is computed, never stored. Paid in full is always "paid". Otherwise a month not yet
 * begun is "upcoming"; past the due date with a balance is "overdue" (from the day after the
 * due day: the 6th by default); before that, "partial" if anything was paid, else "due".
 */
export function dueStatusFor(
  due: { period: string; amountDuePaise: number; dueDate: string },
  paidPaise: number,
  today: string,
): DueStatus {
  if (paidPaise >= due.amountDuePaise) return "paid";
  if (today.slice(0, 7) < due.period) return "upcoming";
  if (today > due.dueDate) return "overdue";
  return paidPaise > 0 ? "partial" : "due";
}

/**
 * Create the month's dues: one per active member who has an amount for it and has joined by
 * then. Safe to call any number of times, also at the same moment from two requests: a due
 * that exists is never touched, so an old amount never changes when a rule changes later.
 * Returns how many were created. Only the current month and up to 3 months ahead are allowed.
 */
export async function ensureDues(
  db: Db | Tx,
  periodKey: string,
  input: { now?: Date } = {},
): Promise<{ created: number }> {
  const now = input.now ?? new Date();
  const period = parsePeriod(periodKey);
  if (!isWithinAdvanceLimit(period, now)) {
    throw new AppError("invalid_input", "That month is too far ahead.", { field: "period" });
  }

  // One after another: a transaction has a single connection, which runs one query at a time.
  const people = await db
    .select({ id: members.id, joinedOn: members.joinedOn })
    .from(members)
    .where(eq(members.status, "active"));
  const rules = await allRules(db);
  const settings = await getSettings(db);
  const dueDate = dueDateFor(period, settings.dueDay);
  const values = people.flatMap((person) => {
    if (person.joinedOn && person.joinedOn.slice(0, 7) > periodKey) return [];
    const amountDuePaise = resolveAmount(rules, person.id, periodKey);
    return amountDuePaise === null
      ? []
      : [{ memberId: person.id, period: periodKey, amountDuePaise, dueDate }];
  });
  if (values.length === 0) return { created: 0 };

  const inserted = await db
    .insert(dues)
    .values(values)
    .onConflictDoNothing({ target: [dues.memberId, dues.period] })
    .returning({ id: dues.id });
  return { created: inserted.length };
}

export interface DueRow {
  id: string;
  memberId: string;
  memberName: string;
  period: string;
  amountDuePaise: number;
  paidPaise: number;
  balancePaise: number;
  dueDate: string;
  status: DueStatus;
  /** Late fee earned (₹50 a day from the 6th), the days it covers, and what is still unpaid. */
  lateFeePaise: number;
  lateFeeDays: number;
  lateFeeOutstandingPaise: number;
}

export interface Viewer {
  id: string;
  role: Role;
}

const isStaff = (role: Role) => role !== "member";

/** Dues rows with paid amount, balance and computed status, in the viewer's scope. */
async function loadDues(
  db: Db | Tx,
  input: { viewer: Viewer; period?: string; memberId?: string; now: Date },
): Promise<DueRow[]> {
  const staff = isStaff(input.viewer.role);
  // A member only ever sees their own, whatever member id they send.
  const memberId = staff ? input.memberId : input.viewer.id;
  const filters = [
    input.period ? eq(dues.period, input.period) : undefined,
    memberId ? eq(dues.memberId, memberId) : undefined,
  ].filter((filter) => filter !== undefined);

  const rows = await db
    .select({
      id: dues.id,
      memberId: dues.memberId,
      memberName: members.name,
      period: dues.period,
      amountDuePaise: dues.amountDuePaise,
      dueDate: dues.dueDate,
    })
    .from(dues)
    .innerJoin(members, eq(members.id, dues.memberId))
    .where(filters.length > 0 ? and(...filters) : undefined)
    .orderBy(desc(dues.period), asc(members.name));

  const paid = await paidByDue(
    db,
    rows.map((row) => row.id),
  );
  const today = istDate(input.now);
  const fees = await feesForDues(db, rows, today);
  return rows.map((row) => {
    const paidPaise = Math.min(paid.get(row.id) ?? 0, row.amountDuePaise);
    const fee = fees.get(row.id);
    return {
      ...row,
      lateFeePaise: fee?.feePaise ?? 0,
      lateFeeDays: fee?.days ?? 0,
      lateFeeOutstandingPaise: fee?.outstandingPaise ?? 0,
      paidPaise,
      balancePaise: row.amountDuePaise - paidPaise,
      status: dueStatusFor(row, paidPaise, today),
    };
  });
}

/**
 * The dues list. Staff see everyone for a month (the current month if none is given); a member
 * sees their own, for one month or, with no month, their whole history. Missing dues for the
 * month are created first.
 */
export async function listDues(
  db: Db | Tx,
  input: { viewer: Viewer; period?: string; memberId?: string; now?: Date },
): Promise<DueRow[]> {
  const now = input.now ?? new Date();
  const current = monthKey(currentPeriod(now));
  const staff = isStaff(input.viewer.role);
  const period = input.period ?? (staff ? current : undefined);
  await ensureDues(db, period ?? current, { now });
  return loadDues(db, { viewer: input.viewer, period, memberId: input.memberId, now });
}

export interface DuesSummary {
  period: string;
  /** Total of the dues for the month. */
  expectedPaise: number;
  collectedPaise: number;
  pendingPaise: number;
  /** Members (or, for a member, months) with a due. */
  count: number;
  paidCount: number;
  partialCount: number;
  overdueCount: number;
  overduePaise: number;
  /** Chairman and Vice Chairman only: active members with no amount for the month, so no due. */
  noAmountCount?: number;
}

/** Expected, collected and pending for a month. A member gets only their own numbers. */
export async function duesSummary(
  db: Db | Tx,
  input: { viewer: Viewer; period?: string; now?: Date },
): Promise<DuesSummary> {
  const now = input.now ?? new Date();
  const period = input.period ?? monthKey(currentPeriod(now));
  await ensureDues(db, period, { now });
  const rows = await loadDues(db, { viewer: input.viewer, period, now });

  const summary: DuesSummary = {
    period,
    expectedPaise: 0,
    collectedPaise: 0,
    pendingPaise: 0,
    count: rows.length,
    paidCount: 0,
    partialCount: 0,
    overdueCount: 0,
    overduePaise: 0,
  };
  for (const row of rows) {
    summary.expectedPaise += row.amountDuePaise;
    summary.collectedPaise += row.paidPaise;
    summary.pendingPaise += row.balancePaise;
    if (row.status === "paid") summary.paidCount += 1;
    if (row.status === "partial") summary.partialCount += 1;
    if (row.status === "overdue") {
      summary.overdueCount += 1;
      summary.overduePaise += row.balancePaise;
    }
  }

  if (input.viewer.role === "chairman" || input.viewer.role === "vice_chairman") {
    const rules = await allRules(db);
    const have = new Set(rows.map((row) => row.memberId));
    const active = await db
      .select({ id: members.id })
      .from(members)
      .where(eq(members.status, "active"));
    summary.noAmountCount = active.filter(
      (person) => !have.has(person.id) && resolveAmount(rules, person.id, period) === null,
    ).length;
  }
  return summary;
}
