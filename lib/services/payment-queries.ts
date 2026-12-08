import { and, asc, desc, eq, isNull, lt, lte, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { addMonths, currentPeriod, MAX_ADVANCE_MONTHS, monthKey } from "@/lib/dates";
import type { Db, Tx } from "@/lib/db/client";
import { auditLog, dues, members, paymentAllocations, payments } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import type { OpenDue } from "@/lib/services/allocation";
import { ensureDues, istDate, type Viewer } from "@/lib/services/dues";
import { feesForDues } from "@/lib/services/late-fees";
import { paidByDue } from "@/lib/services/members";

/** What the list chips mean. `awaiting` is pending verification; `disputed` is the member's flag. */
export const PAYMENT_FILTERS = ["awaiting", "verified", "rejected", "disputed"] as const;
export type PaymentFilter = (typeof PAYMENT_FILTERS)[number];

export interface PaymentListItem {
  id: string;
  memberId: string;
  memberName: string;
  amountPaise: number;
  method: string;
  paidOn: string;
  status: string;
  memberResponse: string;
  receiptNo: string | null;
  recordedAt: Date;
  batchId: string | null;
  /** Set on the row that a correction added to cancel another payment. */
  reversesPaymentId: string | null;
}

const isStaff = (viewer: Viewer) => viewer.role !== "member";

/**
 * Payments, newest recorded first. Staff see everyone's; a member sees only their own, whatever
 * member id they send. `before` pages back through older ones.
 */
export async function listPayments(
  db: Db | Tx,
  input: {
    viewer: Viewer;
    status?: PaymentFilter;
    /** YYYY-MM of the date paid. */
    period?: string;
    memberId?: string;
    method?: "cash" | "upi" | "bank";
    limit?: number;
    before?: Date;
  },
): Promise<{ items: PaymentListItem[]; nextBefore: string | null }> {
  const limit = Math.min(Math.max(input.limit ?? 30, 1), 50);
  const memberId = isStaff(input.viewer) ? input.memberId : input.viewer.id;
  const filters: (SQL | undefined)[] = [
    memberId ? eq(payments.memberId, memberId) : undefined,
    input.method ? eq(payments.method, input.method) : undefined,
    input.period ? sql`to_char(${payments.paidOn}, 'YYYY-MM') = ${input.period}` : undefined,
    input.before ? lt(payments.recordedAt, input.before) : undefined,
    input.status === "awaiting" ? eq(payments.status, "pending_verification") : undefined,
    input.status === "verified" ? eq(payments.status, "verified") : undefined,
    input.status === "rejected" ? eq(payments.status, "rejected") : undefined,
    input.status === "disputed" ? eq(payments.memberResponse, "disputed") : undefined,
  ].filter((f) => f !== undefined);

  const rows = await db
    .select({
      id: payments.id,
      memberId: payments.memberId,
      memberName: members.name,
      amountPaise: payments.amountPaise,
      method: payments.method,
      paidOn: payments.paidOn,
      status: payments.status,
      memberResponse: payments.memberResponse,
      receiptNo: payments.receiptNo,
      recordedAt: payments.recordedAt,
      batchId: payments.batchId,
      reversesPaymentId: payments.reversesPaymentId,
    })
    .from(payments)
    .innerJoin(members, eq(members.id, payments.memberId))
    .where(filters.length > 0 ? and(...filters) : undefined)
    .orderBy(desc(payments.recordedAt), desc(payments.id))
    .limit(limit + 1);

  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  return {
    items,
    nextBefore: rows.length > limit && last ? last.recordedAt.toISOString() : null,
  };
}

export interface PaymentDetail {
  id: string;
  memberId: string;
  memberName: string;
  amountPaise: number;
  method: string;
  reference: string | null;
  paidOn: string;
  status: string;
  memberResponse: string;
  disputeNote: string | null;
  /** When the member disputed it, from the audit log. */
  disputedAt: Date | null;
  /** Why it was rejected, from the audit log. */
  rejectReason: string | null;
  /** A dispute that was looked into and closed, from the audit log. */
  disputeCleared: { at: Date; by: string; note: string } | null;
  receiptNo: string | null;
  recordedAt: Date;
  recordedBy: { id: string; name: string; role: string };
  verifiedAt: Date | null;
  verifiedVia: string | null;
  verifiedBy: { id: string; name: string } | null;
  /** Set on the row that a correction added to cancel another payment. */
  reversesPaymentId: string | null;
  /** The payment this one was entered to replace (the Chairman edited it), and the one that replaced this. */
  replacesPaymentId: string | null;
  replacedById: string | null;
  /** When a correction reversed this payment, and who approved it, from the audit log. */
  reversed: { at: Date; by: string } | null;
  /** The months it was applied to; empty until the payment is verified, and once reversed. */
  allocations: { period: string; kind: string; amountPaise: number }[];
  /** What the screen needs to choose its buttons. */
  viewer: {
    isOwnPayment: boolean;
    isRecorder: boolean;
    canDecide: boolean;
  };
}

/**
 * One payment for the detail screen and the receipt. A member may open only their own; anything
 * else is "not found", the same as a payment that does not exist, so ids reveal nothing.
 */
export async function getPaymentDetail(
  db: Db | Tx,
  viewer: Viewer,
  paymentId: string,
): Promise<PaymentDetail> {
  const recorder = alias(members, "recorder");
  const verifier = alias(members, "verifier");
  const [row] = await db
    .select({
      p: payments,
      memberName: members.name,
      recorderName: recorder.name,
      recorderRole: recorder.role,
      verifierName: verifier.name,
    })
    .from(payments)
    .innerJoin(members, eq(members.id, payments.memberId))
    .innerJoin(recorder, eq(recorder.id, payments.recordedBy))
    .leftJoin(verifier, eq(verifier.id, payments.verifiedBy))
    .where(eq(payments.id, paymentId))
    .limit(1);
  if (!row || (!isStaff(viewer) && row.p.memberId !== viewer.id)) {
    throw new AppError("not_found", "That payment does not exist.");
  }
  const p = row.p;

  const allocations = await db
    .select({
      period: dues.period,
      kind: paymentAllocations.kind,
      amountPaise: paymentAllocations.amountPaise,
    })
    .from(paymentAllocations)
    .innerJoin(dues, eq(dues.id, paymentAllocations.dueId))
    .where(and(eq(paymentAllocations.paymentId, p.id), isNull(paymentAllocations.reversedAt)))
    .orderBy(asc(dues.period));

  /** The newest audit row of one action on this payment, with who did it. */
  const lastEntry = async (action: string) => {
    const [entry] = await db
      .select({ at: auditLog.at, after: auditLog.after, by: members.name })
      .from(auditLog)
      .leftJoin(members, eq(members.id, auditLog.actorId))
      .where(
        and(
          eq(auditLog.entityType, "payments"),
          eq(auditLog.entityId, p.id),
          eq(auditLog.action, action),
        ),
      )
      .orderBy(desc(auditLog.at))
      .limit(1);
    return entry;
  };
  const textIn = (value: unknown, key: string) => {
    const found = (value as Record<string, unknown> | null | undefined)?.[key];
    return typeof found === "string" ? found : null;
  };

  const disputedAt =
    p.memberResponse === "disputed" ? ((await lastEntry("payment.dispute"))?.at ?? null) : null;
  const rejectReason =
    p.status === "rejected" ? textIn((await lastEntry("payment.reject"))?.after, "reason") : null;
  const cleared =
    p.memberResponse === "disputed" ? undefined : await lastEntry("payment.clear_dispute");

  const reversed = p.status === "reversed" ? await lastEntry("payment.reverse") : undefined;

  const [replacement] = await db
    .select({ id: payments.id })
    .from(payments)
    .where(eq(payments.replacesPaymentId, p.id))
    .limit(1);

  return {
    reversesPaymentId: p.reversesPaymentId,
    replacesPaymentId: p.replacesPaymentId,
    replacedById: replacement?.id ?? null,
    reversed: reversed ? { at: reversed.at, by: reversed.by ?? "" } : null,
    id: p.id,
    memberId: p.memberId,
    memberName: row.memberName,
    amountPaise: p.amountPaise,
    method: p.method,
    reference: p.reference,
    paidOn: p.paidOn,
    status: p.status,
    memberResponse: p.memberResponse,
    disputeNote: p.disputeNote,
    disputedAt,
    rejectReason,
    disputeCleared: cleared
      ? { at: cleared.at, by: cleared.by ?? "", note: textIn(cleared.after, "note") ?? "" }
      : null,
    receiptNo: p.receiptNo,
    recordedAt: p.recordedAt,
    recordedBy: { id: p.recordedBy, name: row.recorderName, role: row.recorderRole },
    verifiedAt: p.verifiedAt,
    verifiedVia: p.verifiedVia,
    verifiedBy:
      p.verifiedBy && row.verifierName ? { id: p.verifiedBy, name: row.verifierName } : null,
    allocations,
    viewer: {
      isOwnPayment: p.memberId === viewer.id,
      isRecorder: p.recordedBy === viewer.id,
      canDecide: viewer.role === "chairman" || viewer.role === "vice_chairman",
    },
  };
}

export interface PayableMember {
  id: string;
  name: string;
  /** What is still owed, oldest first: the current month and 3 ahead, plus any older arrears. */
  open: OpenDue[];
}

/**
 * Every active member with their open dues, for the record-payment screen (the amount prefill and
 * the "applied to" preview). Missing dues for the current month and 3 ahead are created first.
 */
export async function payableMembers(db: Db | Tx, now: Date): Promise<PayableMember[]> {
  const here = currentPeriod(now);
  for (let i = 0; i <= MAX_ADVANCE_MONTHS; i++) {
    await ensureDues(db, monthKey(addMonths(here, i)), { now });
  }
  const last = monthKey(addMonths(here, MAX_ADVANCE_MONTHS));
  const people = await db
    .select({ id: members.id, name: members.name })
    .from(members)
    .where(eq(members.status, "active"))
    .orderBy(asc(members.name));
  const rows = await db
    .select({
      id: dues.id,
      memberId: dues.memberId,
      period: dues.period,
      amountDuePaise: dues.amountDuePaise,
      dueDate: dues.dueDate,
    })
    .from(dues)
    .where(lte(dues.period, last))
    .orderBy(asc(dues.period));
  const paid = await paidByDue(
    db,
    rows.map((r) => r.id),
  );
  const fees = await feesForDues(db, rows, istDate(now));
  const byMember = new Map<string, OpenDue[]>();
  for (const r of rows) {
    const outstandingPaise = Math.max(0, r.amountDuePaise - (paid.get(r.id) ?? 0));
    const fee = fees.get(r.id)?.outstandingPaise ?? 0;
    if (outstandingPaise === 0 && fee === 0) continue;
    const list = byMember.get(r.memberId) ?? [];
    if (outstandingPaise > 0) list.push({ dueId: r.id, period: r.period, outstandingPaise });
    // A late fee is its own line, paid in the same payment.
    if (fee > 0)
      list.push({ dueId: r.id, kind: "late_fee", period: r.period, outstandingPaise: fee });
    byMember.set(r.memberId, list);
  }
  return people.map((p) => ({ id: p.id, name: p.name, open: byMember.get(p.id) ?? [] }));
}

/** A member's own pending payments that they can still confirm in one go (disputed ones apart). */
export async function ownConfirmable(db: Db | Tx, memberId: string) {
  return db
    .select({
      id: payments.id,
      amountPaise: payments.amountPaise,
      method: payments.method,
      paidOn: payments.paidOn,
    })
    .from(payments)
    .where(
      and(
        eq(payments.memberId, memberId),
        eq(payments.status, "pending_verification"),
        eq(payments.memberResponse, "none"),
      ),
    )
    .orderBy(desc(payments.recordedAt))
    .limit(MAX_PENDING_IDS);
}

/** The ids of a member's own payments that are waiting for them (newest first, at most 50). */
export async function listPendingIdsOf(db: Db | Tx, memberId: string): Promise<string[]> {
  const rows = await db
    .select({ id: payments.id })
    .from(payments)
    .where(
      and(
        eq(payments.memberId, memberId),
        eq(payments.status, "pending_verification"),
        // "Confirm all" never confirms an entry the member has said is wrong.
        eq(payments.memberResponse, "none"),
      ),
    )
    .orderBy(desc(payments.recordedAt))
    .limit(MAX_PENDING_IDS);
  return rows.map((r) => r.id);
}

const MAX_PENDING_IDS = 50;
