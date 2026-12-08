import { and, asc, count, desc, eq, lte } from "drizzle-orm";
import { currentPeriod, daysBetween, monthKey } from "@/lib/dates";
import type { Db, Tx } from "@/lib/db/client";
import { dues, members, payments } from "@/lib/db/schema";
import { approvalQueue, type ApprovalItem } from "@/lib/services/approvals";
import { lastExportAt, BACKUP_REMINDER_DAYS } from "@/lib/services/backup";
import { getOpeningBalance } from "@/lib/services/cashbook";
import { duesSummary, ensureDues, istDate, listDues, type Viewer } from "@/lib/services/dues";
import { paidByDue } from "@/lib/services/members";

/** What the four home screens (S03 to S06) show, read from existing records. */

/** The signed-in person's own month: this month's due and anything older still unpaid. */
export async function ownMonth(db: Db | Tx, viewer: Viewer, now: Date) {
  const mine = await listDues(db, { viewer: { id: viewer.id, role: "member" }, now });
  const period = monthKey(currentPeriod(now));
  return {
    period,
    current: mine.find((d) => d.period === period) ?? null,
    arrearsPaise: mine
      .filter((d) => d.period < period)
      .reduce((total, d) => total + d.balancePaise, 0),
  };
}

export interface OverdueMember {
  id: string;
  name: string;
  phone: string;
  balancePaise: number;
  months: number;
}

/** Active members who owe something past its due date, the largest amount first. */
export async function overdueMembers(db: Db | Tx, now: Date): Promise<OverdueMember[]> {
  const here = monthKey(currentPeriod(now));
  await ensureDues(db, here, { now });
  const rows = await db
    .select({
      dueId: dues.id,
      memberId: dues.memberId,
      amountDuePaise: dues.amountDuePaise,
      dueDate: dues.dueDate,
      name: members.name,
      phone: members.phone,
    })
    .from(dues)
    .innerJoin(members, eq(members.id, dues.memberId))
    .where(and(eq(members.status, "active"), lte(dues.period, here)))
    .orderBy(asc(dues.period));
  const paid = await paidByDue(
    db,
    rows.map((r) => r.dueId),
  );
  const today = istDate(now);
  const found = new Map<string, OverdueMember>();
  for (const row of rows) {
    const balance = row.amountDuePaise - (paid.get(row.dueId) ?? 0);
    if (balance <= 0 || today <= row.dueDate) continue;
    const entry = found.get(row.memberId) ?? {
      id: row.memberId,
      name: row.name,
      phone: row.phone,
      balancePaise: 0,
      months: 0,
    };
    entry.balancePaise += balance;
    entry.months += 1;
    found.set(row.memberId, entry);
  }
  return [...found.values()].sort(
    (a, b) => b.balancePaise - a.balancePaise || a.name.localeCompare(b.name),
  );
}

/** The last few payments one person recorded. */
export async function recentRecordedBy(db: Db | Tx, memberId: string, limit = 5) {
  return db
    .select({
      id: payments.id,
      memberName: members.name,
      amountPaise: payments.amountPaise,
      paidOn: payments.paidOn,
      status: payments.status,
      memberResponse: payments.memberResponse,
    })
    .from(payments)
    .innerJoin(members, eq(members.id, payments.memberId))
    .where(eq(payments.recordedBy, memberId))
    .orderBy(desc(payments.recordedAt))
    .limit(limit);
}

export async function pendingCount(db: Db | Tx): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(payments)
    .where(eq(payments.status, "pending_verification"));
  return row?.n ?? 0;
}

export interface WaitingGroup {
  kind: ApprovalItem["kind"] | "disputed";
  count: number;
  /** Whole days since the oldest of them was recorded. */
  oldestDays: number;
}

/** "Waiting for you": only what this viewer may decide, one line per kind. */
export async function waitingFor(db: Db | Tx, viewer: Viewer, now: Date): Promise<WaitingGroup[]> {
  const queue = await approvalQueue(db, viewer);
  const today = istDate(now);
  const group = (kind: WaitingGroup["kind"], items: ApprovalItem[]): WaitingGroup[] =>
    items.length === 0
      ? []
      : [
          {
            kind,
            count: items.length,
            oldestDays: Math.max(
              ...items.map((i) => daysBetween(istDate(i.requestedAt), today)),
              0,
            ),
          },
        ];
  const mine = queue.waiting.filter((i) => !i.ownRecording);
  const kinds = [...new Set(mine.map((i) => i.kind))];
  return [
    ...kinds.flatMap((kind) =>
      group(
        kind,
        mine.filter((i) => i.kind === kind),
      ),
    ),
    ...group("disputed", queue.disputed),
  ];
}

export interface ChairmanOverview {
  activeMembers: number;
  totalMembers: number;
  expectedPaise: number;
  collectedPaise: number;
  /** Each step of the first set-up and whether it is done. */
  setup: { openingBalance: boolean; everyoneJoined: boolean; contributions: boolean };
  notJoined: number;
  lastExport: Date | null;
  backupDue: boolean;
}

export async function chairmanOverview(
  db: Db | Tx,
  viewer: Viewer,
  now: Date,
): Promise<ChairmanOverview> {
  const people = await db.select({ status: members.status }).from(members);
  const summary = await duesSummary(db, { viewer, now });
  const opening = await getOpeningBalance(db);
  const lastExport = await lastExportAt(db);
  const notJoined = people.filter((p) => p.status === "invited").length;
  return {
    activeMembers: people.filter((p) => p.status === "active").length,
    totalMembers: people.length,
    expectedPaise: summary.expectedPaise,
    collectedPaise: summary.collectedPaise,
    setup: {
      openingBalance: opening.set,
      everyoneJoined: notJoined === 0 && people.length > 1,
      contributions: (summary.noAmountCount ?? 0) === 0,
    },
    notJoined,
    lastExport,
    backupDue:
      !lastExport || now.getTime() - lastExport.getTime() > BACKUP_REMINDER_DAYS * 86_400_000,
  };
}
