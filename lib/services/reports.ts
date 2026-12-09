import { netOf } from "@/lib/loan-fee";
import { feeCollectedBetween } from "@/lib/services/loan-fee-income";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { currentPeriod, monthKey } from "@/lib/dates";
import type { Db, Tx } from "@/lib/db/client";
import { loanRepayments, loans, members, payments } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { duesSummary, listDues, type DueRow, type Viewer } from "@/lib/services/dues";
import { loanLink, outstandingOf, repaidByLoan } from "@/lib/services/loans";

/**
 * The three reports (FRD 5.7). They only read; the numbers come from the same rows and the same
 * functions as the screens, so a report never disagrees with them.
 */

function requireStaff(viewer: Viewer): void {
  if (viewer.role === "member") {
    throw new AppError("forbidden", "This report is not open to members.");
  }
}

export type StatementKind = "due" | "payment" | "loan" | "repayment";

export interface StatementLine {
  /** YYYY-MM-DD: the due date of a due, otherwise the day the money moved. */
  date: string;
  kind: StatementKind;
  id: string;
  amountPaise: number;
  status: string;
  /** The entry a correction added to cancel another. Never counted. */
  reversal: boolean;
  /** Dues only. */
  period: string | null;
  paidPaise: number | null;
  /** Payments and repayments only. */
  method: string | null;
  receiptNo: string | null;
  href: string | null;
}

export interface Statement {
  member: { id: string; name: string };
  from: string | null;
  to: string | null;
  lines: StatementLine[];
  /** Over the lines shown. Only verified money is counted. */
  totals: { duePaise: number; paidPaise: number; borrowedPaise: number; repaidPaise: number };
  /** As of today, whatever dates were asked for. */
  now: { duesBalancePaise: number; loanOutstandingPaise: number };
}

const KIND_ORDER: Record<StatementKind, number> = { due: 0, payment: 1, loan: 2, repayment: 3 };

const blank = { reversal: false, period: null, paidPaise: null, method: null, receiptNo: null };

/** One member's dues, payments, loans and repayments in date order. A member reads only their own. */
export async function statementReport(
  db: Db | Tx,
  input: { viewer: Viewer; memberId?: string; from?: string; to?: string; now?: Date },
): Promise<Statement> {
  const now = input.now ?? new Date();
  const memberId = input.memberId ?? input.viewer.id;
  if (input.viewer.role === "member" && memberId !== input.viewer.id) {
    throw new AppError("forbidden", "You can only see your own statement.");
  }
  const [member] = await db
    .select({ id: members.id, name: members.name })
    .from(members)
    .where(eq(members.id, memberId));
  if (!member) throw new AppError("not_found", "That member does not exist.");

  const thisMonth = monthKey(currentPeriod(now));
  // This month and earlier, plus later months that already have money on them.
  const dues = (await listDues(db, { viewer: { id: memberId, role: "member" }, now })).filter(
    (d) => d.period <= thisMonth || d.paidPaise > 0,
  );
  const paid = await db
    .select()
    .from(payments)
    .where(and(eq(payments.memberId, memberId), ne(payments.status, "rejected")))
    .orderBy(asc(payments.recordedAt));
  const borrowed = await db
    .select()
    .from(loans)
    .where(and(eq(loans.memberId, memberId), inArray(loans.status, ["disbursed", "closed"])))
    .orderBy(asc(loans.createdAt));
  const repaid = await db
    .select({ r: loanRepayments })
    .from(loanRepayments)
    .innerJoin(loans, eq(loans.id, loanRepayments.loanId))
    .where(and(eq(loans.memberId, memberId), ne(loanRepayments.status, "rejected")))
    .orderBy(asc(loanRepayments.recordedAt));

  const all: StatementLine[] = [
    ...dues.map((d) => ({
      ...blank,
      date: d.dueDate,
      kind: "due" as const,
      id: d.id,
      amountPaise: d.amountDuePaise,
      status: d.status,
      period: d.period,
      paidPaise: d.paidPaise,
      href: null,
    })),
    ...paid.map((p) => ({
      ...blank,
      date: p.paidOn,
      kind: "payment" as const,
      id: p.id,
      amountPaise: p.amountPaise,
      status: p.status,
      reversal: p.reversesPaymentId !== null,
      method: p.method,
      receiptNo: p.receiptNo,
      href: `/payments/${p.id}`,
    })),
    ...borrowed.map((l) => ({
      ...blank,
      date: l.disbursedOn!,
      kind: "loan" as const,
      id: l.id,
      amountPaise: netOf(l),
      status: l.status,
      href: loanLink(l.id),
    })),
    ...repaid.map(({ r }) => ({
      ...blank,
      date: r.paidOn,
      kind: "repayment" as const,
      id: r.id,
      amountPaise: r.amountPaise,
      status: r.status,
      reversal: r.reversesRepaymentId !== null,
      method: r.method,
      receiptNo: r.receiptNo,
      href: loanLink(r.loanId),
    })),
  ];
  // A stable sort: within a day the order is dues, payments, loans, repayments, as recorded.
  const lines = all
    .filter((l) => (!input.from || l.date >= input.from) && (!input.to || l.date <= input.to))
    .sort((a, b) => a.date.localeCompare(b.date) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);

  const total = (kind: StatementKind, counts: (l: StatementLine) => boolean = () => true) =>
    lines.filter((l) => l.kind === kind && counts(l)).reduce((n, l) => n + l.amountPaise, 0);
  const verified = (l: StatementLine) => l.status === "verified";

  const repaidTotals = await repaidByLoan(
    db,
    borrowed.map((l) => l.id),
  );

  return {
    member,
    from: input.from ?? null,
    to: input.to ?? null,
    lines,
    totals: {
      duePaise: total("due"),
      paidPaise: total("payment", verified),
      borrowedPaise: total("loan"),
      repaidPaise: total("repayment", verified),
    },
    now: {
      duesBalancePaise: dues
        .filter((d) => d.period <= thisMonth)
        .reduce((n, d) => n + d.balancePaise, 0),
      loanOutstandingPaise: borrowed.reduce(
        (n, l) => n + outstandingOf(l, repaidTotals.get(l.id) ?? 0),
        0,
      ),
    },
  };
}

export interface CollectionReport {
  period: string;
  expectedPaise: number;
  collectedPaise: number;
  pendingPaise: number;
  count: number;
  paidCount: number;
  partialCount: number;
  overdueCount: number;
  rows: DueRow[];
}

/** Expected, collected and pending for a month, member by member. */
export async function collectionReport(
  db: Db | Tx,
  input: { viewer: Viewer; period?: string; now?: Date },
): Promise<CollectionReport> {
  requireStaff(input.viewer);
  const summary = await duesSummary(db, input);
  const rows = await listDues(db, { ...input, period: summary.period });
  return {
    period: summary.period,
    expectedPaise: summary.expectedPaise,
    collectedPaise: summary.collectedPaise,
    pendingPaise: summary.pendingPaise,
    count: summary.count,
    paidCount: summary.paidCount,
    partialCount: summary.partialCount,
    overdueCount: summary.overdueCount,
    rows,
  };
}

export interface FundPosition {
  from: string | null;
  to: string | null;
  /** The balance before `from`; zero when no start date is given. */
  broughtForwardPaise: number;
  /** Money in and out between the dates, reversals included. */
  inPaise: number;
  outPaise: number;
  closingPaise: number;
  /** Where the closing balance sits. */
  cashPaise: number;
  bankPaise: number;
  /** Lent and not yet back, at the end of the period. */
  loansOutstandingPaise: number;
  /** Net movement of each kind in the period; kinds with no movement are left out. */
  categories: { category: string; netPaise: number }[];
  /** Spent in the period by expense category, reversals taken off. */
  expenses: { category: string; amountPaise: number }[];
  expensesPaise: number;
}

const CASH_CATEGORIES = [
  "opening",
  "contribution",
  "loan_out",
  "loan_back",
  "expense",
  "adjustment",
  "fine",
  "investment",
  "investment_return",
  "income",
  "transfer",
  "file_charge",
];
const signed = sql`case c.direction when 'in' then c.amount_paise else -c.amount_paise end`;
const num = (value: unknown) => Number(value ?? 0);

/**
 * Where the fund stands, from the cash book alone, so that a past period reads as it did at its
 * end. A correction counts on the day it was approved, not on the day of the entry it reverses.
 */
export async function fundPositionReport(
  db: Db | Tx,
  input: { viewer: Viewer; from?: string; to?: string },
): Promise<FundPosition> {
  requireStaff(input.viewer);
  const upTo = input.to ? sql`c.entry_date <= ${input.to}` : sql`true`;
  const since = input.from ? sql`c.entry_date >= ${input.from}` : sql`true`;
  const before = input.from ? sql`c.entry_date < ${input.from}` : sql`false`;
  const within = sql`(${since} and ${upTo})`;

  const totals = (
    await db.execute(sql`select
        coalesce(sum(${signed}) filter (where ${before}), 0) as brought,
        coalesce(sum(c.amount_paise) filter (where ${within} and c.direction = 'in' and c.category <> 'transfer'), 0) as total_in,
        coalesce(sum(c.amount_paise) filter (where ${within} and c.direction = 'out' and c.category <> 'transfer'), 0) as total_out,
        coalesce(sum(${signed}) filter (where ${upTo} and c.account = 'cash'), 0) as cash,
        coalesce(sum(${signed}) filter (where ${upTo} and c.account = 'bank'), 0) as bank,
        coalesce(-sum(${signed}) filter
          (where ${upTo} and c.category in ('loan_out', 'loan_back')), 0) as lent
      from cash_entries c`)
  ).rows[0] as Record<string, unknown>;

  const byKind = (
    await db.execute(
      sql`select c.category, sum(${signed}) as net from cash_entries c
          where ${within} group by c.category having sum(${signed}) <> 0`,
    )
  ).rows as { category: string; net: unknown }[];

  const spent = (
    await db.execute(
      sql`select e.category, -sum(${signed}) as amount
          from cash_entries c join expenses e on e.id = c.source_id
          where c.source_type = 'expense' and ${within}
          group by e.category having sum(${signed}) <> 0
          order by e.category`,
    )
  ).rows as { category: string; amount: unknown }[];

  // `loan_back` holds whole repayments; the last part of a loan's repayments is its file charge.
  const charge = await feeCollectedBetween(db, { from: input.from, to: input.to });
  // What members still owe counts the charge of every loan paid out by then, until it is repaid.
  const chargesOnLoans = Number(
    (
      await db.execute(
        sql`select coalesce(sum(file_charge_paise), 0) as fee from loans
            where status in ('disbursed', 'closed')
              and ${input.to ? sql`disbursed_on <= ${input.to}` : sql`true`}`,
      )
    ).rows[0]?.fee ?? 0,
  );
  const categories = byKind.map((r) => ({
    category: r.category,
    netPaise: num(r.net) - (r.category === "loan_back" ? charge : 0),
  }));
  if (charge !== 0) categories.push({ category: "file_charge", netPaise: charge });
  const broughtForwardPaise = num(totals.brought);
  const inPaise = num(totals.total_in);
  const outPaise = num(totals.total_out);
  const expenses = spent.map((r) => ({ category: r.category, amountPaise: num(r.amount) }));

  return {
    from: input.from ?? null,
    to: input.to ?? null,
    broughtForwardPaise,
    inPaise,
    outPaise,
    closingPaise: broughtForwardPaise + inPaise - outPaise,
    cashPaise: num(totals.cash),
    bankPaise: num(totals.bank),
    loansOutstandingPaise: num(totals.lent) + chargesOnLoans,
    categories: categories
      .filter((r) => r.netPaise !== 0)
      .sort((a, b) => CASH_CATEGORIES.indexOf(a.category) - CASH_CATEGORIES.indexOf(b.category)),
    expenses,
    expensesPaise: expenses.reduce((n, e) => n + e.amountPaise, 0),
  };
}
