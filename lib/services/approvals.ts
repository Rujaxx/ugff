import { and, desc, eq, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Db, Tx } from "@/lib/db/client";
import type { Role } from "@/lib/auth/roles";
import { expenses, loanRepayments, loans, members, payments } from "@/lib/db/schema";
import { mayDecide } from "@/lib/approver";
import { correctionLink, listCorrections } from "@/lib/services/corrections";
import { expenseLink } from "@/lib/services/expenses";
import { loanLink } from "@/lib/services/loans";
import { AppError } from "@/lib/http/errors";
import type { Viewer } from "@/lib/services/dues";
import { getSettings } from "@/lib/services/settings";

/**
 * What is waiting for a decision (S07). One shape for every kind of item, so loans, expenses and
 * corrections join the same list. The services that decide each item still check the role and the
 * self-approval rules themselves; this list only says what is worth showing.
 */

export type ApprovalKind = "loan" | "expense" | "correction" | "repayment" | "payment";

export interface ApprovalItem {
  kind: ApprovalKind;
  id: string;
  /** Whose money it is; empty for a correction of the opening balance. */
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
  if (viewer.role !== "chairman" && viewer.role !== "vice_chairman") {
    throw new AppError("forbidden", "Only the Chairman or Vice Chairman can do this.");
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

  const repaid = await db
    .select({
      id: loanRepayments.id,
      loanId: loanRepayments.loanId,
      memberName: members.name,
      amountPaise: loanRepayments.amountPaise,
      status: loanRepayments.status,
      memberResponse: loanRepayments.memberResponse,
      recordedBy: loanRepayments.recordedBy,
      recorderName: recorder.name,
      recordedAt: loanRepayments.recordedAt,
    })
    .from(loanRepayments)
    .innerJoin(loans, eq(loans.id, loanRepayments.loanId))
    .innerJoin(members, eq(members.id, loans.memberId))
    .innerJoin(recorder, eq(recorder.id, loanRepayments.recordedBy))
    .where(
      or(
        eq(loanRepayments.status, "pending_verification"),
        and(eq(loanRepayments.status, "verified"), eq(loanRepayments.memberResponse, "disputed")),
      ),
    )
    .orderBy(desc(loanRepayments.recordedAt), desc(loanRepayments.id));

  const queue: ApprovalQueue = { waiting: [], disputed: [] };

  const requests = await db
    .select({
      id: loans.id,
      memberId: loans.memberId,
      memberName: members.name,
      memberRole: members.role,
      amountPaise: loans.requestedPaise,
      createdAt: loans.createdAt,
    })
    .from(loans)
    .innerJoin(members, eq(members.id, loans.memberId))
    .where(eq(loans.status, "requested"))
    .orderBy(desc(loans.createdAt), desc(loans.id));
  for (const row of requests) {
    if (!mayDecide(viewer, { id: row.memberId, role: row.memberRole as Role })) continue;
    queue.waiting.push({
      kind: "loan",
      id: row.id,
      memberName: row.memberName,
      amountPaise: row.amountPaise,
      requestedByName: row.memberName,
      requestedAt: row.createdAt,
      href: loanLink(row.id),
      selectable: false,
      ownRecording: false,
      disputed: false,
    });
  }

  const spending = await db
    .select({
      id: expenses.id,
      memberId: expenses.submittedBy,
      memberName: members.name,
      memberRole: members.role,
      amountPaise: expenses.amountPaise,
      createdAt: expenses.createdAt,
    })
    .from(expenses)
    .innerJoin(members, eq(members.id, expenses.submittedBy))
    .where(eq(expenses.status, "requested"))
    .orderBy(desc(expenses.createdAt), desc(expenses.id));
  for (const row of spending) {
    if (!mayDecide(viewer, { id: row.memberId, role: row.memberRole as Role })) continue;
    queue.waiting.push({
      kind: "expense",
      id: row.id,
      memberName: row.memberName,
      amountPaise: row.amountPaise,
      requestedByName: row.memberName,
      requestedAt: row.createdAt,
      href: expenseLink(row.id),
      selectable: false,
      ownRecording: false,
      disputed: false,
    });
  }

  for (const item of await listCorrections(db, { viewer, status: "requested" })) {
    if (!item.canDecide) continue;
    queue.waiting.push({
      kind: "correction",
      id: item.id,
      memberName: item.target.memberName ?? "",
      amountPaise: item.target.amountPaise,
      requestedByName: item.requestedByName,
      requestedAt: item.createdAt,
      href: correctionLink(item.id),
      selectable: false,
      ownRecording: false,
      disputed: false,
    });
  }

  const money = [
    ...repaid.map((r) => ({ ...r, kind: "repayment" as const, href: loanLink(r.loanId) })),
    ...rows.map((r) => ({ ...r, kind: "payment" as const, href: `/payments/${r.id}` })),
  ];
  for (const row of money) {
    const pending = row.status === "pending_verification";
    const ownRecording = settings.requireMemberConfirmation && row.recordedBy === viewer.id;
    queue[pending ? "waiting" : "disputed"].push({
      kind: row.kind,
      id: row.id,
      memberName: row.memberName,
      amountPaise: row.amountPaise,
      requestedByName: row.recorderName,
      requestedAt: row.recordedAt,
      href: row.href,
      selectable: pending && !ownRecording,
      ownRecording: pending && ownRecording,
      disputed: row.memberResponse === "disputed",
    });
  }
  return queue;
}
