import { and, asc, desc, eq, inArray, isNull, or, sql, sum } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { approverRoleFor, mayDecide } from "@/lib/approver";
import type { Role } from "@/lib/auth/roles";
import type { Db, Tx } from "@/lib/db/client";
import {
  auditLog,
  cashEntries,
  loanFees,
  installmentChanges,
  loanInstallments,
  loanRepayments,
  loans,
  members,
} from "@/lib/db/schema";
import { fundBalance } from "@/lib/fund";
import { AppError } from "@/lib/http/errors";
import { FILE_CHARGE_PERCENT, fileChargeOf, netOf, owedOf } from "@/lib/loan-fee";
import {
  addMonthsToDate,
  equalSplit,
  scheduleState,
  type InstallmentState,
} from "@/lib/loan-schedule";
import { audit } from "@/lib/services/audit";
import { lockFund } from "@/lib/services/cashbook";
import { istDate, type Viewer } from "@/lib/services/dues";
import { notify } from "@/lib/services/notifications";
import { accountFor, nameOf, others, postCash } from "@/lib/services/posted-money";
import { violatedConstraint } from "@/lib/services/setup-chairman";
import { getSettings } from "@/lib/services/settings";
import type {
  DisburseInput,
  LoanDecisionInput,
  LoanRequestInput,
  LoanStatus,
} from "@/lib/validation/loan.schema";

/**
 * Interest-free loans (FRD 5.4): requested, then approved or rejected, then disbursed, then
 * closed. One active loan per member, held by a unique index as well as the check here.
 */

export type LoanRow = typeof loans.$inferSelect;

export const ACTIVE_LOAN_STATUSES: LoanStatus[] = ["requested", "approved", "disbursed"];

export const loanLink = (id: string) => `/loans/${id}`;

const activeLoan = () =>
  new AppError(
    "loan_active_exists",
    "There is already an active loan. A new one can be asked for once it is repaid or cancelled.",
  );

/** The active holders of one role: who is told that something waits for them. */
export async function holdersOf(db: Db | Tx, role: Role): Promise<string[]> {
  const rows = await db
    .select({ id: members.id })
    .from(members)
    .where(
      and(
        eq(members.status, "active"),
        or(
          eq(members.role, role),
          sql`exists (select 1 from member_roles mr where mr.member_id = ${members.id} and mr.role = ${role})`,
        ),
      ),
    );
  return rows.map((r) => r.id);
}

/** Lock one loan row for a change; 404 when there is none. */
export async function lockLoan(tx: Tx, loanId: string): Promise<LoanRow> {
  const [row] = await tx.select().from(loans).where(eq(loans.id, loanId)).for("update");
  if (!row) throw new AppError("not_found", "That loan does not exist.");
  return row;
}

/** Verified repayments per loan. Pending, rejected and reversed ones do not count. */
export async function repaidByLoan(db: Db | Tx, loanIds: string[]): Promise<Map<string, number>> {
  if (loanIds.length === 0) return new Map();
  const rows = await db
    .select({ loanId: loanRepayments.loanId, paid: sum(loanRepayments.amountPaise) })
    .from(loanRepayments)
    .where(and(inArray(loanRepayments.loanId, loanIds), eq(loanRepayments.status, "verified")))
    .groupBy(loanRepayments.loanId);
  return new Map(rows.map((r) => [r.loanId, Number(r.paid ?? 0)]));
}

/** Money still owed, the charge included: only a disbursed loan owes anything. */
export const outstandingOf = (
  loan: Pick<LoanRow, "status" | "approvedPaise" | "fileChargePaise">,
  repaidPaise: number,
): number => (loan.status === "disbursed" ? Math.max(0, owedOf(loan) - repaidPaise) : 0);

/** Ask for a loan. Limits apply only when the Chairman has set them. Tells the approver. */
export async function requestLoan(
  tx: Tx,
  input: { actor: Viewer; data: LoanRequestInput; ip?: string | null },
): Promise<LoanRow> {
  const { actor, data } = input;
  const settings = await getSettings(tx);
  if (settings.loanMaxAmountPaise !== null && data.requestedPaise > settings.loanMaxAmountPaise) {
    throw new AppError("limit_exceeded", "That is more than the largest loan allowed.", {
      field: "requestedPaise",
    });
  }
  if (
    settings.loanMaxInstallments !== null &&
    data.installmentsRequested > settings.loanMaxInstallments
  ) {
    throw new AppError("limit_exceeded", "That is more installments than allowed.", {
      field: "installmentsRequested",
    });
  }
  const [open] = await tx
    .select({ id: loans.id })
    .from(loans)
    .where(and(eq(loans.memberId, actor.id), inArray(loans.status, ACTIVE_LOAN_STATUSES)))
    .limit(1);
  if (open) throw activeLoan();

  let loan: LoanRow;
  try {
    [loan] = (await tx
      .insert(loans)
      .values({ memberId: actor.id, ...data })
      .returning()) as [LoanRow];
  } catch (error) {
    // Two requests at the same moment: the index lets only one in.
    if (violatedConstraint(error) === "loans_one_active_per_member") throw activeLoan();
    throw error;
  }

  await audit.log(tx, {
    actorId: actor.id,
    action: "loan.request",
    entityType: "loans",
    entityId: loan.id,
    after: { ...data, status: "requested" },
    ip: input.ip,
  });
  const memberName = await nameOf(tx, actor.id);
  const approvers = await holdersOf(tx, approverRoleFor());
  await notify(
    tx,
    approvers.map((memberId) => ({
      memberId,
      type: "loan_requested",
      params: { amountPaise: loan.requestedPaise, memberName },
      link: loanLink(loan.id),
    })),
  );
  return loan;
}

/** The requester withdraws a request that nobody has decided yet. */
export async function cancelLoan(
  tx: Tx,
  input: { actor: Viewer; loanId: string; ip?: string | null },
): Promise<LoanRow> {
  const loan = await lockLoan(tx, input.loanId);
  if (loan.memberId !== input.actor.id) {
    throw new AppError("forbidden", "Only the person who asked can cancel a loan request.");
  }
  if (loan.status !== "requested") {
    throw new AppError("wrong_state", "Only a request that is still waiting can be cancelled.");
  }
  const [updated] = await tx
    .update(loans)
    .set({ status: "cancelled" })
    .where(eq(loans.id, loan.id))
    .returning();
  await audit.log(tx, {
    actorId: input.actor.id,
    action: "loan.cancel",
    entityType: "loans",
    entityId: loan.id,
    before: { status: loan.status },
    after: { status: "cancelled" },
    ip: input.ip,
  });
  return updated!;
}

/** The date of the first installment when the Chairman chose none: a month after the payout. */
export const defaultFirstDue = (disbursedOn: string): string => addMonthsToDate(disbursedOn, 1);

/** What the approver sets: how many installments, and optionally when the first one falls. */
export function checkApproval(
  count: number,
  netPaise: number,
  firstDueOn: string | null,
  today: string,
) {
  if (equalSplit(netPaise, count, "2000-01-01").length !== count) {
    throw new AppError(
      "invalid_input",
      "That amount cannot be split into that many installments.",
      {
        field: "installments",
      },
    );
  }
  if (firstDueOn !== null && firstDueOn < today) {
    throw new AppError("invalid_input", "The first due date cannot be in the past.", {
      field: "firstDueOn",
    });
  }
}

/**
 * Approve (the asked amount or less, with a schedule) or reject. The fund is locked while the
 * balance is checked, so two approvals cannot both count the same money. Leaving a request
 * undecided is allowed: it simply stays `requested`.
 */
export async function decideLoan(
  tx: Tx,
  input: { actor: Viewer; loanId: string; data: LoanDecisionInput; now?: Date; ip?: string | null },
): Promise<LoanRow> {
  const now = input.now ?? new Date();
  const { actor, data } = input;
  await lockFund(tx);
  const loan = await lockLoan(tx, input.loanId);
  const [borrower] = await tx
    .select({ role: members.role, name: members.name, status: members.status })
    .from(members)
    .where(eq(members.id, loan.memberId));
  if (loan.memberId === actor.id && actor.role !== "chairman") {
    throw new AppError("forbidden", "You cannot decide your own loan request.");
  }
  if (!mayDecide(actor, { id: loan.memberId, role: borrower!.role as Role })) {
    throw new AppError("forbidden", `This request is for the ${approverRoleFor()} to decide.`);
  }
  if (loan.status !== "requested") {
    throw new AppError("wrong_state", "This request is no longer waiting for a decision.");
  }

  if (data.decision === "approve") {
    if (borrower!.status !== "active") {
      throw new AppError("wrong_state", "A loan cannot be approved for an inactive member.");
    }
    if (data.approvedPaise > loan.requestedPaise) {
      throw new AppError("limit_exceeded", "You cannot approve more than was asked for.", {
        field: "approvedPaise",
      });
    }
    const fileCharge = fileChargeOf(data.approvedPaise);
    const settings = await getSettings(tx);
    if (settings.loanMaxInstallments !== null && data.installments > settings.loanMaxInstallments) {
      throw new AppError("limit_exceeded", "That is more installments than allowed.", {
        field: "installments",
      });
    }
    checkApproval(data.installments, data.approvedPaise, data.firstDueOn ?? null, istDate(now));
    if (data.approvedPaise - fileCharge > (await fundBalance(tx))) {
      throw new AppError("insufficient_funds", "The fund does not hold that much today.", {
        field: "approvedPaise",
      });
    }
  }

  const approved = data.decision === "approve";
  const [updated] = await tx
    .update(loans)
    .set({
      status: approved ? "approved" : "rejected",
      approvedPaise: approved ? data.approvedPaise : null,
      fileChargePaise: approved ? fileChargeOf(data.approvedPaise) : 0,
      installmentsApproved: approved ? data.installments : null,
      firstDueOn: approved ? (data.firstDueOn ?? null) : null,
      decidedBy: actor.id,
      decidedAt: now,
      decisionNote: data.note || null,
    })
    .where(eq(loans.id, loan.id))
    .returning();
  await audit.log(tx, {
    actorId: actor.id,
    action: approved ? "loan.approve" : "loan.reject",
    entityType: "loans",
    entityId: loan.id,
    before: { status: loan.status },
    after: {
      ...(approved
        ? {
            status: "approved",
            approvedPaise: data.approvedPaise,
            fileChargePaise: fileChargeOf(data.approvedPaise),
            installments: data.installments,
            firstDueOn: data.firstDueOn ?? null,
          }
        : { status: "rejected", note: data.note }),
      ...(loan.memberId === actor.id ? { selfDecision: true } : {}),
    },
    ip: input.ip,
  });

  const link = loanLink(loan.id);
  await notify(tx, {
    memberId: loan.memberId,
    type: approved ? "loan_approved" : "loan_rejected",
    params: approved
      ? { amountPaise: data.approvedPaise }
      : { amountPaise: loan.requestedPaise, reason: data.note ?? "" },
    link,
  });
  if (approved) {
    const cashiers = (await holdersOf(tx, "cashier")).filter(
      (id) => id !== actor.id && id !== loan.memberId,
    );
    await notify(
      tx,
      cashiers.map((memberId) => ({
        memberId,
        type: "loan_to_disburse",
        params: { amountPaise: data.approvedPaise, memberName: borrower!.name },
        link,
      })),
    );
  }
  return updated!;
}

/**
 * Record that an approved loan was handed over: one `loan_out` cash entry, with the balance
 * checked again under the fund lock, so two payouts at once cannot spend the same money.
 */
export async function disburseLoan(
  tx: Tx,
  input: { actor: Viewer; loanId: string; data: DisburseInput; now?: Date; ip?: string | null },
): Promise<LoanRow> {
  const now = input.now ?? new Date();
  const { actor, data } = input;
  if (actor.role === "member") {
    throw new AppError(
      "forbidden",
      "Only the Cashier, Vice Chairman or Chairman can record a payout.",
    );
  }
  await lockFund(tx);
  const loan = await lockLoan(tx, input.loanId);
  if (loan.status !== "approved") {
    throw new AppError("wrong_state", "Only an approved loan can be paid out.");
  }
  if (data.disbursedOn > istDate(now) || data.disbursedOn < istDate(loan.decidedAt!)) {
    throw new AppError("invalid_input", "The date must be between the approval and today.", {
      field: "disbursedOn",
    });
  }
  const [borrower] = await tx
    .select({ name: members.name, status: members.status })
    .from(members)
    .where(eq(members.id, loan.memberId));
  if (borrower!.status !== "active") {
    throw new AppError("wrong_state", "A loan cannot be paid out to an inactive member.");
  }
  const amountPaise = loan.approvedPaise!;
  const feePaise = loan.fileChargePaise;
  const firstDue = loan.firstDueOn ?? defaultFirstDue(data.disbursedOn);
  if (firstDue <= data.disbursedOn) {
    throw new AppError(
      "invalid_input",
      "The first installment date is not after the payout date. Pay out earlier, or change the date first.",
      { field: "disbursedOn" },
    );
  }
  if (amountPaise - feePaise > (await fundBalance(tx))) {
    throw new AppError("insufficient_funds", "The fund does not hold that much today.");
  }

  const reference = data.reference ?? null;
  // The member repays the whole approved amount; the charge is in the installments.
  const schedule = equalSplit(
    amountPaise,
    loan.installmentsApproved ?? loan.installmentsRequested,
    firstDue,
  );
  await tx.insert(loanInstallments).values(schedule.map((item) => ({ loanId: loan.id, ...item })));
  const [updated] = await tx
    .update(loans)
    .set({
      status: "disbursed",
      disbursedOn: data.disbursedOn,
      disbursedBy: actor.id,
      disbursementMethod: data.method,
      disbursementRef: reference,
    })
    .where(eq(loans.id, loan.id))
    .returning();
  await postCash(tx, {
    account: accountFor(data.method),
    direction: "out",
    amountPaise: amountPaise - feePaise,
    category: "loan_out",
    sourceType: "loan",
    sourceId: loan.id,
    entryDate: data.disbursedOn,
    narration: "Loan paid out",
    createdBy: actor.id,
  });
  if (feePaise > 0) {
    // Kept back from the payout, not a cash entry: it is income as the installments bring it in.
    await tx.insert(loanFees).values({
      loanId: loan.id,
      approvedPaise: amountPaise,
      percent: FILE_CHARGE_PERCENT,
      amountPaise: feePaise,
    });
  }
  await audit.log(tx, {
    actorId: actor.id,
    action: "loan.disburse",
    entityType: "loans",
    entityId: loan.id,
    before: { status: loan.status },
    after: {
      status: "disbursed",
      amountPaise,
      fileChargePaise: feePaise,
      netPaise: amountPaise - feePaise,
      installments: schedule.length,
      firstDueOn: firstDue,
      method: data.method,
      reference,
      disbursedOn: data.disbursedOn,
    },
    ip: input.ip,
  });
  await notify(
    tx,
    others([loan.memberId, loan.decidedBy], actor.id).map((memberId) => ({
      memberId,
      type: "loan_disbursed",
      params: { amountPaise: amountPaise - feePaise, memberName: borrower!.name },
      link: loanLink(loan.id),
    })),
  );
  return updated!;
}

export interface LoanListItem {
  id: string;
  memberId: string;
  memberName: string;
  purpose: string;
  requestedPaise: number;
  approvedPaise: number | null;
  /** The 5% file charge kept at payout, and what the member receives and repays. */
  fileChargePaise: number;
  netPaise: number | null;
  /** What the member repays: the approved amount, the charge included. */
  owedPaise: number | null;
  installmentsRequested: number;
  /** What the approver set; the schedule is made at payout. */
  installmentsApproved: number | null;
  /** The Chairman's chosen first date, if any. */
  firstDueOn: string | null;
  /** Before payout: about what each installment will be. */
  plannedMonthlyPaise: number | null;
  status: LoanStatus;
  createdAt: Date;
  disbursedOn: string | null;
  repaidPaise: number;
  outstandingPaise: number;
  /** Repayments recorded and not yet decided. */
  pendingPaise: number;
  /** What is past its date and unpaid. */
  overduePaise: number;
  /** The oldest installment not yet fully paid. */
  nextDue: { dueDate: string; amountPaise: number } | null;
  /** Staff only, for loans still to be paid out: does the fund cover it today? */
  fundsAvailable: boolean | null;
  /** The schedule, with what has been paid against each line. */
  installments: (InstallmentState & { movedFrom?: string | null })[];
}

const isStaff = (viewer: Viewer) => viewer.role !== "member";

async function schedules(db: Db | Tx, loanIds: string[]) {
  const found = new Map<string, { seq: number; dueDate: string; amountPaise: number }[]>();
  if (loanIds.length === 0) return found;
  const rows = await db
    .select()
    .from(loanInstallments)
    .where(inArray(loanInstallments.loanId, loanIds))
    .orderBy(asc(loanInstallments.seq));
  for (const row of rows) {
    const list = found.get(row.loanId) ?? [];
    list.push({ seq: row.seq, dueDate: row.dueDate, amountPaise: row.amountPaise });
    found.set(row.loanId, list);
  }
  return found;
}

async function pendingByLoan(db: Db | Tx, loanIds: string[]) {
  if (loanIds.length === 0) return new Map<string, number>();
  const rows = await db
    .select({ loanId: loanRepayments.loanId, total: sum(loanRepayments.amountPaise) })
    .from(loanRepayments)
    .where(
      and(
        inArray(loanRepayments.loanId, loanIds),
        eq(loanRepayments.status, "pending_verification"),
      ),
    )
    .groupBy(loanRepayments.loanId);
  return new Map(rows.map((r) => [r.loanId, Number(r.total ?? 0)]));
}

async function toItems(
  db: Db | Tx,
  viewer: Viewer,
  rows: { loan: LoanRow; memberName: string }[],
  now: Date,
): Promise<LoanListItem[]> {
  const ids = rows.map((r) => r.loan.id);
  const repaid = await repaidByLoan(db, ids);
  const plans = await schedules(db, ids);
  const pending = await pendingByLoan(db, ids);
  const balance = isStaff(viewer) ? await fundBalance(db) : null;
  const today = istDate(now);
  return rows.map(({ loan, memberName }) => {
    const repaidPaise = repaid.get(loan.id) ?? 0;
    const installments = scheduleState(plans.get(loan.id) ?? [], repaidPaise, today);
    const running = loan.status === "disbursed";
    const open = running ? installments.find((i) => i.status !== "paid") : undefined;
    const waiting = loan.status === "requested" || loan.status === "approved";
    return {
      id: loan.id,
      memberId: loan.memberId,
      memberName,
      purpose: loan.purpose,
      requestedPaise: loan.requestedPaise,
      approvedPaise: loan.approvedPaise,
      fileChargePaise: loan.fileChargePaise,
      netPaise: loan.approvedPaise === null ? null : netOf(loan),
      owedPaise: loan.approvedPaise === null ? null : owedOf(loan),
      installmentsRequested: loan.installmentsRequested,
      installmentsApproved: loan.installmentsApproved,
      firstDueOn: loan.firstDueOn,
      plannedMonthlyPaise:
        loan.status === "approved" && loan.approvedPaise !== null && loan.installmentsApproved
          ? (equalSplit(owedOf(loan), loan.installmentsApproved, "2000-01-01")[0]?.amountPaise ??
            null)
          : null,
      status: loan.status as LoanStatus,
      createdAt: loan.createdAt,
      disbursedOn: loan.disbursedOn,
      repaidPaise,
      outstandingPaise: outstandingOf(loan, repaidPaise),
      pendingPaise: pending.get(loan.id) ?? 0,
      overduePaise: running
        ? installments
            .filter((i) => i.status === "overdue")
            .reduce((total, i) => total + i.amountPaise - i.paidPaise, 0)
        : 0,
      nextDue: open
        ? { dueDate: open.dueDate, amountPaise: open.amountPaise - open.paidPaise }
        : null,
      fundsAvailable:
        balance !== null && waiting
          ? balance >= (loan.approvedPaise === null ? loan.requestedPaise : netOf(loan))
          : null,
      installments,
    };
  });
}

/** Loans, newest first. Staff see everyone's; a member sees only their own. */
export async function listLoans(
  db: Db | Tx,
  input: { viewer: Viewer; status?: LoanStatus; memberId?: string; now?: Date },
): Promise<LoanListItem[]> {
  const memberId = isStaff(input.viewer) ? input.memberId : input.viewer.id;
  const rows = await db
    .select({ loan: loans, memberName: members.name })
    .from(loans)
    .innerJoin(members, eq(members.id, loans.memberId))
    .where(
      and(
        memberId ? eq(loans.memberId, memberId) : undefined,
        input.status ? eq(loans.status, input.status) : undefined,
      ),
    )
    .orderBy(desc(loans.createdAt), desc(loans.id));
  return toItems(db, input.viewer, rows, input.now ?? new Date());
}

export interface LoanRepaymentLine {
  id: string;
  /** Set on the row that a correction added to cancel another repayment. */
  reversesRepaymentId: string | null;
  amountPaise: number;
  method: string;
  reference: string | null;
  paidOn: string;
  status: string;
  memberResponse: string;
  disputeNote: string | null;
  receiptNo: string | null;
  recordedBy: { id: string; name: string };
  recordedAt: Date;
  verifiedVia: string | null;
  verifiedAt: Date | null;
  /** Why it was rejected, from the audit log. */
  rejectReason: string | null;
}

export interface LoanDetail extends LoanListItem {
  repayments: LoanRepaymentLine[];
  decidedBy: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  disbursedBy: string | null;
  disbursementMethod: string | null;
  disbursementRef: string | null;
  /** The cash line of the payout, while it stands. A correction of the payout targets it. */
  payoutEntryId: string | null;
  /** Who is to decide it (ROLE-03). */
  approverRole: "vice_chairman" | "chairman";
  /** Staff only: cash plus bank today. */
  fundBalancePaise: number | null;
  viewer: {
    isBorrower: boolean;
    canCancel: boolean;
    canDecide: boolean;
    canDisburse: boolean;
    canRecordRepayment: boolean;
    /** Chairman or Vice Chairman: may verify, reject and clear disputes on repayments. */
    canVerify: boolean;
    /** An approved loan not yet paid out: the borrower or a leader may withdraw it. */
    canWithdraw: boolean;
    canEditApproval: boolean;
    /** Chairman or Vice Chairman, on a loan being repaid. */
    canChangeSchedule: boolean;
  };
}

/** The cash line of the payout that stands (a corrected one is followed by a new one). */
async function payoutEntry(db: Db | Tx, loan: LoanRow): Promise<string | null> {
  if (!loan.disbursedOn) return null;
  const [line] = await db
    .select({ id: cashEntries.id })
    .from(cashEntries)
    .where(
      and(
        eq(cashEntries.sourceType, "loan"),
        eq(cashEntries.sourceId, loan.id),
        isNull(cashEntries.reversesEntryId),
        sql`not exists (select 1 from cash_entries r where r.reverses_entry_id = ${cashEntries.id})`,
      ),
    )
    .limit(1);
  return line?.id ?? null;
}

/** One loan with its schedule and repayments. A member can open only their own. */
export async function getLoanDetail(
  db: Db | Tx,
  viewer: Viewer,
  loanId: string,
  now: Date = new Date(),
): Promise<LoanDetail> {
  const decider = alias(members, "decider");
  const payer = alias(members, "payer");
  const [row] = await db
    .select({
      loan: loans,
      memberName: members.name,
      memberRole: members.role,
      decidedBy: decider.name,
      disbursedBy: payer.name,
    })
    .from(loans)
    .innerJoin(members, eq(members.id, loans.memberId))
    .leftJoin(decider, eq(decider.id, loans.decidedBy))
    .leftJoin(payer, eq(payer.id, loans.disbursedBy))
    .where(eq(loans.id, loanId))
    .limit(1);
  if (!row || (!isStaff(viewer) && row.loan.memberId !== viewer.id)) {
    throw new AppError("not_found", "That loan does not exist.");
  }
  const [item] = await toItems(db, viewer, [row], now);
  const recorder = alias(members, "recorder");
  const repayments = await db
    .select({ r: loanRepayments, recorderName: recorder.name })
    .from(loanRepayments)
    .innerJoin(recorder, eq(recorder.id, loanRepayments.recordedBy))
    .where(eq(loanRepayments.loanId, loanId))
    .orderBy(desc(loanRepayments.recordedAt), sql`${loanRepayments.id} desc`);
  const rejected = repayments.filter(({ r }) => r.status === "rejected").map(({ r }) => r.id);
  const reasons = new Map<string, string>();
  if (rejected.length > 0) {
    const entries = await db
      .select({ id: auditLog.entityId, after: auditLog.after })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, "loan_repayments"),
          eq(auditLog.action, "repayment.reject"),
          inArray(auditLog.entityId, rejected),
        ),
      );
    for (const entry of entries) {
      const reason = (entry.after as { reason?: unknown } | null)?.reason;
      if (entry.id && typeof reason === "string") reasons.set(entry.id, reason);
    }
  }
  const loan = row.loan;
  const requester = { id: loan.memberId, role: row.memberRole as Role };
  const staff = isStaff(viewer);
  // Where an installment was moved to, the date it was moved from.
  const moved = await db
    .select({ fromDate: installmentChanges.fromDate, toDate: installmentChanges.toDate })
    .from(installmentChanges)
    .where(eq(installmentChanges.loanId, loan.id))
    .orderBy(asc(installmentChanges.createdAt));
  const movedFrom = new Map(moved.map((m) => [m.toDate, m.fromDate] as const));

  return {
    ...item!,
    installments: item!.installments.map((i) => ({
      ...i,
      movedFrom: movedFrom.get(i.dueDate) ?? null,
    })),
    payoutEntryId: await payoutEntry(db, loan),
    repayments: repayments.map(({ r, recorderName }) => ({
      id: r.id,
      reversesRepaymentId: r.reversesRepaymentId,
      amountPaise: r.amountPaise,
      method: r.method,
      reference: r.reference,
      paidOn: r.paidOn,
      status: r.status,
      memberResponse: r.memberResponse,
      disputeNote: r.disputeNote,
      receiptNo: r.receiptNo,
      recordedBy: { id: r.recordedBy, name: recorderName },
      recordedAt: r.recordedAt,
      verifiedVia: r.verifiedVia,
      verifiedAt: r.verifiedAt,
      rejectReason: reasons.get(r.id) ?? null,
    })),
    decidedBy: row.decidedBy,
    decidedAt: loan.decidedAt,
    decisionNote: loan.decisionNote,
    disbursedBy: row.disbursedBy,
    disbursementMethod: loan.disbursementMethod,
    disbursementRef: loan.disbursementRef,
    approverRole: approverRoleFor(),
    fundBalancePaise: staff ? await fundBalance(db) : null,
    viewer: {
      isBorrower: loan.memberId === viewer.id,
      canCancel: loan.status === "requested" && loan.memberId === viewer.id,
      canDecide: loan.status === "requested" && mayDecide(viewer, requester),
      canDisburse: loan.status === "approved" && staff,
      canRecordRepayment: loan.status === "disbursed" && staff,
      canVerify: viewer.role === "chairman" || viewer.role === "vice_chairman",
      canWithdraw:
        loan.status === "approved" && (loan.memberId === viewer.id || mayDecide(viewer, requester)),
      canEditApproval: loan.status === "approved" && mayDecide(viewer, requester),
      canChangeSchedule:
        loan.status === "disbursed" &&
        (viewer.role === "chairman" || viewer.role === "vice_chairman"),
    },
  };
}
