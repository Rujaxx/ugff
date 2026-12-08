import { and, eq, lte, ne, sql } from "drizzle-orm";
import { addMonths, currentPeriod, MAX_ADVANCE_MONTHS, monthKey } from "@/lib/dates";
import type { Tx } from "@/lib/db/client";
import { dues, members, paymentAllocations, payments } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { allocatePayment, type Allocation, type OpenDue } from "@/lib/services/allocation";
import { audit } from "@/lib/services/audit";
import { ensureDues, istDate } from "@/lib/services/dues";
import { feesForDues } from "@/lib/services/late-fees";
import { paidByDue } from "@/lib/services/members";
import { notify } from "@/lib/services/notifications";
import { accountFor, postCash } from "@/lib/services/posted-money";
import { nextReceiptNo } from "@/lib/services/receipts";
import { violatedConstraint } from "@/lib/services/setup-chairman";
import { getSettings } from "@/lib/services/settings";
import type { RecordPaymentInput } from "@/lib/validation/payment.schema";

export type PaymentRow = typeof payments.$inferSelect;

/**
 * One payment decision per member at a time. Without it, two payments for the same member could
 * be verified at the same moment and both use the same open dues (the database would refuse the
 * second at commit with an unfriendly error).
 */
export async function lockMemberPayments(tx: Tx, memberId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"ugff.payments:" + memberId}))`);
}

/**
 * The member's dues with what is still owed (amount due minus VERIFIED payments), for the
 * current month and up to MAX_ADVANCE_MONTHS ahead, creating any that are missing. Older months
 * are included, so unpaid arrears are cleared first.
 */
export async function openDuesFor(tx: Tx, memberId: string, now: Date): Promise<OpenDue[]> {
  const here = currentPeriod(now);
  for (let i = 0; i <= MAX_ADVANCE_MONTHS; i++) {
    await ensureDues(tx, monthKey(addMonths(here, i)), { now });
  }
  const last = monthKey(addMonths(here, MAX_ADVANCE_MONTHS));
  const rows = await tx
    .select({
      id: dues.id,
      period: dues.period,
      amountDuePaise: dues.amountDuePaise,
      dueDate: dues.dueDate,
    })
    .from(dues)
    .where(and(eq(dues.memberId, memberId), lte(dues.period, last)));
  const paid = await paidByDue(
    tx,
    rows.map((r) => r.id),
  );
  const fees = await feesForDues(
    tx,
    rows.map((r) => ({ id: r.id, dueDate: r.dueDate, amountDuePaise: r.amountDuePaise })),
    istDate(now),
  );
  const open: OpenDue[] = rows
    .map((r) => ({
      dueId: r.id,
      period: r.period,
      outstandingPaise: Math.max(0, r.amountDuePaise - (paid.get(r.id) ?? 0)),
    }))
    .filter((d) => d.outstandingPaise > 0);
  // A late fee is its own line, paid in the same payment flow.
  for (const r of rows) {
    const fee = fees.get(r.id);
    if (fee && fee.outstandingPaise > 0) {
      open.push({
        dueId: r.id,
        kind: "late_fee",
        period: r.period,
        outstandingPaise: fee.outstandingPaise,
      });
    }
  }
  return open;
}

/**
 * The money side of a verified payment: allocations to dues and the `in` cash entry. Called in
 * the same transaction that marks the payment verified (record with confirmation off, or
 * confirm/verify in T5.4), so a payment is never verified without them.
 */
export async function postPayment(
  tx: Tx,
  payment: Pick<PaymentRow, "id" | "memberId" | "amountPaise" | "method" | "paidOn" | "receiptNo">,
  allocations: Allocation[],
  actorId: string,
): Promise<void> {
  await tx
    .insert(paymentAllocations)
    .values(allocations.map((a) => ({ paymentId: payment.id, ...a })));
  await postCash(tx, {
    account: accountFor(payment.method),
    direction: "in",
    amountPaise: payment.amountPaise,
    category: "contribution",
    sourceType: "payment",
    sourceId: payment.id,
    entryDate: payment.paidOn,
    narration: `Contribution ${payment.receiptNo ?? ""}`.trim(),
    createdBy: actorId,
  });
}

/**
 * Record a payment (Cashier, Vice Chairman, Chairman). With member confirmation ON it is stored as
 * pending_verification and nothing else changes (AT-05): no receipt, no dues reduced, no cash
 * entry. With it OFF it is verified at once (`verified_via = 'auto'`) and the receipt number,
 * allocations and cash entry are written in the same transaction. The setting is read once, here,
 * so changing it later never touches existing rows. The member is told either way.
 */
export async function recordPayment(
  tx: Tx,
  input: {
    actorId: string;
    data: RecordPaymentInput;
    now?: Date;
    ip?: string | null;
    /** Set by a bulk action: every payment of the batch carries the same id. */
    batchId?: string;
    /** The Chairman's edit of a payment: this one is verified at once and linked to the old one. */
    replaces?: string;
  },
): Promise<{ payment: PaymentRow; allocations: Allocation[] }> {
  const now = input.now ?? new Date();
  const { data } = input;
  const reference = data.reference ?? null;

  if (data.paidOn > istDate(now)) {
    throw new AppError("invalid_input", "The payment date cannot be in the future.", {
      field: "paidOn",
    });
  }
  const [member] = await tx
    .select({ id: members.id, status: members.status, name: members.name })
    .from(members)
    .where(eq(members.id, data.memberId))
    .limit(1);
  if (!member)
    throw new AppError("not_found", "That member does not exist.", { field: "memberId" });
  if (member.status !== "active") {
    throw new AppError("wrong_state", "Payments can only be recorded for active members.", {
      field: "memberId",
    });
  }
  if (reference) {
    const [same] = await tx
      .select({ id: payments.id })
      .from(payments)
      .where(
        and(
          eq(payments.method, data.method),
          eq(payments.reference, reference),
          ne(payments.status, "reversed"),
        ),
      )
      .limit(1);
    if (same) throw duplicate();
  }

  const settings = await getSettings(tx);
  await lockMemberPayments(tx, data.memberId);
  const open = await openDuesFor(tx, data.memberId, now);
  // Checked now in both modes, so a bad split or too much money is refused before anything is saved.
  const allocations = allocatePayment({
    amountPaise: data.amountPaise,
    openDues: open,
    explicit: data.allocations,
    now,
  });

  const auto = Boolean(input.replaces) || !settings.requireMemberConfirmation;
  const receiptNo = auto ? await nextReceiptNo(tx, now) : null;
  let payment: PaymentRow;
  try {
    [payment] = await tx
      .insert(payments)
      .values({
        memberId: data.memberId,
        amountPaise: data.amountPaise,
        method: data.method,
        reference,
        paidOn: data.paidOn,
        status: auto ? "verified" : "pending_verification",
        recordedBy: input.actorId,
        batchId: input.batchId ?? null,
        verifiedAt: auto ? now : null,
        verifiedBy: input.replaces ? input.actorId : null,
        verifiedVia: auto ? (input.replaces ? "staff" : "auto") : null,
        replacesPaymentId: input.replaces ?? null,
        receiptNo,
        plannedAllocations: !auto && data.allocations?.length ? data.allocations : null,
      })
      .returning();
  } catch (error) {
    if (violatedConstraint(error) === "payments_method_reference_key") throw duplicate();
    throw error;
  }

  if (auto) await postPayment(tx, payment!, allocations, input.actorId);

  await audit.log(tx, {
    actorId: input.actorId,
    action: "payment.record",
    entityType: "payments",
    entityId: payment!.id,
    after: {
      memberId: data.memberId,
      amountPaise: data.amountPaise,
      method: data.method,
      reference,
      paidOn: data.paidOn,
      status: payment!.status,
      verifiedVia: payment!.verifiedVia,
      receiptNo,
      batchId: input.batchId ?? null,
      allocations: auto ? allocations : null,
    },
    ip: input.ip,
  });
  await notify(tx, {
    memberId: data.memberId,
    type: auto ? "payment_verified" : "payment_recorded",
    params: {
      amountPaise: data.amountPaise,
      method: data.method,
      receiptNo,
      memberName: member.name,
    },
    link: `/payments/${payment!.id}`,
  });

  return { payment: payment!, allocations: auto ? allocations : [] };
}

function duplicate(): AppError {
  return new AppError(
    "duplicate_payment",
    "A payment with this method and reference already exists.",
    {
      field: "reference",
    },
  );
}
