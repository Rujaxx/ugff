import { feeCollected } from "@/lib/services/loan-fee-income";
import { and, eq, lte, sql } from "drizzle-orm";
import { addMonths, currentPeriod, monthKey } from "@/lib/dates";
import type { Db, Tx } from "@/lib/db/client";
import { corrections, dues, expenses, members } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { ensureDues, istDate, type Viewer } from "@/lib/services/dues";
import { listLoans, type LoanListItem } from "@/lib/services/loans";
import { paidByDue } from "@/lib/services/members";
import type { LoanStatus } from "@/lib/validation/loan.schema";

/**
 * Release 2 reports (FRD 5.11): dues aging, the loan and expense registers and the annual
 * report. They read only, and every figure comes from the same rows as the earlier reports.
 */

function requireStaff(viewer: Viewer): void {
  if (viewer.role === "member") {
    throw new AppError("forbidden", "This report is not open to members.");
  }
}

const num = (value: unknown) => Number(value ?? 0);

export interface AgingRow {
  memberId: string;
  memberName: string;
  /** This month's due, still unpaid. */
  currentPaise: number;
  oneMonthPaise: number;
  twoMonthsPaise: number;
  /** Three months old or more. */
  threePlusPaise: number;
  totalPaise: number;
}

export interface DuesAging {
  /** YYYY-MM the ages are counted from. */
  asOfPeriod: string;
  rows: AgingRow[];
  totals: Omit<AgingRow, "memberId" | "memberName">;
}

/**
 * What each member still owes, by how old the due is: this month, one month back, two, three or
 * more. Only unpaid balance counts; months paid ahead and fully paid months do not appear.
 */
export async function duesAgingReport(
  db: Db | Tx,
  input: { viewer: Viewer; now?: Date },
): Promise<DuesAging> {
  requireStaff(input.viewer);
  const now = input.now ?? new Date();
  const current = currentPeriod(now);
  const thisMonth = monthKey(current);
  await ensureDues(db, thisMonth, { now });

  const rows = await db
    .select({
      id: dues.id,
      memberId: dues.memberId,
      memberName: members.name,
      period: dues.period,
      amountDuePaise: dues.amountDuePaise,
    })
    .from(dues)
    .innerJoin(members, eq(members.id, dues.memberId))
    .where(lte(dues.period, thisMonth));
  const paid = await paidByDue(
    db,
    rows.map((r) => r.id),
  );

  const byMember = new Map<string, AgingRow>();
  for (const row of rows) {
    const balance = row.amountDuePaise - (paid.get(row.id) ?? 0);
    if (balance <= 0) continue;
    const [y, m] = row.period.split("-").map(Number) as [number, number];
    const age = current.year * 12 + current.month - (y * 12 + m);
    const entry = byMember.get(row.memberId) ?? {
      memberId: row.memberId,
      memberName: row.memberName,
      currentPaise: 0,
      oneMonthPaise: 0,
      twoMonthsPaise: 0,
      threePlusPaise: 0,
      totalPaise: 0,
    };
    if (age <= 0) entry.currentPaise += balance;
    else if (age === 1) entry.oneMonthPaise += balance;
    else if (age === 2) entry.twoMonthsPaise += balance;
    else entry.threePlusPaise += balance;
    entry.totalPaise += balance;
    byMember.set(row.memberId, entry);
  }
  const list = [...byMember.values()].sort(
    (a, b) => b.totalPaise - a.totalPaise || a.memberName.localeCompare(b.memberName),
  );
  const sum = (pick: (r: AgingRow) => number) => list.reduce((n, r) => n + pick(r), 0);
  return {
    asOfPeriod: thisMonth,
    rows: list,
    totals: {
      currentPaise: sum((r) => r.currentPaise),
      oneMonthPaise: sum((r) => r.oneMonthPaise),
      twoMonthsPaise: sum((r) => r.twoMonthsPaise),
      threePlusPaise: sum((r) => r.threePlusPaise),
      totalPaise: sum((r) => r.totalPaise),
    },
  };
}

export interface LoanRegister {
  status: LoanStatus | null;
  loans: LoanListItem[];
  /** Lent out (disbursed and closed loans), what has come back, and what is still out. */
  totals: { lentPaise: number; repaidPaise: number; outstandingPaise: number };
}

/** Every loan with its status, amounts, outstanding balance and next installment. */
export async function loanRegisterReport(
  db: Db | Tx,
  input: { viewer: Viewer; status?: LoanStatus; now?: Date },
): Promise<LoanRegister> {
  requireStaff(input.viewer);
  const loans = await listLoans(db, {
    viewer: input.viewer,
    status: input.status,
    now: input.now,
  });
  const lentLoans = loans.filter((l) => l.status === "disbursed" || l.status === "closed");
  return {
    status: input.status ?? null,
    loans,
    totals: {
      lentPaise: lentLoans.reduce((n, l) => n + (l.netPaise ?? 0), 0),
      repaidPaise: lentLoans.reduce((n, l) => n + l.repaidPaise, 0),
      outstandingPaise: lentLoans.reduce((n, l) => n + l.outstandingPaise, 0),
    },
  };
}

export interface ExpenseRegisterRow {
  id: string;
  /** The day it was paid, or the day it was asked for if not paid yet. */
  date: string;
  category: string;
  purpose: string;
  amountPaise: number;
  status: string;
  submittedBy: string;
  method: string | null;
  reference: string | null;
}

export interface ExpenseRegister {
  from: string | null;
  to: string | null;
  rows: ExpenseRegisterRow[];
  totals: {
    /** Paid and not reversed. */
    paidPaise: number;
    byCategory: { category: string; paidPaise: number }[];
    byStatus: { status: string; count: number; amountPaise: number }[];
  };
}

/** Expenses by period, category and status, with what was actually paid out. */
export async function expenseRegisterReport(
  db: Db | Tx,
  input: { viewer: Viewer; from?: string; to?: string; category?: string; status?: string },
): Promise<ExpenseRegister> {
  requireStaff(input.viewer);
  const date = sql<string>`coalesce(${expenses.paidOn}, (${expenses.createdAt} at time zone 'Asia/Kolkata')::date)::text`;
  const reversed = sql<boolean>`exists (
    select 1 from ${corrections}
    where ${corrections.targetType} = 'expense' and ${corrections.status} = 'approved'
      and ${corrections.targetId} = ${expenses.id})`;
  const found = await db
    .select({
      id: expenses.id,
      date,
      category: expenses.category,
      purpose: expenses.purpose,
      amountPaise: expenses.amountPaise,
      status: expenses.status,
      reversed,
      submittedBy: members.name,
      method: expenses.method,
      reference: expenses.reference,
    })
    .from(expenses)
    .innerJoin(members, eq(members.id, expenses.submittedBy))
    .where(
      and(
        input.category ? eq(expenses.category, input.category) : undefined,
        input.from ? sql`${date} >= ${input.from}` : undefined,
        input.to ? sql`${date} <= ${input.to}` : undefined,
      ),
    )
    .orderBy(sql`${date} desc`, expenses.id);
  const rows = found
    .map(({ reversed: isReversed, ...r }) => ({
      ...r,
      status: r.status === "paid" && isReversed ? "reversed" : r.status,
    }))
    .filter((r) => !input.status || r.status === input.status);

  const paid = rows.filter((r) => r.status === "paid");
  const categories = new Map<string, number>();
  for (const r of paid)
    categories.set(r.category, (categories.get(r.category) ?? 0) + r.amountPaise);
  const statuses = new Map<string, { count: number; amountPaise: number }>();
  for (const r of rows) {
    const s = statuses.get(r.status) ?? { count: 0, amountPaise: 0 };
    s.count += 1;
    s.amountPaise += r.amountPaise;
    statuses.set(r.status, s);
  }
  return {
    from: input.from ?? null,
    to: input.to ?? null,
    rows,
    totals: {
      paidPaise: paid.reduce((n, r) => n + r.amountPaise, 0),
      byCategory: [...categories]
        .map(([category, paidPaise]) => ({ category, paidPaise }))
        .sort((a, b) => a.category.localeCompare(b.category)),
      byStatus: [...statuses]
        .map(([status, v]) => ({ status, ...v }))
        .sort((a, b) => a.status.localeCompare(b.status)),
    },
  };
}

export interface AnnualMonth {
  period: string;
  collectedPaise: number;
  loansOutPaise: number;
  loansRepaidPaise: number;
  expensesPaise: number;
  incomePaise: number;
  /** Everything else that moved the books: opening balance, adjustments. */
  otherPaise: number;
  closingPaise: number;
}

export interface AnnualReport {
  year: number;
  broughtForwardPaise: number;
  months: AnnualMonth[];
  totals: Omit<AnnualMonth, "period" | "closingPaise">;
  closingPaise: number;
}

/** The first day of the month after "YYYY-MM". */
const firstOfNext = (period: string) => {
  const [y, m] = period.split("-").map(Number);
  return new Date(Date.UTC(y!, m!, 1)).toISOString().slice(0, 10);
};

/** A year month by month, from the cash book alone. Moves between cash and bank net to nothing. */
export async function annualReport(
  db: Db | Tx,
  input: { viewer: Viewer; year?: number; now?: Date },
): Promise<AnnualReport> {
  requireStaff(input.viewer);
  const year = input.year ?? Number(istDate(input.now ?? new Date()).slice(0, 4));
  const start = `${year}-01-01`;
  const end = `${year}-12-31`;
  const signed = sql`case direction when 'in' then amount_paise else -amount_paise end`;
  const before = await db.execute(
    sql`select coalesce(sum(${signed}), 0) as brought from cash_entries where entry_date < ${start}`,
  );
  const brought = num((before.rows[0] as { brought: unknown }).brought);
  const movement = (
    await db.execute(
      sql`select to_char(entry_date, 'YYYY-MM') as period, category, sum(${signed}) as net
          from cash_entries where entry_date >= ${start} and entry_date <= ${end}
          group by 1, 2`,
    )
  ).rows as { period: string; category: string; net: unknown }[];

  let running = brought;
  const months: AnnualMonth[] = [];
  let chargeSoFar = await feeCollected(db, { before: start });
  for (let m = 0; m < 12; m++) {
    const period = monthKey(addMonths({ year, month: 1 }, m));
    const net = (category: string) =>
      movement
        .filter((r) => r.period === period && r.category === category)
        .reduce((n, r) => n + num(r.net), 0);
    const known = [
      "contribution",
      "loan_out",
      "loan_back",
      "expense",
      "income",
      "transfer",
      "file_charge",
    ];
    const other = movement
      .filter((r) => r.period === period && !known.includes(r.category))
      .reduce((n, r) => n + num(r.net), 0);
    // The charge is the tail of a loan's repayments: take it out of "repaid" and into income.
    const chargeNow = await feeCollected(db, { before: firstOfNext(period) });
    const charge = chargeNow - chargeSoFar;
    chargeSoFar = chargeNow;
    const month: AnnualMonth = {
      period,
      collectedPaise: net("contribution"),
      loansOutPaise: -net("loan_out"),
      loansRepaidPaise: net("loan_back") - charge,
      expensesPaise: -net("expense"),
      incomePaise: net("income") + net("file_charge") + charge,
      otherPaise: other,
      closingPaise: 0,
    };
    running +=
      month.collectedPaise -
      month.loansOutPaise +
      month.loansRepaidPaise -
      month.expensesPaise +
      month.incomePaise +
      month.otherPaise +
      net("transfer");
    month.closingPaise = running;
    months.push(month);
  }
  const sum = (pick: (m: AnnualMonth) => number) => months.reduce((n, m) => n + pick(m), 0);
  return {
    year,
    broughtForwardPaise: brought,
    months,
    totals: {
      collectedPaise: sum((m) => m.collectedPaise),
      loansOutPaise: sum((m) => m.loansOutPaise),
      loansRepaidPaise: sum((m) => m.loansRepaidPaise),
      expensesPaise: sum((m) => m.expensesPaise),
      incomePaise: sum((m) => m.incomePaise),
      otherPaise: sum((m) => m.otherPaise),
    },
    closingPaise: running,
  };
}
