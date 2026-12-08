import { randomUUID } from "node:crypto";
import { and, eq, lte } from "drizzle-orm";
import type { Role } from "@/lib/auth/roles";
import { currentPeriod, daysBetween, monthKey } from "@/lib/dates";
import type { Db, Tx } from "@/lib/db/client";
import { dues, members, notifications } from "@/lib/db/schema";
import { dmy } from "@/lib/format";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";
import { overdueMembers } from "@/lib/services/dashboard";
import { ensureDues, istDate } from "@/lib/services/dues";
import { listLoans, loanLink } from "@/lib/services/loans";
import { paidByDue } from "@/lib/services/members";

/**
 * In-app reminders (NOTE-03, CAS-22). Every reminder has a dedupe key, so asking again, from two
 * places at once or after a missed day, never sends the same one twice.
 */

/** A dues reminder goes out from this many days before the due date. */
export const REMIND_DAYS_BEFORE = 3;

interface Reminder {
  memberId: string;
  type: string;
  params: Record<string, string | number>;
  link: string;
  dedupeKey: string;
  batchId?: string;
}

/** Insert the reminders that are new; returns the members who actually got one. */
async function send(db: Db | Tx, list: Reminder[]): Promise<string[]> {
  if (list.length === 0) return [];
  const rows = await db
    .insert(notifications)
    .values(list)
    .onConflictDoNothing()
    .returning({ memberId: notifications.memberId });
  return rows.map((r) => r.memberId);
}

/**
 * One reminder per due shortly before its date, and one more once it is overdue. Safe to call
 * on any page read and from the daily job.
 */
export async function ensureReminders(db: Db | Tx, now: Date = new Date()): Promise<number> {
  const here = monthKey(currentPeriod(now));
  await ensureDues(db, here, { now });
  const rows = await db
    .select({
      id: dues.id,
      memberId: dues.memberId,
      amountDuePaise: dues.amountDuePaise,
      dueDate: dues.dueDate,
    })
    .from(dues)
    .innerJoin(members, eq(members.id, dues.memberId))
    .where(and(eq(members.status, "active"), lte(dues.period, here)));
  const paid = await paidByDue(
    db,
    rows.map((r) => r.id),
  );
  const today = istDate(now);
  const list: Reminder[] = [];
  for (const row of rows) {
    const balance = row.amountDuePaise - (paid.get(row.id) ?? 0);
    if (balance <= 0) continue;
    const daysLeft = daysBetween(today, row.dueDate);
    if (daysLeft > REMIND_DAYS_BEFORE) continue;
    const overdue = daysLeft < 0;
    list.push({
      memberId: row.memberId,
      type: overdue ? "dues_overdue" : "dues_soon",
      params: { amountPaise: balance, dueDate: dmy(row.dueDate) },
      link: "/dues",
      dedupeKey: `dues:${row.id}:${overdue ? "overdue" : "soon"}`,
    });
  }
  return (await send(db, [...list, ...(await installmentReminders(db, now))])).length;
}

/** The same two reminders for each unpaid installment of a loan being repaid. */
async function installmentReminders(db: Db | Tx, now: Date): Promise<Reminder[]> {
  const running = await listLoans(db, {
    viewer: { id: "", role: "chairman" },
    status: "disbursed",
    now,
  });
  if (running.length === 0) return [];
  const today = istDate(now);
  return running.flatMap((loan) =>
    loan.installments
      .filter((i) => i.status !== "paid" && daysBetween(today, i.dueDate) <= REMIND_DAYS_BEFORE)
      .map((i) => {
        const overdue = today > i.dueDate;
        return {
          memberId: loan.memberId,
          type: overdue ? "installment_overdue" : "installment_soon",
          params: { amountPaise: i.amountPaise - i.paidPaise, dueDate: dmy(i.dueDate) },
          link: loanLink(loan.id),
          dedupeKey: `installment:${loan.id}:${i.seq}:${overdue ? "overdue" : "soon"}`,
        };
      }),
  );
}

export interface RemindOutcome {
  /** Reminded just now. */
  sent: number;
  /** Already reminded today. */
  alreadyReminded: number;
  /** Asked for, but nothing of theirs is overdue. */
  notOverdue: number;
}

/**
 * The Cashier (or Chairman, Vice Chairman) reminds some or all overdue members. At most one such
 * reminder per member per day.
 */
export async function remindOverdue(
  tx: Tx,
  input: {
    actor: { id: string; role: Role };
    memberIds?: string[];
    now?: Date;
    ip?: string | null;
  },
): Promise<RemindOutcome> {
  if (input.actor.role === "member") {
    throw new AppError(
      "forbidden",
      "Only the Cashier, Vice Chairman or Chairman can send reminders.",
    );
  }
  const now = input.now ?? new Date();
  const today = istDate(now);
  const overdue = await overdueMembers(tx, now);
  const wanted = input.memberIds ? new Set(input.memberIds) : null;
  const targets = overdue.filter((m) => !wanted || wanted.has(m.id));
  const batchId = randomUUID();
  const reached = await send(
    tx,
    targets.map((m) => ({
      memberId: m.id,
      type: "dues_reminder",
      params: { amountPaise: m.balancePaise },
      link: "/dues",
      dedupeKey: `remind:${m.id}:${today}`,
      batchId,
    })),
  );
  if (reached.length > 0) {
    await audit.log(tx, {
      actorId: input.actor.id,
      action: "notification.remind",
      entityType: "notifications",
      entityId: batchId,
      after: { members: reached },
      ip: input.ip,
    });
  }
  return {
    sent: reached.length,
    alreadyReminded: targets.length - reached.length,
    notOverdue: wanted ? wanted.size - targets.length : 0,
  };
}
