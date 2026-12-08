import { eq } from "drizzle-orm";
import type { Tx } from "@/lib/db/client";
import { members, payments } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";
import { reverseRecord } from "@/lib/services/corrections";
import { istDate, type Viewer } from "@/lib/services/dues";
import { notify } from "@/lib/services/notifications";
import { lockMemberPayments, recordPayment, type PaymentRow } from "@/lib/services/payments";
import { requireDecider } from "@/lib/services/posted-money";
import type { AmendPaymentInput, DeletePaymentInput } from "@/lib/validation/payment-amend.schema";
import type { RecordPaymentInput } from "@/lib/validation/payment.schema";

/** The payment to change: confirmed, not itself a reversal, locked for this member. */
async function liveOnly(tx: Tx, paymentId: string): Promise<PaymentRow> {
  const [peek] = await tx.select().from(payments).where(eq(payments.id, paymentId));
  if (!peek) throw new AppError("not_found", "That payment does not exist.");
  await lockMemberPayments(tx, peek.memberId);
  const [row] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for("update");
  if (!row || row.status !== "verified" || row.reversesPaymentId) {
    throw new AppError(
      "wrong_state",
      "Only a confirmed payment can be edited or deleted. Reject a waiting one instead.",
    );
  }
  return row;
}

/**
 * Edit or adjust a payment: the old one is reversed (its row and its money stay in the history)
 * and a new one is entered in its place, linked to it. Chairman and Vice Chairman only.
 */
export async function amendPayment(
  tx: Tx,
  input: {
    actor: Viewer;
    paymentId: string;
    data: AmendPaymentInput;
    now?: Date;
    ip?: string | null;
  },
): Promise<{ replaced: PaymentRow; payment: PaymentRow }> {
  const now = input.now ?? new Date();
  const { actor, data } = input;
  requireDecider(actor);
  const old = await liveOnly(tx, input.paymentId);
  const next = {
    memberId: old.memberId,
    amountPaise: data.amountPaise ?? old.amountPaise,
    method: data.method ?? old.method,
    reference: data.reference === undefined ? old.reference : data.reference,
    paidOn: data.paidOn ?? old.paidOn,
  } as RecordPaymentInput;
  if (next.method !== "cash" && !next.reference) {
    throw new AppError("invalid_input", "Enter the UPI or bank reference.", { field: "reference" });
  }
  if (next.method === "cash") next.reference = null;

  await reverseRecord(tx, { type: "payment", id: old.id, actorId: actor.id, now, ip: input.ip });
  const { payment } = await recordPayment(tx, {
    actorId: actor.id,
    data: next,
    now,
    ip: input.ip,
    replaces: old.id,
  });
  await audit.log(tx, {
    actorId: actor.id,
    action: "payment.amend",
    entityType: "payments",
    entityId: old.id,
    before: {
      amountPaise: old.amountPaise,
      method: old.method,
      reference: old.reference,
      paidOn: old.paidOn,
    },
    after: {
      replacedBy: payment.id,
      amountPaise: next.amountPaise,
      method: next.method,
      reference: next.reference,
      paidOn: next.paidOn,
      reason: data.reason,
    },
    ip: input.ip,
  });
  await notify(
    tx,
    [old.memberId]
      .filter((id) => id !== actor.id)
      .map((memberId) => ({
        memberId,
        type: "payment_edited",
        params: { amountPaise: next.amountPaise, reason: data.reason },
        link: `/payments/${payment.id}`,
      })),
  );
  const [replaced] = await tx.select().from(payments).where(eq(payments.id, old.id));
  return { replaced: replaced!, payment };
}

/**
 * Delete a payment: it is reversed, so it drops out of every total, and stays in the history
 * with the reason. Nothing is removed. Chairman and Vice Chairman only.
 */
export async function deletePayment(
  tx: Tx,
  input: {
    actor: Viewer;
    paymentId: string;
    data: DeletePaymentInput;
    now?: Date;
    ip?: string | null;
  },
): Promise<PaymentRow> {
  const now = input.now ?? new Date();
  const { actor, data } = input;
  requireDecider(actor);
  const old = await liveOnly(tx, input.paymentId);
  await reverseRecord(tx, { type: "payment", id: old.id, actorId: actor.id, now, ip: input.ip });
  await audit.log(tx, {
    actorId: actor.id,
    action: "payment.delete",
    entityType: "payments",
    entityId: old.id,
    before: { status: "verified", amountPaise: old.amountPaise, paidOn: old.paidOn },
    after: { status: "reversed", deletedOn: istDate(now), reason: data.reason },
    ip: input.ip,
  });
  const [member] = await tx
    .select({ id: members.id })
    .from(members)
    .where(eq(members.id, old.memberId));
  await notify(
    tx,
    [member!.id]
      .filter((id) => id !== actor.id)
      .map((memberId) => ({
        memberId,
        type: "payment_deleted",
        params: { amountPaise: old.amountPaise, reason: data.reason },
        link: `/payments/${old.id}`,
      })),
  );
  const [after] = await tx.select().from(payments).where(eq(payments.id, old.id));
  return after!;
}
