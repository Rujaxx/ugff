import { eq } from "drizzle-orm";
import type { Tx } from "@/lib/db/client";
import { payments } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { allocatePayment, type Allocation } from "@/lib/services/allocation";
import {
  lockMemberPayments,
  openDuesFor,
  postPayment,
  type PaymentRow,
} from "@/lib/services/payments";
import { moneyFlow, type Actor, type MoneyKind } from "@/lib/services/posted-money";

/**
 * What happens to a recorded payment: the member confirms it, Chairman or Vice Chairman verifies or
 * rejects it, the member disputes it (AT-06, AT-07). The steps themselves are shared with loan
 * repayments (`posted-money.ts`); here is only what is special to a contribution payment.
 */

export type { Actor };

interface Base {
  paymentId: string;
  actor: Actor;
  now?: Date;
  ip?: string | null;
}

const paymentKind: MoneyKind<PaymentRow, Allocation[]> = {
  noun: "payment",
  entityType: "payments",
  link: (p) => `/payments/${p.id}`,

  /** Lock the member first, to keep one order everywhere, then the payment. */
  async lock(tx, paymentId) {
    const [peek] = await tx
      .select({ memberId: payments.memberId })
      .from(payments)
      .where(eq(payments.id, paymentId))
      .limit(1);
    if (!peek) throw new AppError("not_found", "That payment does not exist.");
    await lockMemberPayments(tx, peek.memberId);
    const [row] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for("update");
    return { row: row!, memberId: peek.memberId };
  },

  async update(tx, id, change) {
    const [row] = await tx.update(payments).set(change).where(eq(payments.id, id)).returning();
    return row!;
  },

  /** The recorder's plan if it still fits, otherwise oldest first. */
  async prepare(tx, p, memberId, now) {
    const open = await openDuesFor(tx, memberId, now);
    const plan = (p.plannedAllocations as Allocation[] | null) ?? undefined;
    try {
      return allocatePayment({ amountPaise: p.amountPaise, openDues: open, explicit: plan, now });
    } catch (error) {
      // The plan no longer fits (another payment filled that month). Fall back to oldest first.
      if (!plan || !(error instanceof AppError)) throw error;
      return allocatePayment({ amountPaise: p.amountPaise, openDues: open, now });
    }
  },

  async post(tx, p, allocations, by) {
    await postPayment(tx, p, allocations, by.actorId);
    return { allocations };
  },
};

const flow = moneyFlow(paymentKind);

const step = <T extends Base>({ paymentId, ...rest }: T) => ({ ...rest, id: paymentId });

/** The member confirms their own pending payment. Tells the recorder. */
export async function confirmPayment(tx: Tx, input: Base) {
  const { row, plan } = await flow.confirm(tx, step(input));
  return { payment: row, allocations: plan };
}

/** Chairman or Vice Chairman verifies a pending payment (not one they recorded, while confirmation is ON). */
export async function verifyPayment(tx: Tx, input: Base) {
  const { row, plan } = await flow.verify(tx, step(input));
  return { payment: row, allocations: plan };
}

/** Chairman or Vice Chairman rejects a pending payment, with a reason. */
export async function rejectPayment(tx: Tx, input: Base & { reason: string }) {
  const { row } = await flow.reject(tx, step(input));
  return { payment: row };
}

/** The member says a payment is wrong. */
export async function disputePayment(tx: Tx, input: Base & { note: string }) {
  const { row } = await flow.dispute(tx, step(input));
  return { payment: row };
}

/** Chairman or Vice Chairman closes a dispute on a verified payment that turned out to be right. */
export async function clearDispute(tx: Tx, input: Base & { note: string }) {
  const { row } = await flow.clearDispute(tx, step(input));
  return { payment: row };
}
