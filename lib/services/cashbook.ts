import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { istParts } from "@/lib/dates";
import type { Db, Tx } from "@/lib/db/client";
import { cashEntries, expenses, loanRepayments, loans, members, payments } from "@/lib/db/schema";
import { checkFund } from "@/lib/fund";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";
import { assertPeriodOpen } from "@/lib/services/period-lock";
import type { Viewer } from "@/lib/services/dues";
import type { OpeningBalanceInput } from "@/lib/validation/cashbook.schema";

type Executor = Db | Tx;

export type Account = "cash" | "bank";

/** The one lock for anything that depends on the fund balance (opening, loans, expenses). */
export async function lockFund(tx: Tx): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('ugff.cashbook'))`);
}

export interface CashbookEntry {
  id: string;
  entryDate: string;
  direction: "in" | "out";
  category: string;
  amountPaise: number;
  /** The account's balance after this entry. */
  balancePaise: number;
  narration: string | null;
  /** Whose money it was, when the source says so. */
  memberName: string | null;
  sourceType: string | null;
  sourceId: string | null;
  /** The loan behind a payout or repayment, for the link. */
  loanId: string | null;
  /** Set on a reversing entry. */
  reversesEntryId: string | null;
  /** True when a later entry reverses this one. */
  reversed: boolean;
}

export interface Cashbook {
  account: Account;
  /** Balance brought forward to the first day shown. */
  openingPaise: number;
  inPaise: number;
  outPaise: number;
  /** openingPaise + inPaise − outPaise. */
  closingPaise: number;
  /** Oldest first; the opening balance leads. */
  entries: CashbookEntry[];
}

function requireStaff(viewer: Viewer): void {
  if (viewer.role === "member") {
    throw new AppError("forbidden", "The cash book is not open to members.");
  }
}

/**
 * One account's ledger with a running balance (S22). The balance is always worked out over the
 * whole account, so a date filter changes what is shown, never what it adds up to.
 */
export async function listCashbook(
  db: Executor,
  input: { viewer: Viewer; account: Account; from?: string; to?: string },
): Promise<Cashbook> {
  requireStaff(input.viewer);
  const rows = await db
    .select()
    .from(cashEntries)
    .where(eq(cashEntries.account, input.account))
    // The opening balance first, even if an older payment was entered after it.
    .orderBy(
      sql`(${cashEntries.category} = 'opening') desc`,
      asc(cashEntries.entryDate),
      asc(cashEntries.createdAt),
      asc(cashEntries.id),
    );
  const reversedIds = new Set(rows.map((r) => r.reversesEntryId).filter(Boolean));

  let running = 0;
  const book: Cashbook = {
    account: input.account,
    openingPaise: 0,
    inPaise: 0,
    outPaise: 0,
    closingPaise: 0,
    entries: [],
  };
  for (const row of rows) {
    const isOpening = row.category === "opening";
    if (input.to && !isOpening && row.entryDate > input.to) continue;
    const signed = row.direction === "in" ? row.amountPaise : -row.amountPaise;
    running += signed;
    if (input.from && (isOpening || row.entryDate < input.from)) {
      book.openingPaise += signed;
      continue;
    }
    if (row.direction === "in") book.inPaise += row.amountPaise;
    else book.outPaise += row.amountPaise;
    book.entries.push({
      id: row.id,
      entryDate: row.entryDate,
      direction: row.direction as "in" | "out",
      category: row.category,
      amountPaise: row.amountPaise,
      balancePaise: running,
      narration: row.narration,
      memberName: null,
      sourceType: row.sourceType,
      sourceId: row.sourceId,
      loanId: null,
      reversesEntryId: row.reversesEntryId,
      reversed: reversedIds.has(row.id),
    });
  }
  book.closingPaise = book.openingPaise + book.inPaise - book.outPaise;
  await nameSources(db, book.entries);
  return book;
}

/** Fill in whose money each entry was, and the loan behind it. */
async function nameSources(db: Executor, entries: CashbookEntry[]): Promise<void> {
  const of = (type: string) => entries.filter((x) => x.sourceType === type).map((x) => x.sourceId!);
  const found = new Map<string, { name: string; loanId: string | null }>();
  const [paid, lent, repaid] = [of("payment"), of("loan"), of("loan_repayment")];
  const spent = of("expense");
  if (spent.length > 0) {
    const rows = await db
      .select({ id: expenses.id, name: members.name })
      .from(expenses)
      .innerJoin(members, eq(members.id, expenses.submittedBy))
      .where(inArray(expenses.id, spent));
    for (const row of rows) found.set(row.id, { name: row.name, loanId: null });
  }
  if (paid.length > 0) {
    const rows = await db
      .select({ id: payments.id, name: members.name })
      .from(payments)
      .innerJoin(members, eq(members.id, payments.memberId))
      .where(inArray(payments.id, paid));
    for (const row of rows) found.set(row.id, { name: row.name, loanId: null });
  }
  if (lent.length > 0) {
    const rows = await db
      .select({ id: loans.id, name: members.name })
      .from(loans)
      .innerJoin(members, eq(members.id, loans.memberId))
      .where(inArray(loans.id, lent));
    for (const row of rows) found.set(row.id, { name: row.name, loanId: row.id });
  }
  if (repaid.length > 0) {
    const rows = await db
      .select({ id: loanRepayments.id, loanId: loans.id, name: members.name })
      .from(loanRepayments)
      .innerJoin(loans, eq(loans.id, loanRepayments.loanId))
      .innerJoin(members, eq(members.id, loans.memberId))
      .where(inArray(loanRepayments.id, repaid));
    for (const row of rows) found.set(row.id, { name: row.name, loanId: row.loanId });
  }
  for (const entry of entries) {
    const source = found.get(entry.sourceId ?? "");
    entry.memberName = source?.name ?? null;
    entry.loanId = source?.loanId ?? null;
  }
}

/** Money lent and not yet repaid: what members received (approved minus the file charge) less verified repayments. */
export async function loansOutstanding(db: Executor): Promise<number> {
  const result = await db.execute(
    sql`select coalesce(sum(l.approved_paise - l.file_charge_paise - coalesce(r.repaid, 0)), 0) as outstanding
        from loans l
        left join (select loan_id, sum(amount_paise) as repaid from loan_repayments
                   where status = 'verified' group by loan_id) r on r.loan_id = l.id
        where l.status = 'disbursed'`,
  );
  return Number((result.rows[0] as { outstanding: unknown }).outstanding ?? 0);
}

export type FundView =
  | { totalPaise: number }
  | { totalPaise: number; cashPaise: number; bankPaise: number; loansOutstandingPaise: number };

/** The group fund. A member gets the total only (AT-14); staff also see where it sits. */
export async function fundView(db: Executor, viewer: Viewer): Promise<FundView> {
  const report = await checkFund(db);
  if (viewer.role === "member") return { totalPaise: report.balancePaise };
  return {
    totalPaise: report.balancePaise,
    cashPaise: report.cashPaise,
    bankPaise: report.bankPaise,
    loansOutstandingPaise: await loansOutstanding(db),
  };
}

export interface OpeningBalance {
  /** True once opening entries exist; the balance can then never be changed here. */
  set: boolean;
  cashPaise: number;
  bankPaise: number;
  /** YYYY-MM-DD of the opening entries, or null while not set. */
  entryDate: string | null;
}

/** Opening entries still standing: neither a reversal nor reversed by a correction. */
const standingOpening = and(
  eq(cashEntries.category, "opening"),
  isNull(cashEntries.reversesEntryId),
  sql`not exists (select 1 from cash_entries r where r.reverses_entry_id = ${cashEntries.id})`,
);

/** The opening balance as recorded in the cash book. */
export async function getOpeningBalance(db: Executor): Promise<OpeningBalance> {
  const rows = await db
    .select({
      account: cashEntries.account,
      amountPaise: cashEntries.amountPaise,
      entryDate: cashEntries.entryDate,
    })
    .from(cashEntries)
    .where(standingOpening);
  const total = (account: string) =>
    rows.filter((row) => row.account === account).reduce((sum, row) => sum + row.amountPaise, 0);
  return {
    set: rows.length > 0,
    cashPaise: total("cash"),
    bankPaise: total("bank"),
    entryDate: rows[0]?.entryDate ?? null,
  };
}

/**
 * Record the opening balance: one `opening` "in" entry per account that has money. It can be done
 * while the cash book is completely empty, so it is the first entry, and again only after every
 * opening entry has been reversed by a correction. The book is locked for the check, so two
 * parallel attempts cannot both succeed.
 */
export async function setOpeningBalance(
  tx: Tx,
  input: OpeningBalanceInput & { actorId: string; now?: Date; ip?: string | null },
): Promise<OpeningBalance> {
  const now = input.now ?? new Date();
  await lockFund(tx);

  const [existing] = await tx.select({ id: cashEntries.id }).from(cashEntries).limit(1);
  const [opening] = await tx
    .select({ id: cashEntries.id })
    .from(cashEntries)
    .where(eq(cashEntries.category, "opening"))
    .limit(1);
  const [standing] = await tx
    .select({ id: cashEntries.id })
    .from(cashEntries)
    .where(standingOpening)
    .limit(1);
  const corrected = !!opening && !standing;
  if (existing && !corrected) {
    throw new AppError(
      "wrong_state",
      "The opening balance can only be set once, before any other entry.",
    );
  }

  const p = istParts(now);
  const entryDate = `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
  const lines = [
    { account: "cash", amountPaise: input.cashPaise },
    { account: "bank", amountPaise: input.bankPaise },
  ].filter((line) => line.amountPaise > 0);

  await assertPeriodOpen(tx, entryDate);
  await tx.insert(cashEntries).values(
    lines.map((line) => ({
      ...line,
      direction: "in",
      category: "opening",
      entryDate,
      narration: "Opening balance",
      createdBy: input.actorId,
    })),
  );
  await audit.log(tx, {
    actorId: input.actorId,
    action: "opening_balance.set",
    entityType: "settings",
    entityId: "opening_balance",
    after: { cashPaise: input.cashPaise, bankPaise: input.bankPaise, entryDate },
    ip: input.ip,
  });
  return { set: true, cashPaise: input.cashPaise, bankPaise: input.bankPaise, entryDate };
}
