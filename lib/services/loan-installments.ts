import { and, asc, eq, inArray } from "drizzle-orm";
import type { Tx } from "@/lib/db/client";
import { installmentChanges, loanInstallments } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { dmy } from "@/lib/format";
import {
  addMonthsToDate,
  equalSplit,
  scheduleState,
  type PlannedInstallment,
} from "@/lib/loan-schedule";
import { audit } from "@/lib/services/audit";
import { istDate, type Viewer } from "@/lib/services/dues";
import { loanLink, lockLoan, repaidByLoan } from "@/lib/services/loans";
import { notify } from "@/lib/services/notifications";
import { getSettings } from "@/lib/services/settings";
import type { RescheduleInput, RestructureInput, SkipInput } from "@/lib/validation/loan.schema";

/**
 * Changes to the schedule of a loan being repaid (SPEC 11, decision 14). The group talks offline
 * and this is the ledger, so the Chairman can move or skip an unpaid installment as often as the
 * group agrees. No fee and no interest, so a moved date costs nothing. The old schedule is kept.
 */

type Leader = Viewer;

function mustBeLeader(actor: Leader): void {
  if (actor.role !== "chairman" && actor.role !== "vice_chairman") {
    throw new AppError("forbidden", "Only the Chairman or Vice Chairman can change a schedule.");
  }
}

async function scheduleOf(tx: Tx, loanId: string): Promise<PlannedInstallment[]> {
  const rows = await tx
    .select()
    .from(loanInstallments)
    .where(eq(loanInstallments.loanId, loanId))
    .orderBy(asc(loanInstallments.seq));
  return rows.map((r) => ({ seq: r.seq, dueDate: r.dueDate, amountPaise: r.amountPaise }));
}

/** Lock the loan and check that the installment can still be moved. */
async function movable(tx: Tx, loanId: string, seq: number, now: Date) {
  const loan = await lockLoan(tx, loanId);
  if (loan.status !== "disbursed") {
    throw new AppError(
      "wrong_state",
      "Only a loan that is being repaid has installments to change.",
    );
  }
  const plan = await scheduleOf(tx, loanId);
  const repaid = (await repaidByLoan(tx, [loanId])).get(loanId) ?? 0;
  const state = scheduleState(plan, repaid, istDate(now));
  const item = state.find((i) => i.seq === seq);
  if (!item) throw new AppError("not_found", "That installment does not exist.");
  if (item.status === "paid" || item.paidPaise > 0) {
    throw new AppError("wrong_state", "An installment that is paid or part paid cannot be moved.");
  }
  return { loan, plan, item };
}

async function record(
  tx: Tx,
  input: {
    actor: Leader;
    loanId: string;
    kind: "reschedule" | "skip";
    seq: number;
    fromDate: string;
    toDate: string;
    reason: string;
    before: PlannedInstallment[];
  },
): Promise<void> {
  await tx.insert(installmentChanges).values({
    loanId: input.loanId,
    kind: input.kind,
    seq: input.seq,
    fromDate: input.fromDate,
    toDate: input.toDate,
    reason: input.reason,
    before: input.before,
    changedBy: input.actor.id,
  });
}

/** Move one unpaid installment to a later date, and by default the ones after it with it. */
export async function rescheduleInstallment(
  tx: Tx,
  input: {
    actor: Leader;
    loanId: string;
    seq: number;
    data: RescheduleInput;
    now?: Date;
    ip?: string | null;
  },
): Promise<PlannedInstallment[]> {
  const now = input.now ?? new Date();
  const { actor, data } = input;
  mustBeLeader(actor);
  const { loan, plan, item } = await movable(tx, input.loanId, input.seq, now);
  if (data.toDate < istDate(now)) {
    throw new AppError("invalid_input", "The new date cannot be in the past.", { field: "toDate" });
  }
  if (data.toDate === item.dueDate) {
    throw new AppError("invalid_input", "That is the date it already has.", { field: "toDate" });
  }
  const before = plan.find((i) => i.seq === item.seq - 1);
  if (before && data.toDate <= before.dueDate) {
    throw new AppError("invalid_input", "The new date must be after the installment before it.", {
      field: "toDate",
    });
  }
  const shift = data.shiftFollowing ?? true;
  const after = plan.filter((i) => i.seq > item.seq);
  if (!shift && after[0] && data.toDate >= after[0].dueDate) {
    throw new AppError(
      "invalid_input",
      "That is not before the next installment. Move the later ones with it, or skip this one.",
      { field: "toDate" },
    );
  }

  const next = new Map<number, string>([[item.seq, data.toDate]]);
  if (shift) after.forEach((i, k) => next.set(i.seq, addMonthsToDate(data.toDate, k + 1)));
  for (const [seq, dueDate] of next) {
    await tx
      .update(loanInstallments)
      .set({ dueDate })
      .where(and(eq(loanInstallments.loanId, loan.id), eq(loanInstallments.seq, seq)));
  }
  await record(tx, {
    actor,
    loanId: loan.id,
    kind: "reschedule",
    seq: item.seq,
    fromDate: item.dueDate,
    toDate: data.toDate,
    reason: data.reason,
    before: plan,
  });
  await audit.log(tx, {
    actorId: actor.id,
    action: "loan.installment_reschedule",
    entityType: "loans",
    entityId: loan.id,
    before: { seq: item.seq, dueDate: item.dueDate },
    after: { dueDate: data.toDate, reason: data.reason, shiftedFollowing: shift },
    ip: input.ip,
  });
  await notify(tx, {
    memberId: loan.memberId,
    type: "installment_rescheduled",
    params: { amountPaise: item.amountPaise, from: dmy(item.dueDate), to: dmy(data.toDate) },
    link: loanLink(loan.id),
  });
  return scheduleOf(tx, loan.id);
}

/** Skip an unpaid installment: it goes to the end, one month after the last, so the loan runs longer. */
export async function skipInstallment(
  tx: Tx,
  input: {
    actor: Leader;
    loanId: string;
    seq: number;
    data: SkipInput;
    now?: Date;
    ip?: string | null;
  },
): Promise<PlannedInstallment[]> {
  const now = input.now ?? new Date();
  const { actor, data } = input;
  mustBeLeader(actor);
  const { loan, plan, item } = await movable(tx, input.loanId, input.seq, now);
  const last = plan[plan.length - 1]!;
  const newDate = addMonthsToDate(last.dueDate, 1);

  if (item.seq === last.seq) {
    await tx
      .update(loanInstallments)
      .set({ dueDate: newDate })
      .where(and(eq(loanInstallments.loanId, loan.id), eq(loanInstallments.seq, item.seq)));
  } else {
    // Park it, close the gap one number at a time, then put it at the end.
    const park = last.seq + 1000;
    const at = (seq: number) =>
      and(eq(loanInstallments.loanId, loan.id), eq(loanInstallments.seq, seq));
    await tx.update(loanInstallments).set({ seq: park }).where(at(item.seq));
    for (const later of plan.filter((i) => i.seq > item.seq)) {
      await tx
        .update(loanInstallments)
        .set({ seq: later.seq - 1 })
        .where(at(later.seq));
    }
    await tx.update(loanInstallments).set({ seq: last.seq, dueDate: newDate }).where(at(park));
  }
  await record(tx, {
    actor,
    loanId: loan.id,
    kind: "skip",
    seq: item.seq,
    fromDate: item.dueDate,
    toDate: newDate,
    reason: data.reason,
    before: plan,
  });
  await audit.log(tx, {
    actorId: actor.id,
    action: "loan.installment_skip",
    entityType: "loans",
    entityId: loan.id,
    before: { seq: item.seq, dueDate: item.dueDate },
    after: { dueDate: newDate, reason: data.reason, lastDate: newDate },
    ip: input.ip,
  });
  await notify(tx, {
    memberId: loan.memberId,
    type: "installment_skipped",
    params: { amountPaise: item.amountPaise, from: dmy(item.dueDate), to: dmy(newDate) },
    link: loanLink(loan.id),
  });
  return scheduleOf(tx, loan.id);
}

/**
 * Re-split what is still owed into a new number of equal installments from a chosen date. The
 * installments already paid in full stay as they are; the rest (a part-paid one included) are
 * replaced, and the total owed does not change. The old schedule is kept in the history.
 */
export async function restructureLoan(
  tx: Tx,
  input: {
    actor: Leader;
    loanId: string;
    data: RestructureInput;
    now?: Date;
    ip?: string | null;
  },
): Promise<PlannedInstallment[]> {
  const now = input.now ?? new Date();
  const { actor, data } = input;
  mustBeLeader(actor);
  const loan = await lockLoan(tx, input.loanId);
  if (loan.status !== "disbursed") {
    throw new AppError("wrong_state", "Only a loan that is being repaid can be restructured.");
  }
  const settings = await getSettings(tx);
  if (settings.loanMaxInstallments !== null && data.installments > settings.loanMaxInstallments) {
    throw new AppError("limit_exceeded", "That is more installments than allowed.", {
      field: "installments",
    });
  }
  if (data.firstDueOn < istDate(now)) {
    throw new AppError("invalid_input", "The first new date cannot be in the past.", {
      field: "firstDueOn",
    });
  }
  const plan = await scheduleOf(tx, loan.id);
  const repaid = (await repaidByLoan(tx, [loan.id])).get(loan.id) ?? 0;
  const state = scheduleState(plan, repaid, istDate(now));
  const kept = state.filter((i) => i.status === "paid");
  const keptTotal = kept.reduce((n, i) => n + i.amountPaise, 0);
  const keptLast = kept[kept.length - 1];
  if (keptLast && data.firstDueOn <= keptLast.dueDate) {
    throw new AppError("invalid_input", "The first new date must be after the last paid one.", {
      field: "firstDueOn",
    });
  }
  const remaining = plan.reduce((n, i) => n + i.amountPaise, 0) - keptTotal;
  const fresh = equalSplit(remaining, data.installments, data.firstDueOn);
  if (fresh.length !== data.installments) {
    throw new AppError(
      "invalid_input",
      "That amount cannot be split into that many installments.",
      { field: "installments" },
    );
  }
  const stale = state.filter((i) => i.status !== "paid");
  await tx.delete(loanInstallments).where(
    and(
      eq(loanInstallments.loanId, loan.id),
      inArray(
        loanInstallments.seq,
        stale.map((i) => i.seq),
      ),
    ),
  );
  await tx.insert(loanInstallments).values(
    fresh.map((item, k) => ({
      loanId: loan.id,
      seq: kept.length + k + 1,
      dueDate: item.dueDate,
      amountPaise: item.amountPaise,
    })),
  );
  await tx.insert(installmentChanges).values({
    loanId: loan.id,
    kind: "restructure",
    seq: null,
    fromDate: stale[0]?.dueDate ?? data.firstDueOn,
    toDate: data.firstDueOn,
    reason: data.reason,
    before: plan,
    changedBy: actor.id,
  });
  await audit.log(tx, {
    actorId: actor.id,
    action: "loan.restructure",
    entityType: "loans",
    entityId: loan.id,
    before: { installments: stale.length, remainingPaise: remaining },
    after: {
      installments: data.installments,
      firstDueOn: data.firstDueOn,
      remainingPaise: remaining,
      reason: data.reason,
    },
    ip: input.ip,
  });
  await notify(tx, {
    memberId: loan.memberId,
    type: "loan_restructured",
    params: { amountPaise: remaining, count: data.installments, first: dmy(data.firstDueOn) },
    link: loanLink(loan.id),
  });
  return scheduleOf(tx, loan.id);
}
