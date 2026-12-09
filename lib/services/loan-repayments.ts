import { randomUUID } from "node:crypto";
import { formatRupees } from "@/lib/money";
import { owedOf } from "@/lib/loan-fee";
import { and, eq, sum } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Db, Tx } from "@/lib/db/client";
import { loanRepayments, loans, memberAdjustments, members } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";
import { istDate, type Viewer } from "@/lib/services/dues";
import { lockFund } from "@/lib/services/cashbook";
import { memberFigures } from "@/lib/services/member-figures";
import {
  loanLink,
  lockLoan,
  outstandingOf,
  repaidByLoan,
  type LoanRow,
} from "@/lib/services/loans";
import { notify } from "@/lib/services/notifications";
import {
  accountFor,
  moneyFlow,
  nameOf,
  postCash,
  type Actor,
  type MoneyKind,
} from "@/lib/services/posted-money";
import { nextReceiptNo } from "@/lib/services/receipts";
import { violatedConstraint } from "@/lib/services/setup-chairman";
import { getSettings } from "@/lib/services/settings";
import type { PayoffInput, RepaymentInput } from "@/lib/validation/loan.schema";

/**
 * Loan repayments (AT-09). They go through the same confirm, verify, reject and dispute steps as
 * payments (`posted-money.ts`). Only verified ones count; they fill the oldest installment first,
 * and the loan closes when nothing is left to pay.
 */

export type RepaymentRow = typeof loanRepayments.$inferSelect;

async function owedOn(tx: Tx, loan: LoanRow): Promise<number> {
  return outstandingOf(loan, (await repaidByLoan(tx, [loan.id])).get(loan.id) ?? 0);
}

function tooMuch(): AppError {
  return new AppError("limit_exceeded", "That is more than what is still owed on this loan.", {
    field: "amountPaise",
  });
}

function duplicate(): AppError {
  return new AppError(
    "duplicate_payment",
    "A repayment with this method and reference already exists.",
    { field: "reference" },
  );
}

/**
 * The money side of a verified repayment: its `loan_back` cash entry and, when nothing is left,
 * the loan closes and the borrower is told. `owedBefore` is what was owed without this repayment.
 */
async function postRepayment(
  tx: Tx,
  repayment: RepaymentRow,
  loan: LoanRow,
  owedBefore: number,
  by: { actorId: string; ip?: string | null },
): Promise<{ outstandingPaise: number; loanClosed: boolean }> {
  await postCash(tx, {
    account: accountFor(repayment.method),
    direction: "in",
    amountPaise: repayment.amountPaise,
    category: "loan_back",
    sourceType: "loan_repayment",
    sourceId: repayment.id,
    entryDate: repayment.paidOn,
    narration: `Loan repayment ${repayment.receiptNo ?? ""}`.trim(),
    createdBy: by.actorId,
  });
  const outstandingPaise = owedBefore - repayment.amountPaise;
  if (outstandingPaise > 0) return { outstandingPaise, loanClosed: false };

  await tx.update(loans).set({ status: "closed" }).where(eq(loans.id, loan.id));
  await audit.log(tx, {
    actorId: by.actorId,
    action: "loan.close",
    entityType: "loans",
    entityId: loan.id,
    before: { status: loan.status },
    after: { status: "closed" },
    ip: by.ip,
  });
  await notify(tx, {
    memberId: loan.memberId,
    type: "loan_closed",
    params: { amountPaise: owedOf(loan) },
    link: loanLink(loan.id),
  });
  return { outstandingPaise: 0, loanClosed: true };
}

const repaymentKind: MoneyKind<RepaymentRow, { loan: LoanRow; owed: number }> = {
  noun: "repayment",
  entityType: "loan_repayments",
  link: (r) => loanLink(r.loanId),

  /** Lock the loan first, to keep one order everywhere, then the repayment. */
  async lock(tx, repaymentId) {
    const [peek] = await tx
      .select({ loanId: loanRepayments.loanId })
      .from(loanRepayments)
      .where(eq(loanRepayments.id, repaymentId))
      .limit(1);
    if (!peek) throw new AppError("not_found", "That repayment does not exist.");
    const loan = await lockLoan(tx, peek.loanId);
    const [row] = await tx
      .select()
      .from(loanRepayments)
      .where(eq(loanRepayments.id, repaymentId))
      .for("update");
    return { row: row!, memberId: loan.memberId };
  },

  async update(tx, id, change) {
    const [row] = await tx
      .update(loanRepayments)
      .set(change)
      .where(eq(loanRepayments.id, id))
      .returning();
    return row!;
  },

  async prepare(tx, repayment) {
    const loan = await lockLoan(tx, repayment.loanId);
    if (loan.status !== "disbursed") {
      throw new AppError("wrong_state", "This loan is no longer being repaid.");
    }
    const owed = await owedOn(tx, loan);
    if (repayment.amountPaise > owed) throw tooMuch();
    return { loan, owed };
  },

  async post(tx, repayment, { loan, owed }, by) {
    return postRepayment(tx, repayment, loan, owed, by);
  },
};

const flow = moneyFlow(repaymentKind);

interface Base {
  repaymentId: string;
  actor: Actor;
  now?: Date;
  ip?: string | null;
}

const step = <T extends Base>({ repaymentId, ...rest }: T) => ({ ...rest, id: repaymentId });

export async function confirmRepayment(tx: Tx, input: Base) {
  return { repayment: (await flow.confirm(tx, step(input))).row };
}
export async function verifyRepayment(tx: Tx, input: Base) {
  return { repayment: (await flow.verify(tx, step(input))).row };
}
export async function rejectRepayment(tx: Tx, input: Base & { reason: string }) {
  return { repayment: (await flow.reject(tx, step(input))).row };
}
export async function disputeRepayment(tx: Tx, input: Base & { note: string }) {
  return { repayment: (await flow.dispute(tx, step(input))).row };
}
export async function clearRepaymentDispute(tx: Tx, input: Base & { note: string }) {
  return { repayment: (await flow.clearDispute(tx, step(input))).row };
}

/**
 * Record a repayment the borrower handed over. With member confirmation ON it waits (no receipt,
 * nothing owed changes); with it OFF it is verified at once. More than is still owed, counting
 * what is already waiting, is refused.
 */
export async function recordRepayment(
  tx: Tx,
  input: {
    actor: Actor;
    loanId: string;
    data: RepaymentInput;
    now?: Date;
    ip?: string | null;
    batchId?: string;
  },
): Promise<{ repayment: RepaymentRow; loanClosed: boolean }> {
  const now = input.now ?? new Date();
  const { actor, data } = input;
  if (actor.role === "member") {
    throw new AppError(
      "forbidden",
      "Only the Cashier, Vice Chairman or Chairman can record a repayment.",
    );
  }
  const settings = await getSettings(tx);
  const loan = await lockLoan(tx, input.loanId);
  if (loan.status !== "disbursed") {
    throw new AppError(
      "wrong_state",
      "Repayments can only be recorded on a loan that is paid out.",
    );
  }
  if (data.paidOn > istDate(now) || data.paidOn < loan.disbursedOn!) {
    throw new AppError("invalid_input", "The date must be between the payout and today.", {
      field: "paidOn",
    });
  }
  const reference = data.reference ?? null;
  if (reference) {
    const [same] = await tx
      .select({ id: loanRepayments.id })
      .from(loanRepayments)
      .where(and(eq(loanRepayments.method, data.method), eq(loanRepayments.reference, reference)))
      .limit(1);
    if (same) throw duplicate();
  }
  const owed = await owedOn(tx, loan);
  const [waiting] = await tx
    .select({ total: sum(loanRepayments.amountPaise) })
    .from(loanRepayments)
    .where(
      and(eq(loanRepayments.loanId, loan.id), eq(loanRepayments.status, "pending_verification")),
    );
  if (data.amountPaise > owed - Number(waiting?.total ?? 0)) throw tooMuch();

  const auto = !settings.requireMemberConfirmation;
  const receiptNo = auto ? await nextReceiptNo(tx, now) : null;
  let repayment: RepaymentRow;
  try {
    [repayment] = (await tx
      .insert(loanRepayments)
      .values({
        loanId: loan.id,
        amountPaise: data.amountPaise,
        method: data.method,
        reference,
        paidOn: data.paidOn,
        status: auto ? "verified" : "pending_verification",
        recordedBy: actor.id,
        verifiedAt: auto ? now : null,
        verifiedVia: auto ? "auto" : null,
        receiptNo,
        batchId: input.batchId ?? null,
      })
      .returning()) as [RepaymentRow];
  } catch (error) {
    if (violatedConstraint(error) === "loan_repayments_method_reference_key") throw duplicate();
    throw error;
  }

  const memberName = await nameOf(tx, loan.memberId);
  await audit.log(tx, {
    actorId: actor.id,
    action: "repayment.record",
    entityType: "loan_repayments",
    entityId: repayment.id,
    after: {
      loanId: loan.id,
      amountPaise: data.amountPaise,
      method: data.method,
      reference,
      paidOn: data.paidOn,
      status: repayment.status,
      verifiedVia: repayment.verifiedVia,
      receiptNo,
      batchId: input.batchId ?? null,
    },
    ip: input.ip,
  });
  await notify(tx, {
    memberId: loan.memberId,
    type: auto ? "repayment_verified" : "repayment_recorded",
    params: { amountPaise: data.amountPaise, receiptNo, memberName },
    link: loanLink(loan.id),
  });
  const posted = auto
    ? await postRepayment(tx, repayment, loan, owed, { actorId: actor.id, ip: input.ip })
    : null;
  return { repayment, loanClosed: posted?.loanClosed ?? false };
}

/** One repayment. A member can read only one on their own loan. */
export async function getRepayment(db: Db | Tx, viewer: Viewer, repaymentId: string) {
  const verifier = alias(members, "verifier");
  const [row] = await db
    .select({
      r: loanRepayments,
      memberId: loans.memberId,
      memberName: members.name,
      verifierName: verifier.name,
    })
    .from(loanRepayments)
    .innerJoin(loans, eq(loans.id, loanRepayments.loanId))
    .innerJoin(members, eq(members.id, loans.memberId))
    .leftJoin(verifier, eq(verifier.id, loanRepayments.verifiedBy))
    .where(eq(loanRepayments.id, repaymentId))
    .limit(1);
  if (!row || (viewer.role === "member" && row.memberId !== viewer.id)) {
    throw new AppError("not_found", "That repayment does not exist.");
  }
  const { r } = row;
  return {
    id: r.id,
    loanId: r.loanId,
    memberId: row.memberId,
    memberName: row.memberName,
    amountPaise: r.amountPaise,
    method: r.method,
    reference: r.reference,
    paidOn: r.paidOn,
    status: r.status,
    memberResponse: r.memberResponse,
    receiptNo: r.receiptNo,
    verifiedBy:
      r.verifiedBy && row.verifierName ? { id: r.verifiedBy, name: row.verifierName } : null,
  };
}

async function waitingOn(tx: Tx | Db, loanId: string): Promise<number> {
  const [row] = await tx
    .select({ total: sum(loanRepayments.amountPaise) })
    .from(loanRepayments)
    .where(
      and(eq(loanRepayments.loanId, loanId), eq(loanRepayments.status, "pending_verification")),
    );
  return Number(row?.total ?? 0);
}

/** What it takes to close the loan today: the exact amount still owed. Leaders only. */
export async function payoffQuote(
  db: Db | Tx,
  viewer: Viewer,
  loanId: string,
): Promise<{ loanId: string; owedPaise: number; waitingPaise: number }> {
  if (viewer.role === "member") {
    throw new AppError("forbidden", "Only the Cashier, Vice Chairman or Chairman can do this.");
  }
  const [loan] = await db.select().from(loans).where(eq(loans.id, loanId)).limit(1);
  if (!loan) throw new AppError("not_found", "That loan does not exist.");
  if (loan.status !== "disbursed") {
    throw new AppError("wrong_state", "Only a loan that is being repaid can be paid off.");
  }
  const repaid = (await repaidByLoan(db as Tx, [loan.id])).get(loan.id) ?? 0;
  return {
    loanId,
    owedPaise: outstandingOf(loan, repaid),
    waitingPaise: await waitingOn(db, loan.id),
  };
}

/**
 * Pay the loan off in one repayment of exactly what is owed. It goes through the same record and
 * confirm/verify steps as any repayment, and the loan closes when that is verified. Refused when
 * the quote no longer matches, or when another repayment is still waiting.
 */
export async function payoffLoan(
  tx: Tx,
  input: {
    actor: Actor;
    loanId: string;
    data: PayoffInput;
    now?: Date;
    ip?: string | null;
  },
): Promise<{ repayment: RepaymentRow; loanClosed: boolean }> {
  const loan = await lockLoan(tx, input.loanId);
  const quote = await payoffQuote(tx, input.actor, loan.id);
  if (quote.waitingPaise > 0) {
    throw new AppError(
      "wrong_state",
      "A repayment is still waiting to be confirmed. Settle it first, then pay off.",
    );
  }
  if (input.data.amountPaise !== quote.owedPaise) {
    throw new AppError("wrong_state", "The amount owed has changed. Check the new amount.", {
      field: "amountPaise",
    });
  }
  const { amountPaise, ...rest } = input.data;
  const result = await recordRepayment(tx, { ...input, data: { amountPaise, ...rest } });
  await audit.log(tx, {
    actorId: input.actor.id,
    action: "repayment.payoff",
    entityType: "loan_repayments",
    entityId: result.repayment.id,
    after: { loanId: loan.id, amountPaise, payoff: true },
    ip: input.ip,
  });
  return result;
}

/**
 * Settle a loan from the member's own balance with the group. One repayment of exactly what is
 * owed is posted as verified, and the same amount is deducted from the member's account, so cash
 * does not move: the money was already in the fund as their contributions. The loan then closes.
 * Refused when the balance is smaller than what is owed (the shortfall is in the message).
 */
export async function settleLoanFromBalance(
  tx: Tx,
  input: { actor: Actor; loanId: string; now?: Date; ip?: string | null },
): Promise<{ repayment: RepaymentRow; owedPaise: number }> {
  const now = input.now ?? new Date();
  const { actor } = input;
  if (actor.role !== "chairman" && actor.role !== "vice_chairman") {
    throw new AppError("forbidden", "Only the Chairman or Vice Chairman can settle a loan.");
  }
  await lockFund(tx);
  const loan = await lockLoan(tx, input.loanId);
  if (loan.status !== "disbursed") {
    throw new AppError("wrong_state", "Only a loan that is being repaid can be settled.");
  }
  if ((await waitingOn(tx, loan.id)) > 0) {
    throw new AppError(
      "wrong_state",
      "A repayment is still waiting to be confirmed. Settle it first.",
    );
  }
  const owed = await owedOn(tx, loan);
  const { balancePaise } = await memberFigures(tx, loan.memberId, now);
  if (balancePaise < owed) {
    throw new AppError(
      "insufficient_funds",
      `The member's balance is short by ${formatRupees(owed - balancePaise)}.`,
      { field: "balance" },
    );
  }
  const today = istDate(now);
  const name = await nameOf(tx, loan.memberId);
  const adjustmentId = randomUUID();
  const adjustEntry = await postCash(tx, {
    account: "cash",
    direction: "out",
    amountPaise: owed,
    category: "adjustment",
    sourceType: "member_adjustment",
    sourceId: adjustmentId,
    entryDate: today,
    narration: `Loan settled from ${name}'s balance`,
    createdBy: actor.id,
  });
  await tx.insert(memberAdjustments).values({
    id: adjustmentId,
    memberId: loan.memberId,
    direction: "debit",
    amountPaise: owed,
    reason: "Loan settled from balance",
    account: "cash",
    createdBy: actor.id,
    cashEntryId: adjustEntry,
  });
  const [repayment] = (await tx
    .insert(loanRepayments)
    .values({
      loanId: loan.id,
      amountPaise: owed,
      method: "cash",
      paidOn: today,
      status: "verified",
      recordedBy: actor.id,
      verifiedBy: actor.id,
      verifiedAt: now,
      verifiedVia: "staff",
      receiptNo: await nextReceiptNo(tx, now),
    })
    .returning()) as [RepaymentRow];
  await postRepayment(tx, repayment, loan, owed, { actorId: actor.id, ip: input.ip });
  await audit.log(tx, {
    actorId: actor.id,
    action: "loan.settle",
    entityType: "loans",
    entityId: loan.id,
    before: { status: "disbursed", owedPaise: owed },
    after: { status: "closed", settledFromBalance: owed, repaymentId: repayment.id },
    ip: input.ip,
  });
  await notify(tx, {
    memberId: loan.memberId,
    type: "loan_settled",
    params: { amountPaise: owed },
    link: loanLink(loan.id),
  });
  return { repayment, owedPaise: owed };
}
