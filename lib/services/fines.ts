import { and, desc, eq, isNull } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db/client";
import { finePayments, fines, members } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";
import { lockFund } from "@/lib/services/cashbook";
import { istDate, type Viewer } from "@/lib/services/dues";
import { notify } from "@/lib/services/notifications";
import { assertPeriodOpen } from "@/lib/services/period-lock";
import { accountFor, postCash, requireDecider } from "@/lib/services/posted-money";
import { nextReceiptNo } from "@/lib/services/receipts";
import type { FineCreateInput, FinePayInput, FineWaiveInput } from "@/lib/validation/fine.schema";

export type FineRow = typeof fines.$inferSelect;
export const fineLink = (id: string) => `/fines/${id}`;

type Ctx = { actor: Viewer; now?: Date; ip?: string | null };

const isLeader = (v: Viewer) => v.role === "chairman" || v.role === "vice_chairman";

async function lockFine(tx: Tx, id: string): Promise<FineRow> {
  const [row] = await tx.select().from(fines).where(eq(fines.id, id)).for("update");
  if (!row) throw new AppError("not_found", "That fine does not exist.");
  return row;
}

/** Fine a member. The Chairman or Vice Chairman; the member is told. */
export async function createFine(tx: Tx, input: Ctx & { data: FineCreateInput }): Promise<FineRow> {
  const { actor, data } = input;
  requireDecider(actor);
  const [member] = await tx
    .select({ id: members.id, status: members.status })
    .from(members)
    .where(eq(members.id, data.memberId));
  if (!member) throw new AppError("not_found", "That member does not exist.");
  if (member.status !== "active") {
    throw new AppError("wrong_state", "Only an active member can be fined.");
  }
  const [row] = await tx
    .insert(fines)
    .values({
      memberId: data.memberId,
      reason: data.reason,
      amountPaise: data.amountPaise,
      dueOn: data.dueOn,
      createdBy: actor.id,
    })
    .returning();
  await audit.log(tx, {
    actorId: actor.id,
    action: "fine.create",
    entityType: "fines",
    entityId: row!.id,
    after: {
      memberId: data.memberId,
      reason: data.reason,
      amountPaise: data.amountPaise,
      dueOn: data.dueOn,
    },
    ip: input.ip,
  });
  if (data.memberId !== actor.id) {
    await notify(tx, {
      memberId: data.memberId,
      type: "fine_created",
      params: { amountPaise: data.amountPaise, reason: data.reason },
      link: fineLink(row!.id),
    });
  }
  return row!;
}

/**
 * Record the payment of a fine, in full: a receipt number and one cash `in` entry (category
 * fine). The Cashier, Chairman or Vice Chairman. A paid fine is only put right by a correction.
 */
export async function payFine(
  tx: Tx,
  input: Ctx & { fineId: string; data: FinePayInput },
): Promise<{ fine: FineRow; paymentId: string; receiptNo: string }> {
  const { actor, data } = input;
  if (actor.role === "member") {
    throw new AppError("forbidden", "Only the Cashier, Chairman or Vice Chairman can do this.");
  }
  const now = input.now ?? new Date();
  if (data.paidOn > istDate(now)) {
    throw new AppError("invalid_input", "The date cannot be in the future.", { field: "paidOn" });
  }
  if (data.method !== "cash" && !data.reference) {
    throw new AppError("invalid_input", "Enter the UPI or bank reference.", { field: "reference" });
  }
  await lockFund(tx);
  await assertPeriodOpen(tx, data.paidOn);
  const fine = await lockFine(tx, input.fineId);
  if (fine.status !== "unpaid") {
    throw new AppError("wrong_state", "That fine is already settled.");
  }
  const receiptNo = await nextReceiptNo(tx, now);
  const paymentId = crypto.randomUUID();
  const entryId = await postCash(tx, {
    account: accountFor(data.method),
    direction: "in",
    amountPaise: fine.amountPaise,
    category: "fine",
    sourceType: "fine_payment",
    sourceId: paymentId,
    entryDate: data.paidOn,
    narration: `Fine: ${fine.reason}`,
    createdBy: actor.id,
  });
  await tx.insert(finePayments).values({
    id: paymentId,
    fineId: fine.id,
    amountPaise: fine.amountPaise,
    method: data.method,
    reference: data.method === "cash" ? null : (data.reference ?? null),
    paidOn: data.paidOn,
    receiptNo,
    recordedBy: actor.id,
    cashEntryId: entryId,
  });
  const [after] = await tx
    .update(fines)
    .set({ status: "paid" })
    .where(eq(fines.id, fine.id))
    .returning();
  await audit.log(tx, {
    actorId: actor.id,
    action: "fine.pay",
    entityType: "fines",
    entityId: fine.id,
    before: { status: "unpaid" },
    after: { status: "paid", receiptNo, method: data.method, paidOn: data.paidOn },
    ip: input.ip,
  });
  if (fine.memberId !== actor.id) {
    await notify(tx, {
      memberId: fine.memberId,
      type: "fine_paid",
      params: { amountPaise: fine.amountPaise, receiptNo },
      link: fineLink(fine.id),
    });
  }
  return { fine: after!, paymentId, receiptNo };
}

/** Waive an unpaid fine, with a reason. The Chairman; a Vice Chairman's waiver is held. */
export async function waiveFine(
  tx: Tx,
  input: Ctx & { fineId: string; data: FineWaiveInput },
): Promise<FineRow> {
  const { actor, data } = input;
  requireDecider(actor);
  const now = input.now ?? new Date();
  const fine = await lockFine(tx, input.fineId);
  if (fine.status !== "unpaid") {
    throw new AppError("wrong_state", "Only an unpaid fine can be waived.");
  }
  const [after] = await tx
    .update(fines)
    .set({ status: "waived", waivedBy: actor.id, waivedReason: data.reason, waivedAt: now })
    .where(eq(fines.id, fine.id))
    .returning();
  await audit.log(tx, {
    actorId: actor.id,
    action: "fine.waive",
    entityType: "fines",
    entityId: fine.id,
    before: { status: "unpaid" },
    after: { status: "waived", reason: data.reason, selfDecision: fine.createdBy === actor.id },
    ip: input.ip,
  });
  if (fine.memberId !== actor.id) {
    await notify(tx, {
      memberId: fine.memberId,
      type: "fine_waived",
      params: { amountPaise: fine.amountPaise },
      link: fineLink(fine.id),
    });
  }
  return after!;
}

export interface FineItem {
  id: string;
  memberId: string;
  memberName: string;
  reason: string;
  amountPaise: number;
  dueOn: string;
  status: "unpaid" | "paid" | "waived";
  overdue: boolean;
  createdAt: Date;
}

const toItem = (row: FineRow, memberName: string, today: string): FineItem => ({
  id: row.id,
  memberId: row.memberId,
  memberName,
  reason: row.reason,
  amountPaise: row.amountPaise,
  dueOn: row.dueOn,
  status: row.status as FineItem["status"],
  overdue: row.status === "unpaid" && today > row.dueOn,
  createdAt: row.createdAt,
});

/** Staff see every fine; a member only their own. Unpaid first, then newest. */
export async function listFines(
  db: Db | Tx,
  input: { viewer: Viewer; memberId?: string; now?: Date },
): Promise<FineItem[]> {
  const today = istDate(input.now ?? new Date());
  const scope = input.viewer.role === "member" ? input.viewer.id : input.memberId;
  const rows = await db
    .select({ f: fines, name: members.name })
    .from(fines)
    .innerJoin(members, eq(members.id, fines.memberId))
    .where(scope ? eq(fines.memberId, scope) : undefined)
    .orderBy(desc(fines.createdAt));
  const items = rows.map((r) => toItem(r.f, r.name, today));
  return [
    ...items.filter((i) => i.status === "unpaid"),
    ...items.filter((i) => i.status !== "unpaid"),
  ];
}

export interface FineDetail extends FineItem {
  createdByName: string;
  waived: { by: string; reason: string; at: Date } | null;
  payment: {
    id: string;
    receiptNo: string;
    method: string;
    reference: string | null;
    paidOn: string;
    recordedByName: string;
  } | null;
}

export async function getFine(
  db: Db | Tx,
  input: { viewer: Viewer; id: string; now?: Date },
): Promise<FineDetail> {
  const today = istDate(input.now ?? new Date());
  const [row] = await db
    .select({ f: fines, name: members.name })
    .from(fines)
    .innerJoin(members, eq(members.id, fines.memberId))
    .where(eq(fines.id, input.id));
  if (!row || (input.viewer.role === "member" && row.f.memberId !== input.viewer.id)) {
    throw new AppError("not_found", "That fine does not exist.");
  }
  const [creator] = await db
    .select({ name: members.name })
    .from(members)
    .where(eq(members.id, row.f.createdBy));
  const [waiver] = row.f.waivedBy
    ? await db.select({ name: members.name }).from(members).where(eq(members.id, row.f.waivedBy))
    : [];
  const [paid] = await db
    .select({ p: finePayments, by: members.name })
    .from(finePayments)
    .innerJoin(members, eq(members.id, finePayments.recordedBy))
    .where(and(eq(finePayments.fineId, row.f.id), isNull(finePayments.reversedAt)));
  return {
    ...toItem(row.f, row.name, today),
    createdByName: creator?.name ?? "",
    waived: row.f.waivedAt
      ? { by: waiver?.name ?? "", reason: row.f.waivedReason ?? "", at: row.f.waivedAt }
      : null,
    payment: paid
      ? {
          id: paid.p.id,
          receiptNo: paid.p.receiptNo,
          method: paid.p.method,
          reference: paid.p.reference,
          paidOn: paid.p.paidOn,
          recordedByName: paid.by,
        }
      : null,
  };
}

/** What a member still owes in unpaid fines, for their statement. */
export async function unpaidFinesTotal(db: Db | Tx, memberId: string): Promise<number> {
  const rows = await db
    .select({ amountPaise: fines.amountPaise })
    .from(fines)
    .where(and(eq(fines.memberId, memberId), eq(fines.status, "unpaid")));
  return rows.reduce((total, r) => total + r.amountPaise, 0);
}

export const mayPay = (v: Viewer) => v.role !== "member";
export const mayDecide = isLeader;
