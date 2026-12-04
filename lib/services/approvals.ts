import { and, desc, eq, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Db, Tx } from "@/lib/db/client";
import { members, payments } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import type { Viewer } from "@/lib/services/dues";
import { getSettings } from "@/lib/services/settings";

/**
 * What is waiting for a decision (S07). One shape for every kind of item, so loans, expenses and
 * corrections join the same list. The services that decide each item still check the role and the
 * self-approval rules themselves; this list only says what is worth showing.
 */

export type ApprovalKind = "payment";

export interface ApprovalItem {
  kind: ApprovalKind;
  id: string;
  /** Whose money it is. */
  memberName: string;
  amountPaise: number;
  /** Who recorded or asked for it. */
  requestedByName: string;
  requestedAt: Date;
  href: string;
  /** May be ticked and decided from the list. */
  selectable: boolean;
  /** The viewer recorded it, so somebody else has to decide (ROLE-04). */
  ownRecording: boolean;
  disputed: boolean;
}

export interface ApprovalQueue {
  /** Not decided yet, newest first. */
  waiting: ApprovalItem[];
  /** Already counted but flagged by the member: needs a look, not a verification. */
  disputed: ApprovalItem[];
}

export async function approvalQueue(db: Db | Tx, viewer: Viewer): Promise<ApprovalQueue> {
  if (viewer.role !== "owner" && viewer.role !== "president") {
    throw new AppError("forbidden", "Only the Owner or President can do this.");
  }
  const settings = await getSettings(db);
  const recorder = alias(members, "recorder");
  const rows = await db
    .select({
      id: payments.id,
      memberName: members.name,
      amountPaise: payments.amountPaise,
      status: payments.status,
      memberResponse: payments.memberResponse,
      recordedBy: payments.recordedBy,
      recorderName: recorder.name,
      recordedAt: payments.recordedAt,
    })
    .from(payments)
    .innerJoin(members, eq(members.id, payments.memberId))
    .innerJoin(recorder, eq(recorder.id, payments.recordedBy))
    .where(
      or(
        eq(payments.status, "pending_verification"),
        and(eq(payments.status, "verified"), eq(payments.memberResponse, "disputed")),
      ),
    )
    .orderBy(desc(payments.recordedAt), desc(payments.id));

  const queue: ApprovalQueue = { waiting: [], disputed: [] };
  for (const row of rows) {
    const pending = row.status === "pending_verification";
    const ownRecording = settings.requireMemberConfirmation && row.recordedBy === viewer.id;
    queue[pending ? "waiting" : "disputed"].push({
      kind: "payment",
      id: row.id,
      memberName: row.memberName,
      amountPaise: row.amountPaise,
      requestedByName: row.recorderName,
      requestedAt: row.recordedAt,
      href: `/payments/${row.id}`,
      selectable: pending && !ownRecording,
      ownRecording: pending && ownRecording,
      disputed: row.memberResponse === "disputed",
    });
  }
  return queue;
}
