import { and, desc, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Role } from "@/lib/auth/roles";
import type { Db, Tx } from "@/lib/db/client";
import {
  cashEntries,
  corrections,
  expenses,
  loanFees,
  loanInstallments,
  loanRepayments,
  loans,
  finePayments,
  fines,
  members,
  paymentAllocations,
  payments,
} from "@/lib/db/schema";
import { fundBalance } from "@/lib/fund";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";
import { lockFund } from "@/lib/services/cashbook";
import { accountBalance, transferLegs } from "@/lib/services/cash-moves";
import { istDate, type Viewer } from "@/lib/services/dues";
import { ACTIVE_LOAN_STATUSES, holdersOf, loanLink, lockLoan } from "@/lib/services/loans";
import { notify } from "@/lib/services/notifications";
import { assertPeriodOpen } from "@/lib/services/period-lock";
import { lockMemberPayments } from "@/lib/services/payments";
import { others, postCash } from "@/lib/services/posted-money";
import type {
  CorrectionDecisionInput,
  CorrectionRequestInput,
  CorrectionStatus,
  CorrectionTarget,
} from "@/lib/validation/correction.schema";

/**
 * Corrections (AT-11). Nothing that holds money is edited or deleted: an approved correction adds
 * rows that cancel the original, marks it reversed, and leaves its amounts as they were. The right
 * entry is then recorded as a normal new one.
 *
 * Staff ask, the Vice Chairman decides. The Chairman decides instead when the entry is the Vice Chairman's
 * own, or when the Vice Chairman asked. Nobody decides what they asked for.
 */

export type CorrectionRow = typeof corrections.$inferSelect;
type CashLine = typeof cashEntries.$inferSelect;
type Executor = Db | Tx;

export const correctionLink = (id: string) => `/corrections/${id}`;

function requireStaff(viewer: Viewer): void {
  if (viewer.role === "member") {
    throw new AppError("forbidden", "Corrections are not open to members.");
  }
}

export interface CorrectionTargetInfo {
  type: CorrectionTarget;
  id: string;
  amountPaise: number;
  /** Whose money it is; null for an opening balance. */
  memberId: string | null;
  memberName: string | null;
  memberRole: Role | null;
  /** The day the money moved, YYYY-MM-DD. */
  date: string;
  method: string | null;
  reference: string | null;
  receiptNo: string | null;
  /** Where the record is read. */
  href: string;
  /** A cash book line with no member behind it, or the payout of a loan. */
  cashCategory: string | null;
}

interface Loaded {
  target: CorrectionTargetInfo;
  /** Why it cannot be corrected today, or null when it can. */
  problem: AppError | null;
}

const missing = () =>
  new AppError("not_found", "That entry does not exist.", { field: "targetId" });
const wrongState = (message: string) => new AppError("wrong_state", message);
const alreadyReversed = () => wrongState("This entry has already been reversed.");

/** True when a later cash line cancels this one. */
async function isLineReversed(db: Executor, lineId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: cashEntries.id })
    .from(cashEntries)
    .where(eq(cashEntries.reversesEntryId, lineId))
    .limit(1);
  return !!row;
}

/** The cash line a record posted (not the one that reverses it). */
async function lineOf(db: Executor, sourceType: string, sourceId: string): Promise<CashLine> {
  const [row] = await db
    .select()
    .from(cashEntries)
    .where(
      and(
        eq(cashEntries.sourceType, sourceType),
        eq(cashEntries.sourceId, sourceId),
        isNull(cashEntries.reversesEntryId),
      ),
    )
    .limit(1);
  if (!row) throw wrongState("This record has no cash book entry to reverse.");
  return row;
}

async function person(db: Executor, memberId: string) {
  const [row] = await db
    .select({ name: members.name, role: members.role })
    .from(members)
    .where(eq(members.id, memberId));
  return { memberId, memberName: row!.name, memberRole: row!.role as Role };
}

const nobody = { memberId: null, memberName: null, memberRole: null };

async function loadPayment(db: Executor, id: string): Promise<Loaded> {
  const [p] = await db.select().from(payments).where(eq(payments.id, id));
  if (!p) throw missing();
  return {
    target: {
      type: "payment",
      id,
      amountPaise: p.amountPaise,
      ...(await person(db, p.memberId)),
      date: p.paidOn,
      method: p.method,
      reference: p.reference,
      receiptNo: p.receiptNo,
      href: `/payments/${id}`,
      cashCategory: null,
    },
    problem:
      p.status === "verified" ? null : wrongState("Only a verified payment can be corrected."),
  };
}

async function loadRepayment(db: Executor, id: string): Promise<Loaded> {
  const [row] = await db
    .select({ r: loanRepayments, borrower: loans.memberId })
    .from(loanRepayments)
    .innerJoin(loans, eq(loans.id, loanRepayments.loanId))
    .where(eq(loanRepayments.id, id));
  if (!row) throw missing();
  const { r } = row;
  return {
    target: {
      type: "loan_repayment",
      id,
      amountPaise: r.amountPaise,
      ...(await person(db, row.borrower)),
      date: r.paidOn,
      method: r.method,
      reference: r.reference,
      receiptNo: r.receiptNo,
      href: loanLink(r.loanId),
      cashCategory: null,
    },
    problem:
      r.status === "verified" ? null : wrongState("Only a verified repayment can be corrected."),
  };
}

async function loadExpense(db: Executor, id: string): Promise<Loaded> {
  const [e] = await db.select().from(expenses).where(eq(expenses.id, id));
  if (!e) throw missing();
  let problem: AppError | null = null;
  if (e.status !== "paid") problem = wrongState("Only a paid expense can be corrected.");
  else if (await isLineReversed(db, (await lineOf(db, "expense", id)).id)) {
    problem = alreadyReversed();
  }
  return {
    target: {
      type: "expense",
      id,
      amountPaise: e.amountPaise,
      ...(await person(db, e.submittedBy)),
      date: e.paidOn ?? istDate(e.createdAt),
      method: e.method,
      reference: e.reference,
      receiptNo: null,
      href: `/expenses/${id}`,
      cashCategory: null,
    },
    problem,
  };
}

async function loadFinePayment(db: Executor, id: string): Promise<Loaded> {
  const [row] = await db
    .select({ p: finePayments, memberId: fines.memberId })
    .from(finePayments)
    .innerJoin(fines, eq(fines.id, finePayments.fineId))
    .where(eq(finePayments.id, id));
  if (!row) throw missing();
  const { p } = row;
  return {
    target: {
      type: "fine_payment",
      id,
      amountPaise: p.amountPaise,
      ...(await person(db, row.memberId)),
      date: p.paidOn,
      method: p.method,
      reference: p.reference,
      receiptNo: p.receiptNo,
      href: `/fines/${p.fineId}`,
      cashCategory: null,
    },
    problem: p.reversedAt ? alreadyReversed() : null,
  };
}

/** Repayments that still count, or may yet. */
async function hasRepayments(db: Executor, loanId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: loanRepayments.id })
    .from(loanRepayments)
    .where(
      and(
        eq(loanRepayments.loanId, loanId),
        inArray(loanRepayments.status, ["pending_verification", "verified"]),
      ),
    )
    .limit(1);
  return !!row;
}

async function loadCashEntry(db: Executor, id: string): Promise<Loaded> {
  const [line] = await db.select().from(cashEntries).where(eq(cashEntries.id, id));
  if (!line) throw missing();
  let borrower: string | null = null;
  if (line.sourceType === "loan") {
    const [loan] = await db
      .select({ memberId: loans.memberId })
      .from(loans)
      .where(eq(loans.id, line.sourceId!));
    borrower = loan!.memberId;
  }
  let problem: AppError | null = null;
  if (line.sourceType && line.sourceType !== "loan" && line.sourceType !== "transfer") {
    problem = new AppError("invalid_input", "Correct the record behind this entry instead.", {
      field: "targetId",
    });
  } else if (line.reversesEntryId) {
    problem = wrongState("A reversing entry cannot be corrected.");
  } else if (await isLineReversed(db, id)) {
    problem = alreadyReversed();
  } else if (line.sourceType === "loan" && (await hasRepayments(db, line.sourceId!))) {
    problem = wrongState("Reject or correct the repayments on this loan first.");
  }
  return {
    target: {
      type: "cash_entry",
      id,
      amountPaise: line.amountPaise,
      ...(borrower ? await person(db, borrower) : nobody),
      date: line.entryDate,
      method: line.account,
      reference: null,
      receiptNo: null,
      href: borrower ? loanLink(line.sourceId!) : "/cashbook",
      cashCategory: line.category,
    },
    problem,
  };
}

const LOADERS: Record<CorrectionTarget, (db: Executor, id: string) => Promise<Loaded>> = {
  payment: loadPayment,
  loan_repayment: loadRepayment,
  expense: loadExpense,
  cash_entry: loadCashEntry,
  fine_payment: loadFinePayment,
};

/** The newest correction of one record in one state, if any. */
async function correctionOf(
  db: Executor,
  type: CorrectionTarget,
  id: string,
  status: "requested" | "approved",
): Promise<string | null> {
  const [row] = await db
    .select({ id: corrections.id })
    .from(corrections)
    .where(
      and(
        eq(corrections.targetType, type),
        eq(corrections.targetId, id),
        eq(corrections.status, status),
      ),
    )
    .orderBy(desc(corrections.createdAt))
    .limit(1);
  return row?.id ?? null;
}

/**
 * Who normally decides: the Vice Chairman, or the Chairman when a Vice Chairman is concerned
 * either way. The Chairman may decide any correction, including one they asked for (audited).
 */
export const correctionApprover = (
  subject: Role | null,
  requester: Role,
): "vice_chairman" | "chairman" =>
  subject === "vice_chairman" || requester === "vice_chairman" ? "chairman" : "vice_chairman";

/** Can this person decide it: the Chairman always, the Vice Chairman where it is theirs and not their own. */
const mayDecideCorrection = (
  actor: { id: string; role: Role },
  correction: { requestedBy: string },
  approver: Role,
) => actor.role === "chairman" || (actor.role === approver && actor.id !== correction.requestedBy);

/** What a record is, and what this viewer may do about correcting it. */
export async function correctionTarget(
  db: Executor,
  viewer: Viewer,
  type: CorrectionTarget,
  id: string,
) {
  requireStaff(viewer);
  const { target, problem } = await LOADERS[type](db, id);
  const openCorrectionId = await correctionOf(db, type, id, "requested");
  return {
    target,
    openCorrectionId,
    approvedCorrectionId: await correctionOf(db, type, id, "approved"),
    canRequest: !problem && !openCorrectionId,
  };
}

export async function requestCorrection(
  tx: Tx,
  input: { actor: Viewer; data: CorrectionRequestInput; ip?: string | null },
): Promise<CorrectionRow> {
  const { actor, data } = input;
  requireStaff(actor);
  // One lock for the whole step, so two requests for the same entry cannot both get in.
  await lockFund(tx);
  const { target, problem } = await LOADERS[data.targetType](tx, data.targetId);
  if (problem) throw problem;
  // A closed month is fixed with an adjustment, not by reversing what is in it.
  await assertPeriodOpen(tx, target.date);
  if (await correctionOf(tx, data.targetType, data.targetId, "requested")) {
    throw wrongState("A correction for this entry is already waiting.");
  }
  const [correction] = (await tx
    .insert(corrections)
    .values({ requestedBy: actor.id, ...data })
    .returning()) as [CorrectionRow];
  await audit.log(tx, {
    actorId: actor.id,
    action: "correction.request",
    entityType: "corrections",
    entityId: correction.id,
    after: { ...data, amountPaise: target.amountPaise, status: "requested" },
    ip: input.ip,
  });
  const approvers = await holdersOf(tx, correctionApprover(target.memberRole, actor.role));
  await notify(
    tx,
    approvers.map((memberId) => ({
      memberId,
      type: "correction_requested",
      params: { amountPaise: target.amountPaise, reason: data.reason },
      link: correctionLink(correction.id),
    })),
  );
  return correction;
}

interface By {
  actorId: string;
  now: Date;
  ip?: string | null;
  /** The correction being applied; recorded on the allocations it reverses. */
  correctionId?: string;
}

/** Add the line that cancels another: same account, amount and category, the other direction. */
async function reverseLine(tx: Tx, line: CashLine, by: By): Promise<void> {
  await assertPeriodOpen(tx, line.entryDate);
  if (line.direction === "in" && line.amountPaise > (await fundBalance(tx))) {
    throw new AppError(
      "insufficient_funds",
      "The fund no longer holds this money, so it cannot be taken back out.",
    );
  }
  await postCash(tx, {
    account: line.account,
    direction: line.direction === "in" ? "out" : "in",
    amountPaise: line.amountPaise,
    category: line.category,
    sourceType: line.sourceType,
    sourceId: line.sourceId,
    entryDate: istDate(by.now),
    narration: `Reversal: ${line.narration ?? line.category}`,
    createdBy: by.actorId,
    reversesEntryId: line.id,
  });
}

const note = (
  tx: Tx,
  by: By,
  entry: { action: string; entityType: string; entityId: string; before: object; after: object },
) => audit.log(tx, { actorId: by.actorId, ip: by.ip, ...entry });

async function reversePayment(tx: Tx, id: string, by: By): Promise<void> {
  const [peek] = await tx.select().from(payments).where(eq(payments.id, id));
  await lockMemberPayments(tx, peek!.memberId);
  const [p] = await tx.select().from(payments).where(eq(payments.id, id)).for("update");
  if (p!.status !== "verified") throw alreadyReversed();
  // The months it paid are owed again. The rows stay, marked reversed, and are listed in the audit log.
  const allocations = await tx
    .update(paymentAllocations)
    .set({ reversedAt: by.now, reversedByCorrectionId: by.correctionId ?? null })
    .where(and(eq(paymentAllocations.paymentId, id), isNull(paymentAllocations.reversedAt)))
    .returning({ dueId: paymentAllocations.dueId, amountPaise: paymentAllocations.amountPaise });
  await tx.update(payments).set({ status: "reversed" }).where(eq(payments.id, id));
  const [reversal] = await tx
    .insert(payments)
    .values({
      memberId: p!.memberId,
      amountPaise: p!.amountPaise,
      method: p!.method,
      paidOn: istDate(by.now),
      status: "reversed",
      recordedBy: by.actorId,
      recordedAt: by.now,
      verifiedBy: by.actorId,
      verifiedAt: by.now,
      verifiedVia: "staff",
      reversesPaymentId: id,
    })
    .returning({ id: payments.id });
  await reverseLine(tx, await lineOf(tx, "payment", id), by);
  await note(tx, by, {
    action: "payment.reverse",
    entityType: "payments",
    entityId: id,
    before: { status: "verified", allocations },
    after: { status: "reversed", reversalId: reversal!.id },
  });
}

async function reverseFinePayment(tx: Tx, id: string, by: By): Promise<void> {
  const [p] = await tx.select().from(finePayments).where(eq(finePayments.id, id)).for("update");
  if (!p || p.reversedAt) throw alreadyReversed();
  await tx.update(finePayments).set({ reversedAt: by.now }).where(eq(finePayments.id, id));
  await tx.update(fines).set({ status: "unpaid" }).where(eq(fines.id, p.fineId));
  await reverseLine(tx, await lineOf(tx, "fine_payment", id), by);
  await note(tx, by, {
    action: "fine.payment_reverse",
    entityType: "fines",
    entityId: p.fineId,
    before: { status: "paid", receiptNo: p.receiptNo },
    after: { status: "unpaid", reversedPaymentId: id },
  });
}

async function reverseRepayment(tx: Tx, id: string, by: By): Promise<void> {
  const [peek] = await tx.select().from(loanRepayments).where(eq(loanRepayments.id, id));
  const loan = await lockLoan(tx, peek!.loanId);
  const [r] = await tx.select().from(loanRepayments).where(eq(loanRepayments.id, id)).for("update");
  if (r!.status !== "verified") throw alreadyReversed();
  await tx.update(loanRepayments).set({ status: "reversed" }).where(eq(loanRepayments.id, id));
  const [reversal] = await tx
    .insert(loanRepayments)
    .values({
      loanId: loan.id,
      amountPaise: r!.amountPaise,
      method: r!.method,
      paidOn: istDate(by.now),
      status: "reversed",
      recordedBy: by.actorId,
      recordedAt: by.now,
      verifiedBy: by.actorId,
      verifiedAt: by.now,
      verifiedVia: "staff",
      reversesRepaymentId: id,
    })
    .returning({ id: loanRepayments.id });
  await reverseLine(tx, await lineOf(tx, "loan_repayment", id), by);
  await note(tx, by, {
    action: "repayment.reverse",
    entityType: "loan_repayments",
    entityId: id,
    before: { status: "verified" },
    after: { status: "reversed", reversalId: reversal!.id },
  });
  if (loan.status !== "closed") return;
  const [other] = await tx
    .select({ id: loans.id })
    .from(loans)
    .where(
      and(
        eq(loans.memberId, loan.memberId),
        inArray(loans.status, ACTIVE_LOAN_STATUSES),
        ne(loans.id, loan.id),
      ),
    )
    .limit(1);
  if (other) {
    throw new AppError(
      "loan_active_exists",
      "This would reopen a closed loan, and the member has another one. Finish that one first.",
    );
  }
  await tx.update(loans).set({ status: "disbursed" }).where(eq(loans.id, loan.id));
  await note(tx, by, {
    action: "loan.reopen",
    entityType: "loans",
    entityId: loan.id,
    before: { status: "closed" },
    after: { status: "disbursed" },
  });
}

async function reverseExpense(tx: Tx, id: string, by: By): Promise<void> {
  await tx.select({ id: expenses.id }).from(expenses).where(eq(expenses.id, id)).for("update");
  await reverseLine(tx, await lineOf(tx, "expense", id), by);
  // The expense keeps its row as it was; the reversing cash line is what marks it reversed.
  await note(tx, by, {
    action: "expense.reverse",
    entityType: "expenses",
    entityId: id,
    before: { status: "paid" },
    after: { status: "reversed" },
  });
}

/** Both legs of a transfer go back together, or not at all. */
async function reverseTransfer(tx: Tx, line: CashLine, by: By): Promise<void> {
  await lockFund(tx);
  const legs = await transferLegs(tx, line.sourceId!);
  const entered = legs.find((leg) => leg.direction === "in")!;
  // Taking the money back out of the account it went into must leave that account whole.
  if ((await accountBalance(tx, entered.account as "cash" | "bank")) < entered.amountPaise) {
    throw new AppError(
      "insufficient_funds",
      `The ${entered.account} account no longer holds this money, so the move cannot be undone.`,
    );
  }
  for (const leg of [entered, ...legs.filter((l) => l.id !== entered.id)]) {
    await reverseLine(tx, leg, by);
  }
  await note(tx, by, {
    action: "transfer.reverse",
    entityType: "transfers",
    entityId: line.sourceId!,
    before: { legs: legs.map((l) => ({ id: l.id, account: l.account, direction: l.direction })) },
    after: { reversed: true },
  });
}

/** A loan payout or an opening balance: the two kinds of cash line with no record to reverse. */
async function reverseCashEntry(tx: Tx, id: string, by: By): Promise<void> {
  const [line] = await tx.select().from(cashEntries).where(eq(cashEntries.id, id));
  if (line!.sourceType === "transfer") {
    await reverseTransfer(tx, line!, by);
    return;
  }
  if (
    ["investment", "investment_event", "member_adjustment", "fine_payment"].includes(
      line!.sourceType ?? "",
    )
  ) {
    throw wrongState(
      "Put this right on its own screen: an investment is closed there, and an account adjustment is cancelled by one the other way.",
    );
  }
  if (line!.category === "file_charge") {
    throw wrongState("The file charge is taken back when its loan payout is corrected.");
  }
  if (line!.sourceType === "loan") {
    const loan = await lockLoan(tx, line!.sourceId!);
    // Asked again under the loan's lock: a repayment may have been recorded just now.
    if ((await hasRepayments(tx, loan.id)) || loan.status !== "disbursed") {
      throw wrongState("Reject or correct the repayments on this loan first.");
    }
    await tx
      .update(loans)
      .set({
        status: "approved",
        disbursedOn: null,
        disbursedBy: null,
        disbursementMethod: null,
        disbursementRef: null,
      })
      .where(eq(loans.id, loan.id));
    // The schedule starts at payout, so it goes with it and is made again at the next payout.
    await tx.delete(loanInstallments).where(eq(loanInstallments.loanId, loan.id));
    await note(tx, by, {
      action: "loan.payout_reverse",
      entityType: "loans",
      entityId: loan.id,
      before: {
        status: "disbursed",
        disbursedOn: loan.disbursedOn,
        method: loan.disbursementMethod,
        reference: loan.disbursementRef,
      },
      after: { status: "approved" },
    });
    // The file charge was income of that payout: take it back with it.
    const [fee] = await tx
      .select()
      .from(loanFees)
      .where(and(eq(loanFees.loanId, loan.id), isNull(loanFees.reversedAt)));
    if (fee) {
      const [feeLine] = await tx
        .select()
        .from(cashEntries)
        .where(eq(cashEntries.id, fee.cashEntryId));
      await reverseLine(tx, feeLine!, by);
      await tx.update(loanFees).set({ reversedAt: by.now }).where(eq(loanFees.id, fee.id));
      await note(tx, by, {
        action: "loan.file_charge_reverse",
        entityType: "loans",
        entityId: loan.id,
        before: { fileChargePaise: fee.amountPaise },
        after: { reversed: true },
      });
    }
  }
  await reverseLine(tx, line!, by);
  await note(tx, by, {
    action: "cash_entry.reverse",
    entityType: "cash_entries",
    entityId: id,
    before: { direction: line!.direction, amountPaise: line!.amountPaise },
    after: { reversed: true },
  });
}

const REVERSERS: Record<CorrectionTarget, (tx: Tx, id: string, by: By) => Promise<void>> = {
  payment: reversePayment,
  loan_repayment: reverseRepayment,
  expense: reverseExpense,
  cash_entry: reverseCashEntry,
  fine_payment: reverseFinePayment,
};

/**
 * Reverse one record at once, for the Chairman's own edit or delete of a payment. The same
 * checks and the same reversal as an approved correction (closed months stay closed, and a
 * record that cannot be undone says why); the caller writes the audit row and tells people.
 */
export async function reverseRecord(
  tx: Tx,
  input: { type: CorrectionTarget; id: string; actorId: string; now: Date; ip?: string | null },
): Promise<CorrectionTargetInfo> {
  await lockFund(tx);
  const { target, problem } = await LOADERS[input.type](tx, input.id);
  if (problem) throw problem;
  await assertPeriodOpen(tx, target.date);
  await REVERSERS[input.type](tx, input.id, {
    actorId: input.actorId,
    now: input.now,
    ip: input.ip,
  });
  return target;
}

export async function decideCorrection(
  tx: Tx,
  input: {
    actor: Viewer;
    correctionId: string;
    data: CorrectionDecisionInput;
    now?: Date;
    ip?: string | null;
  },
): Promise<CorrectionRow> {
  const now = input.now ?? new Date();
  const { actor, data } = input;
  await lockFund(tx);
  const [correction] = await tx
    .select()
    .from(corrections)
    .where(eq(corrections.id, input.correctionId))
    .for("update");
  if (!correction) throw new AppError("not_found", "That correction does not exist.");
  const type = correction.targetType as CorrectionTarget;
  const { target, problem } = await LOADERS[type](tx, correction.targetId);
  const requester = await person(tx, correction.requestedBy);
  const approver = correctionApprover(target.memberRole, requester.memberRole);
  if (!mayDecideCorrection(actor, correction, approver)) {
    throw new AppError("forbidden", `This correction is for the ${approver} to decide.`);
  }
  if (correction.status !== "requested") {
    throw wrongState("This correction is no longer waiting for a decision.");
  }
  if (data.decision === "approve") {
    if (problem) throw problem;
    await REVERSERS[type](tx, correction.targetId, {
      actorId: actor.id,
      now,
      ip: input.ip,
      correctionId: correction.id,
    });
  }
  const status = data.decision === "approve" ? "approved" : "rejected";
  const decisionNote = data.note || null;
  const [updated] = await tx
    .update(corrections)
    .set({ status, decidedBy: actor.id, decidedAt: now, decisionNote })
    .where(eq(corrections.id, correction.id))
    .returning();
  await audit.log(tx, {
    actorId: actor.id,
    action: `correction.${data.decision}`,
    entityType: "corrections",
    entityId: correction.id,
    before: { status: correction.status },
    after: {
      status,
      note: decisionNote,
      ...(actor.id === correction.requestedBy ? { selfDecision: true } : {}),
    },
    ip: input.ip,
  });
  // The Cashier and whoever asked read it in Corrections; the member reads their own record.
  const staff = others([...(await holdersOf(tx, "cashier")), correction.requestedBy], actor.id);
  const affected = others([target.memberId], actor.id).filter((id) => !staff.includes(id));
  const message = (memberId: string, link: string) => ({
    memberId,
    type: `correction_${status}`,
    params: { amountPaise: target.amountPaise, reason: decisionNote },
    link,
  });
  await notify(tx, [
    ...staff.map((id) => message(id, correctionLink(correction.id))),
    ...affected.map((id) => message(id, target.href)),
  ]);
  return updated!;
}

export interface CorrectionItem {
  id: string;
  status: CorrectionStatus;
  reason: string;
  requestedBy: string;
  requestedByName: string;
  createdAt: Date;
  target: CorrectionTargetInfo;
  /** Who is to decide it. */
  approverRole: "vice_chairman" | "chairman";
  /** May this viewer decide it now? */
  canDecide: boolean;
}

async function rows(db: Executor, viewer: Viewer, where: ReturnType<typeof eq> | undefined) {
  const requester = alias(members, "requester");
  const decider = alias(members, "decider");
  const found = await db
    .select({
      c: corrections,
      requesterName: requester.name,
      requesterRole: requester.role,
      deciderName: decider.name,
    })
    .from(corrections)
    .innerJoin(requester, eq(requester.id, corrections.requestedBy))
    .leftJoin(decider, eq(decider.id, corrections.decidedBy))
    .where(where)
    .orderBy(desc(corrections.createdAt), desc(corrections.id));
  const list = [];
  for (const { c, requesterName, requesterRole, deciderName } of found) {
    const { target } = await LOADERS[c.targetType as CorrectionTarget](db, c.targetId);
    const approverRole = correctionApprover(target.memberRole, requesterRole as Role);
    const item: CorrectionItem = {
      id: c.id,
      status: c.status as CorrectionStatus,
      reason: c.reason,
      requestedBy: c.requestedBy,
      requestedByName: requesterName,
      createdAt: c.createdAt,
      target,
      approverRole,
      canDecide:
        c.status === "requested" &&
        mayDecideCorrection(viewer, { requestedBy: c.requestedBy }, approverRole),
    };
    list.push({ item, row: c, deciderName });
  }
  return list;
}

/** Corrections, newest first. Not for members. */
export async function listCorrections(
  db: Executor,
  input: { viewer: Viewer; status?: CorrectionStatus },
): Promise<CorrectionItem[]> {
  requireStaff(input.viewer);
  const where = input.status ? eq(corrections.status, input.status) : undefined;
  return (await rows(db, input.viewer, where)).map((r) => r.item);
}

export interface CorrectionDetail extends CorrectionItem {
  decidedByName: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  /** The cash line that cancels the original, once approved. */
  reversal: { amountPaise: number; direction: "in" | "out"; entryDate: string } | null;
  viewer: { canDecide: boolean; isRequester: boolean };
}

export async function getCorrection(
  db: Executor,
  viewer: Viewer,
  correctionId: string,
): Promise<CorrectionDetail> {
  requireStaff(viewer);
  const [found] = await rows(db, viewer, eq(corrections.id, correctionId));
  if (!found) throw new AppError("not_found", "That correction does not exist.");
  const { item, row, deciderName } = found;
  let reversal: CorrectionDetail["reversal"] = null;
  if (row.status === "approved") {
    const [line] = await db
      .select()
      .from(cashEntries)
      .where(
        item.target.type === "cash_entry"
          ? eq(cashEntries.reversesEntryId, item.target.id)
          : and(
              eq(cashEntries.sourceType, item.target.type),
              eq(cashEntries.sourceId, item.target.id),
              isNotNull(cashEntries.reversesEntryId),
            ),
      )
      .limit(1);
    if (line) {
      reversal = {
        amountPaise: line.amountPaise,
        direction: line.direction as "in" | "out",
        entryDate: line.entryDate,
      };
    }
  }
  return {
    ...item,
    decidedByName: deciderName,
    decidedAt: row.decidedAt,
    decisionNote: row.decisionNote,
    reversal,
    viewer: { canDecide: item.canDecide, isRequester: row.requestedBy === viewer.id },
  };
}
