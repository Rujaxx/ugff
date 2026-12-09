import { eq } from "drizzle-orm";
import type { Tx } from "@/lib/db/client";
import { loans, members } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { mayDecide } from "@/lib/approver";
import type { Role } from "@/lib/auth/roles";
import { fileChargeOf } from "@/lib/loan-fee";
import { audit } from "@/lib/services/audit";
import { fundBalance } from "@/lib/fund";
import { istDate, type Viewer } from "@/lib/services/dues";
import { checkApproval, loanLink, lockLoan, type LoanRow } from "@/lib/services/loans";
import { lockFund } from "@/lib/services/cashbook";
import { notify } from "@/lib/services/notifications";
import { getSettings } from "@/lib/services/settings";
import type { EditApprovalInput, WithdrawInput } from "@/lib/validation/loan.schema";

/**
 * An approved loan can still change until the Cashier pays it out (SPEC 11, decision 14): the
 * borrower or the Chairman can withdraw it, and the Chairman can change the amount, the number of
 * installments or the first date. After payout nothing here applies.
 */

async function approvedLoan(tx: Tx, loanId: string) {
  const loan = await lockLoan(tx, loanId);
  if (loan.status !== "approved") {
    throw new AppError("wrong_state", "Only an approved loan that is not paid out can be changed.");
  }
  const [borrower] = await tx
    .select({ role: members.role, name: members.name })
    .from(members)
    .where(eq(members.id, loan.memberId));
  return { loan, borrower: borrower! };
}

/** Take an approval back. The loan is cancelled; the borrower may ask again. */
export async function withdrawApproval(
  tx: Tx,
  input: { actor: Viewer; loanId: string; data: WithdrawInput; ip?: string | null },
): Promise<LoanRow> {
  const { actor, data } = input;
  const { loan, borrower } = await approvedLoan(tx, input.loanId);
  const isBorrower = loan.memberId === actor.id;
  if (!isBorrower && !mayDecide(actor, { id: loan.memberId, role: borrower.role as Role })) {
    throw new AppError("forbidden", "Only the borrower or the Chairman can withdraw this loan.");
  }
  const [updated] = await tx
    .update(loans)
    .set({ status: "cancelled" })
    .where(eq(loans.id, loan.id))
    .returning();
  await audit.log(tx, {
    actorId: actor.id,
    action: "loan.withdraw",
    entityType: "loans",
    entityId: loan.id,
    before: { status: "approved", approvedPaise: loan.approvedPaise },
    after: { status: "cancelled", reason: data.reason, byBorrower: isBorrower },
    ip: input.ip,
  });
  const told = new Set([loan.memberId, loan.decidedBy].filter((id): id is string => !!id));
  told.delete(actor.id);
  for (const memberId of told) {
    await notify(tx, {
      memberId,
      type: "loan_withdrawn",
      params: { amountPaise: loan.approvedPaise, reason: data.reason, memberName: borrower.name },
      link: loanLink(loan.id),
    });
  }
  return updated!;
}

/** Change the amount, the installment count or the first date of an approved loan. */
export async function editApproval(
  tx: Tx,
  input: {
    actor: Viewer;
    loanId: string;
    data: EditApprovalInput;
    now?: Date;
    ip?: string | null;
  },
): Promise<LoanRow> {
  const now = input.now ?? new Date();
  const { actor, data } = input;
  await lockFund(tx);
  const { loan, borrower } = await approvedLoan(tx, input.loanId);
  if (!mayDecide(actor, { id: loan.memberId, role: borrower.role as Role })) {
    throw new AppError("forbidden", "Only the Chairman or Vice Chairman can change an approval.");
  }
  if (data.approvedPaise > loan.requestedPaise) {
    throw new AppError("limit_exceeded", "You cannot approve more than was asked for.", {
      field: "approvedPaise",
    });
  }
  const settings = await getSettings(tx);
  if (settings.loanMaxInstallments !== null && data.installments > settings.loanMaxInstallments) {
    throw new AppError("limit_exceeded", "That is more installments than allowed.", {
      field: "installments",
    });
  }
  checkApproval(data.installments, data.approvedPaise, data.firstDueOn ?? null, istDate(now));
  const fee = fileChargeOf(data.approvedPaise);
  if (data.approvedPaise - fee > (await fundBalance(tx))) {
    throw new AppError("insufficient_funds", "The fund does not hold that much today.", {
      field: "approvedPaise",
    });
  }
  const [updated] = await tx
    .update(loans)
    .set({
      approvedPaise: data.approvedPaise,
      fileChargePaise: fee,
      installmentsApproved: data.installments,
      firstDueOn: data.firstDueOn ?? null,
    })
    .where(eq(loans.id, loan.id))
    .returning();
  await audit.log(tx, {
    actorId: actor.id,
    action: "loan.approval_edit",
    entityType: "loans",
    entityId: loan.id,
    before: {
      approvedPaise: loan.approvedPaise,
      fileChargePaise: loan.fileChargePaise,
      installments: loan.installmentsApproved,
      firstDueOn: loan.firstDueOn,
    },
    after: {
      approvedPaise: data.approvedPaise,
      fileChargePaise: fee,
      installments: data.installments,
      firstDueOn: data.firstDueOn ?? null,
      reason: data.reason,
    },
    ip: input.ip,
  });
  if (loan.memberId !== actor.id) {
    await notify(tx, {
      memberId: loan.memberId,
      type: "loan_approval_changed",
      params: { amountPaise: data.approvedPaise, reason: data.reason },
      link: loanLink(loan.id),
    });
  }
  return updated!;
}
