import { and, eq, inArray } from "drizzle-orm";
import type { Role } from "@/lib/auth/roles";
import type { Tx } from "@/lib/db/client";
import { members, payments } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { allocatePayment, type Allocation } from "@/lib/services/allocation";
import { audit } from "@/lib/services/audit";
import { notify } from "@/lib/services/notifications";
import {
  lockMemberPayments,
  openDuesFor,
  postPayment,
  type PaymentRow,
} from "@/lib/services/payments";
import { nextReceiptNo } from "@/lib/services/receipts";
import { getSettings } from "@/lib/services/settings";

/**
 * What happens to a recorded payment: the member confirms it, Owner or President verifies or
 * rejects it, the member disputes it (AT-06, AT-07). Every step runs in the caller's
 * transaction, and the payment row is locked first, so two calls at the same moment cannot
 * both succeed: the second finds the new status and gets 409.
 */

export interface Actor {
  id: string;
  role: Role;
}

interface Base {
  paymentId: string;
  actor: Actor;
  now?: Date;
  ip?: string | null;
}

/** Lock the payment (member first, to keep one order everywhere) and return it fresh. */
async function lockPayment(tx: Tx, paymentId: string): Promise<PaymentRow> {
  const [peek] = await tx
    .select({ memberId: payments.memberId })
    .from(payments)
    .where(eq(payments.id, paymentId))
    .limit(1);
  if (!peek) throw new AppError("not_found", "That payment does not exist.");
  await lockMemberPayments(tx, peek.memberId);
  const [row] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for("update");
  return row!;
}

const pendingOnly = (p: PaymentRow) => {
  if (p.status !== "pending_verification") {
    throw new AppError("wrong_state", "This payment is no longer waiting for a decision.");
  }
};

const unique = (ids: (string | null)[], except: string) => [
  ...new Set(ids.filter((id): id is string => !!id && id !== except)),
];

const link = (p: PaymentRow) => `/payments/${p.id}`;

/** The member's name, kept in the notification so it reads right without another lookup. */
async function nameOf(tx: Tx, memberId: string): Promise<string> {
  const [row] = await tx
    .select({ name: members.name })
    .from(members)
    .where(eq(members.id, memberId));
  return row?.name ?? "";
}

/**
 * Turn a pending payment into a verified one: receipt number, allocations (the recorder's plan if
 * it still fits, otherwise oldest first) and the `in` cash entry, all together.
 */
async function verify(
  tx: Tx,
  p: PaymentRow,
  by: { actorId: string; via: "member" | "staff"; now: Date; ip?: string | null },
): Promise<{ payment: PaymentRow; allocations: Allocation[] }> {
  const open = await openDuesFor(tx, p.memberId, by.now);
  const plan = (p.plannedAllocations as Allocation[] | null) ?? undefined;
  let allocations: Allocation[];
  try {
    allocations = allocatePayment({
      amountPaise: p.amountPaise,
      openDues: open,
      explicit: plan,
      now: by.now,
    });
  } catch (error) {
    // The plan no longer fits (another payment filled that month). Fall back to oldest first.
    if (!plan || !(error instanceof AppError)) throw error;
    allocations = allocatePayment({ amountPaise: p.amountPaise, openDues: open, now: by.now });
  }

  const receiptNo = await nextReceiptNo(tx, by.now);
  const [updated] = await tx
    .update(payments)
    .set({
      status: "verified",
      verifiedBy: by.actorId,
      verifiedAt: by.now,
      verifiedVia: by.via,
      receiptNo,
      ...(by.via === "member" ? { memberResponse: "confirmed" } : {}),
    })
    .where(eq(payments.id, p.id))
    .returning();
  await postPayment(tx, updated!, allocations, by.actorId);
  await audit.log(tx, {
    actorId: by.actorId,
    action: by.via === "member" ? "payment.confirm" : "payment.verify",
    entityType: "payments",
    entityId: p.id,
    before: { status: p.status },
    after: { status: "verified", verifiedVia: by.via, receiptNo, allocations },
    ip: by.ip,
  });
  return { payment: updated!, allocations };
}

/** The member confirms their own pending payment. Tells the recorder. */
export async function confirmPayment(tx: Tx, input: Base) {
  const now = input.now ?? new Date();
  const p = await lockPayment(tx, input.paymentId);
  if (p.memberId !== input.actor.id) {
    throw new AppError("forbidden", "You can only confirm your own payments.");
  }
  pendingOnly(p);
  const result = await verify(tx, p, { actorId: input.actor.id, via: "member", now, ip: input.ip });
  const memberName = await nameOf(tx, p.memberId);
  await notify(
    tx,
    unique([p.recordedBy], input.actor.id).map((memberId) => ({
      memberId,
      type: "payment_confirmed",
      params: {
        amountPaise: p.amountPaise,
        receiptNo: result.payment.receiptNo,
        memberName,
      },
      link: link(p),
    })),
  );
  return result;
}

/**
 * Owner or President verifies a pending payment. While member confirmation is ON, nobody
 * verifies the entry they recorded themselves (ROLE-04). Tells the member and the recorder.
 */
export async function verifyPayment(tx: Tx, input: Base) {
  const now = input.now ?? new Date();
  requireDecider(input.actor);
  const p = await lockPayment(tx, input.paymentId);
  pendingOnly(p);
  const settings = await getSettings(tx);
  if (settings.requireMemberConfirmation && p.recordedBy === input.actor.id) {
    throw new AppError("self_approval", "You cannot verify a payment you recorded yourself.");
  }
  const result = await verify(tx, p, { actorId: input.actor.id, via: "staff", now, ip: input.ip });
  const memberName = await nameOf(tx, p.memberId);
  await notify(
    tx,
    unique([p.memberId, p.recordedBy], input.actor.id).map((memberId) => ({
      memberId,
      type: "payment_verified",
      params: {
        amountPaise: p.amountPaise,
        receiptNo: result.payment.receiptNo,
        memberName,
      },
      link: link(p),
    })),
  );
  return result;
}

/** Owner or President rejects a pending payment, with a reason. Nothing else changes. */
export async function rejectPayment(tx: Tx, input: Base & { reason: string }) {
  const now = input.now ?? new Date();
  requireDecider(input.actor);
  const p = await lockPayment(tx, input.paymentId);
  pendingOnly(p);
  const [updated] = await tx
    .update(payments)
    .set({ status: "rejected", verifiedBy: input.actor.id, verifiedAt: now })
    .where(eq(payments.id, p.id))
    .returning();
  await audit.log(tx, {
    actorId: input.actor.id,
    action: "payment.reject",
    entityType: "payments",
    entityId: p.id,
    before: { status: p.status },
    after: { status: "rejected", reason: input.reason },
    ip: input.ip,
  });
  const memberName = await nameOf(tx, p.memberId);
  await notify(
    tx,
    unique([p.memberId, p.recordedBy], input.actor.id).map((memberId) => ({
      memberId,
      type: "payment_rejected",
      params: { amountPaise: p.amountPaise, reason: input.reason, memberName },
      link: link(p),
    })),
  );
  return { payment: updated! };
}

/**
 * The member says a payment is wrong: pending or verified. A verified one stays counted but is
 * flagged. Tells the Owner, the President and the recorder.
 */
export async function disputePayment(tx: Tx, input: Base & { note: string }) {
  const p = await lockPayment(tx, input.paymentId);
  if (p.memberId !== input.actor.id) {
    throw new AppError("forbidden", "You can only dispute your own payments.");
  }
  if (p.status !== "pending_verification" && p.status !== "verified") {
    throw new AppError("wrong_state", "This payment can no longer be disputed.");
  }
  if (p.memberResponse === "disputed") {
    throw new AppError("wrong_state", "This payment is already disputed.");
  }
  const [updated] = await tx
    .update(payments)
    .set({ memberResponse: "disputed", disputeNote: input.note })
    .where(eq(payments.id, p.id))
    .returning();
  await audit.log(tx, {
    actorId: input.actor.id,
    action: "payment.dispute",
    entityType: "payments",
    entityId: p.id,
    before: { memberResponse: p.memberResponse },
    after: { memberResponse: "disputed", note: input.note },
    ip: input.ip,
  });
  const memberName = await nameOf(tx, p.memberId);
  const deciders = await tx
    .select({ id: members.id })
    .from(members)
    .where(and(inArray(members.role, ["owner", "president"]), eq(members.status, "active")));
  await notify(
    tx,
    unique([...deciders.map((d) => d.id), p.recordedBy], input.actor.id).map((memberId) => ({
      memberId,
      type: "payment_disputed",
      params: { amountPaise: p.amountPaise, memberName, status: p.status },
      link: link(p),
    })),
  );
  return { payment: updated! };
}

/**
 * Owner or President closes a dispute on a verified payment that turned out to be right. The
 * payment stays as it was (it never stopped counting); the member is told why. A wrong payment
 * is not cleared but corrected. While confirmation is ON the recorder cannot clear it (ROLE-04).
 */
export async function clearDispute(tx: Tx, input: Base & { note: string }) {
  requireDecider(input.actor);
  const p = await lockPayment(tx, input.paymentId);
  if (p.status !== "verified" || p.memberResponse !== "disputed") {
    throw new AppError("wrong_state", "This payment has no dispute to clear.");
  }
  const settings = await getSettings(tx);
  if (settings.requireMemberConfirmation && p.recordedBy === input.actor.id) {
    throw new AppError("self_approval", "You cannot clear a dispute on a payment you recorded.");
  }
  const memberResponse = p.verifiedVia === "member" ? "confirmed" : "none";
  const [updated] = await tx
    .update(payments)
    .set({ memberResponse, disputeNote: null })
    .where(eq(payments.id, p.id))
    .returning();
  await audit.log(tx, {
    actorId: input.actor.id,
    action: "payment.clear_dispute",
    entityType: "payments",
    entityId: p.id,
    before: { memberResponse: p.memberResponse, disputeNote: p.disputeNote },
    after: { memberResponse, note: input.note },
    ip: input.ip,
  });
  const memberName = await nameOf(tx, p.memberId);
  await notify(
    tx,
    unique([p.memberId, p.recordedBy], input.actor.id).map((memberId) => ({
      memberId,
      type: "payment_dispute_cleared",
      params: { amountPaise: p.amountPaise, reason: input.note, memberName },
      link: link(p),
    })),
  );
  return { payment: updated! };
}

function requireDecider(actor: Actor): void {
  if (actor.role !== "owner" && actor.role !== "president") {
    throw new AppError("forbidden", "Only the Owner or President can do this.");
  }
}
