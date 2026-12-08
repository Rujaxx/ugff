import { and, eq, inArray, or, sql } from "drizzle-orm";
import type { Role } from "@/lib/auth/roles";
import type { Tx } from "@/lib/db/client";
import { cashEntries, members } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";
import { assertPeriodOpen } from "@/lib/services/period-lock";
import { notify } from "@/lib/services/notifications";
import { nextReceiptNo } from "@/lib/services/receipts";
import { getSettings } from "@/lib/services/settings";

/**
 * What happens to money that someone says they handed over: a contribution payment or a loan
 * repayment. Both follow the same steps (AT-06, AT-07, AT-09): the member confirms it, Chairman or
 * Vice Chairman verifies or rejects it, the member disputes it. Every step runs in the caller's
 * transaction with the row locked, so two calls at the same moment cannot both succeed: the second
 * finds the new status and gets 409. Receipt number, cash entry, audit row and notifications are
 * written together with the change. What differs between the two is described by a `MoneyKind`.
 */

export interface Actor {
  id: string;
  role: Role;
}

/** Cash goes to the cash account; UPI and bank transfers go to the bank account. */
export const accountFor = (method: string): "cash" | "bank" =>
  method === "cash" ? "cash" : "bank";

/** Add one line to the cash book. Rows there are never changed or removed. */
export async function postCash(tx: Tx, entry: typeof cashEntries.$inferInsert): Promise<string> {
  await assertPeriodOpen(tx, entry.entryDate);
  const [row] = await tx.insert(cashEntries).values(entry).returning({ id: cashEntries.id });
  return row!.id;
}

export function requireDecider(actor: Actor): void {
  if (actor.role !== "chairman" && actor.role !== "vice_chairman") {
    throw new AppError("forbidden", "Only the Chairman or Vice Chairman can do this.");
  }
}

/** The member's name, kept in a notification so it reads right without another lookup. */
export async function nameOf(tx: Tx, memberId: string): Promise<string> {
  const [row] = await tx
    .select({ name: members.name })
    .from(members)
    .where(eq(members.id, memberId));
  return row?.name ?? "";
}

/** The active Chairman and Vice Chairman: who hears about things that need a decision. */
export async function deciderIds(tx: Tx): Promise<string[]> {
  const rows = await tx
    .select({ id: members.id })
    .from(members)
    .where(
      and(
        eq(members.status, "active"),
        or(
          inArray(members.role, ["chairman", "vice_chairman"]),
          sql`exists (select 1 from member_roles mr where mr.member_id = ${members.id} and mr.role = 'vice_chairman')`,
        ),
      ),
    );
  return rows.map((r) => r.id);
}

/** Each person once, and never the one who did it. */
export const others = (ids: (string | null)[], actorId: string): string[] => [
  ...new Set(ids.filter((id): id is string => !!id && id !== actorId)),
];

export interface MoneyRow {
  id: string;
  amountPaise: number;
  method: string;
  paidOn: string;
  status: string;
  recordedBy: string;
  verifiedVia: string | null;
  memberResponse: string;
  disputeNote: string | null;
  receiptNo: string | null;
}

/** The only columns the database lets anyone change on these rows. */
export interface MoneyChange {
  status?: "verified" | "rejected";
  verifiedBy?: string;
  verifiedAt?: Date;
  verifiedVia?: "member" | "staff";
  receiptNo?: string;
  memberResponse?: "none" | "confirmed" | "disputed";
  disputeNote?: string | null;
}

export interface MoneyKind<Row extends MoneyRow, Plan> {
  /** Used in messages, audit actions ("payment.verify") and notification types. */
  noun: "payment" | "repayment";
  entityType: "payments" | "loan_repayments";
  link: (row: Row) => string;
  /** Lock whoever the money belongs to, then the row; return it fresh. 404 when missing. */
  lock: (tx: Tx, id: string) => Promise<{ row: Row; memberId: string }>;
  update: (tx: Tx, id: string, change: MoneyChange) => Promise<Row>;
  /** Check that the money can be applied, before anything is written. */
  prepare: (tx: Tx, row: Row, memberId: string, now: Date) => Promise<Plan>;
  /** Apply verified money (allocations or the loan) and write its cash entry. */
  post: (
    tx: Tx,
    row: Row,
    plan: Plan,
    by: { actorId: string; memberId: string; now: Date; ip?: string | null },
  ) => Promise<Record<string, unknown>>;
}

export interface MoneyStep {
  id: string;
  actor: Actor;
  now?: Date;
  ip?: string | null;
}

export function moneyFlow<Row extends MoneyRow, Plan>(kind: MoneyKind<Row, Plan>) {
  const { noun, entityType } = kind;

  const pendingOnly = (row: Row) => {
    if (row.status !== "pending_verification") {
      throw new AppError("wrong_state", `This ${noun} is no longer waiting for a decision.`);
    }
  };

  /** While member confirmation is ON, nobody decides on the entry they recorded (ROLE-04). */
  const notOwnEntry = async (tx: Tx, row: Row, actorId: string, message: string) => {
    const settings = await getSettings(tx);
    if (settings.requireMemberConfirmation && row.recordedBy === actorId) {
      throw new AppError("self_approval", message);
    }
  };

  const tell = async (
    tx: Tx,
    row: Row,
    memberId: string,
    to: string[],
    type: string,
    params: Record<string, string | number | null>,
  ) => {
    const memberName = await nameOf(tx, memberId);
    await notify(
      tx,
      to.map((recipient) => ({
        memberId: recipient,
        type: `${noun}_${type}`,
        params: { amountPaise: row.amountPaise, ...params, memberName },
        link: kind.link(row),
      })),
    );
  };

  /** Pending becomes verified: receipt number, the money applied and the cash entry. */
  async function toVerified(
    tx: Tx,
    row: Row,
    memberId: string,
    by: { actorId: string; via: "member" | "staff"; now: Date; ip?: string | null },
  ) {
    const plan = await kind.prepare(tx, row, memberId, by.now);
    const receiptNo = await nextReceiptNo(tx, by.now);
    const updated = await kind.update(tx, row.id, {
      status: "verified",
      verifiedBy: by.actorId,
      verifiedAt: by.now,
      verifiedVia: by.via,
      receiptNo,
      ...(by.via === "member" ? { memberResponse: "confirmed" as const } : {}),
    });
    const extra = await kind.post(tx, updated, plan, {
      actorId: by.actorId,
      memberId,
      now: by.now,
      ip: by.ip,
    });
    await audit.log(tx, {
      actorId: by.actorId,
      action: `${noun}.${by.via === "member" ? "confirm" : "verify"}`,
      entityType,
      entityId: row.id,
      before: { status: row.status },
      after: { status: "verified", verifiedVia: by.via, receiptNo, ...extra },
      ip: by.ip,
    });
    return { row: updated, memberId, plan };
  }

  return {
    /** The member confirms their own pending entry. Tells the recorder. */
    async confirm(tx: Tx, input: MoneyStep) {
      const now = input.now ?? new Date();
      const { row, memberId } = await kind.lock(tx, input.id);
      if (memberId !== input.actor.id) {
        throw new AppError("forbidden", `You can only confirm your own ${noun}s.`);
      }
      pendingOnly(row);
      const result = await toVerified(tx, row, memberId, {
        actorId: input.actor.id,
        via: "member",
        now,
        ip: input.ip,
      });
      await tell(tx, row, memberId, others([row.recordedBy], input.actor.id), "confirmed", {
        receiptNo: result.row.receiptNo,
      });
      return result;
    },

    /** Chairman or Vice Chairman verifies a pending entry. Tells the member and the recorder. */
    async verify(tx: Tx, input: MoneyStep) {
      const now = input.now ?? new Date();
      requireDecider(input.actor);
      const { row, memberId } = await kind.lock(tx, input.id);
      pendingOnly(row);
      await notOwnEntry(
        tx,
        row,
        input.actor.id,
        `You cannot verify a ${noun} you recorded yourself.`,
      );
      const result = await toVerified(tx, row, memberId, {
        actorId: input.actor.id,
        via: "staff",
        now,
        ip: input.ip,
      });
      await tell(
        tx,
        row,
        memberId,
        others([memberId, row.recordedBy], input.actor.id),
        "verified",
        {
          receiptNo: result.row.receiptNo,
        },
      );
      return result;
    },

    /** Chairman or Vice Chairman rejects a pending entry, with a reason. Nothing else changes. */
    async reject(tx: Tx, input: MoneyStep & { reason: string }) {
      const now = input.now ?? new Date();
      requireDecider(input.actor);
      const { row, memberId } = await kind.lock(tx, input.id);
      pendingOnly(row);
      const updated = await kind.update(tx, row.id, {
        status: "rejected",
        verifiedBy: input.actor.id,
        verifiedAt: now,
      });
      await audit.log(tx, {
        actorId: input.actor.id,
        action: `${noun}.reject`,
        entityType,
        entityId: row.id,
        before: { status: row.status },
        after: { status: "rejected", reason: input.reason },
        ip: input.ip,
      });
      await tell(
        tx,
        row,
        memberId,
        others([memberId, row.recordedBy], input.actor.id),
        "rejected",
        {
          reason: input.reason,
        },
      );
      return { row: updated, memberId };
    },

    /**
     * The member says an entry is wrong: pending or verified. A verified one stays counted but is
     * flagged. Tells the Chairman, the Vice Chairman and the recorder.
     */
    async dispute(tx: Tx, input: MoneyStep & { note: string }) {
      const { row, memberId } = await kind.lock(tx, input.id);
      if (memberId !== input.actor.id) {
        throw new AppError("forbidden", `You can only dispute your own ${noun}s.`);
      }
      if (row.status !== "pending_verification" && row.status !== "verified") {
        throw new AppError("wrong_state", `This ${noun} can no longer be disputed.`);
      }
      if (row.memberResponse === "disputed") {
        throw new AppError("wrong_state", `This ${noun} is already disputed.`);
      }
      const updated = await kind.update(tx, row.id, {
        memberResponse: "disputed",
        disputeNote: input.note,
      });
      await audit.log(tx, {
        actorId: input.actor.id,
        action: `${noun}.dispute`,
        entityType,
        entityId: row.id,
        before: { memberResponse: row.memberResponse },
        after: { memberResponse: "disputed", note: input.note },
        ip: input.ip,
      });
      const to = others([...(await deciderIds(tx)), row.recordedBy], input.actor.id);
      await tell(tx, row, memberId, to, "disputed", { status: row.status });
      return { row: updated, memberId };
    },

    /**
     * Chairman or Vice Chairman closes a dispute on a verified entry that turned out to be right. It
     * stays as it was (it never stopped counting); the member is told why. A wrong entry is not
     * cleared but corrected. While confirmation is ON the recorder cannot clear it (ROLE-04).
     */
    async clearDispute(tx: Tx, input: MoneyStep & { note: string }) {
      requireDecider(input.actor);
      const { row, memberId } = await kind.lock(tx, input.id);
      if (row.status !== "verified" || row.memberResponse !== "disputed") {
        throw new AppError("wrong_state", `This ${noun} has no dispute to clear.`);
      }
      await notOwnEntry(
        tx,
        row,
        input.actor.id,
        `You cannot clear a dispute on a ${noun} you recorded.`,
      );
      const memberResponse = row.verifiedVia === "member" ? "confirmed" : "none";
      const updated = await kind.update(tx, row.id, { memberResponse, disputeNote: null });
      await audit.log(tx, {
        actorId: input.actor.id,
        action: `${noun}.clear_dispute`,
        entityType,
        entityId: row.id,
        before: { memberResponse: row.memberResponse, disputeNote: row.disputeNote },
        after: { memberResponse, note: input.note },
        ip: input.ip,
      });
      const to = others([memberId, row.recordedBy], input.actor.id);
      await tell(tx, row, memberId, to, "dispute_cleared", { reason: input.note });
      return { row: updated, memberId };
    },
  };
}
