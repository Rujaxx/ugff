import { and, desc, eq, inArray, like, not, or, sql, type SQL } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db/client";
import {
  auditLog,
  expenses,
  fines,
  loanRepayments,
  loans,
  memberAdjustments,
  members,
  payments,
} from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import type { Viewer } from "@/lib/services/dues";
import type { AuditEntity } from "@/lib/validation/audit.schema";

/**
 * The audit log, read only (AUD-02). The Chairman reads everything; the Vice Chairman loans, expenses,
 * payments, corrections and member changes; the Cashier and a member only what they did.
 */

type Executor = Db | Tx;

export interface AuditRecord {
  id: string;
  at: Date;
  actor: { id: string; name: string } | null;
  action: string;
  entityType: string;
  entityId: string | null;
  /** The member the action was about, when there is one. */
  subjectName: string | null;
  amountPaise: number | null;
  before: unknown;
  after: unknown;
}

export type AuditItem =
  | { kind: "entry"; entry: AuditRecord }
  | {
      kind: "batch";
      batchId: string;
      /** How many entries the batch holds, not counting its summary line. */
      count: number;
      summary: AuditRecord | null;
      entries: AuditRecord[];
    };

const e = auditLog.entityType;
const a = auditLog.action;

const MONEY_AND_LOANS = [
  "loans",
  "loan_repayments",
  "expenses",
  "payments",
  "member_adjustments",
  "fines",
  "investments",
];
const CORRECTIONS = ["corrections", "cash_entries"];

const loginAction = or(like(a, "auth.%"), like(a, "password.%"))!;

/** The "chips" of the screen, as a condition on a row. */
const ENTITY: Record<AuditEntity, SQL> = {
  payments: inArray(e, ["payments", "member_adjustments", "fines", "investments"]),
  loans: inArray(e, ["loans", "loan_repayments"]),
  expenses: eq(e, "expenses"),
  corrections: inArray(e, CORRECTIONS),
  members: and(eq(e, "members"), not(loginAction))!,
  settings: or(eq(e, "settings"), like(a, "opening_balance.%"), like(a, "contribution_rule.%"))!,
  logins: loginAction,
};

function scopeOf(viewer: Viewer): SQL | undefined {
  if (viewer.role === "chairman") return undefined;
  if (viewer.role === "vice_chairman") {
    return or(
      inArray(e, [...MONEY_AND_LOANS, ...CORRECTIONS]),
      and(eq(e, "members"), or(like(a, "member.%"), like(a, "invite.%"))),
    );
  }
  return eq(auditLog.actorId, viewer.id);
}

/** The first instant of a day in IST, as an ISO string. */
const istStart = (day: string, plusDays = 0) =>
  new Date(Date.parse(`${day}T00:00:00+05:30`) + plusDays * 86_400_000).toISOString();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const batchOf = (row: { action: string; entityId: string | null; after: unknown }) => {
  if (isRecord(row.after) && typeof row.after.batchId === "string") return row.after.batchId;
  return row.action.includes(".bulk_") && row.entityId && UUID.test(row.entityId)
    ? row.entityId
    : null;
};

interface Raw {
  id: string;
  at: Date;
  cursor: string;
  actorId: string | null;
  actorName: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
}

const RAW = {
  id: auditLog.id,
  at: auditLog.at,
  cursor: sql<string>`${auditLog.at}::text`,
  actorId: auditLog.actorId,
  actorName: members.name,
  action: auditLog.action,
  entityType: auditLog.entityType,
  entityId: auditLog.entityId,
  before: auditLog.before,
  after: auditLog.after,
};

/** Whose money each row concerns, found through the record it names. */
async function subjects(db: Executor, rows: Raw[]): Promise<Map<string, string>> {
  const idsOf = (type: string) => [
    ...new Set(
      rows
        .filter((r) => r.entityType === type && r.entityId && UUID.test(r.entityId))
        .map((r) => r.entityId!),
    ),
  ];
  const memberOf = new Map<string, string>(); // row id -> member id
  const link = (type: string, found: { id: string; memberId: string }[]) => {
    const byRecord = new Map(found.map((f) => [f.id, f.memberId]));
    for (const row of rows) {
      const m = row.entityType === type && row.entityId ? byRecord.get(row.entityId) : undefined;
      if (m) memberOf.set(row.id, m);
    }
  };
  const some = (ids: string[]) => ids.length > 0;

  const paymentIds = idsOf("payments");
  if (some(paymentIds)) {
    link(
      "payments",
      await db
        .select({ id: payments.id, memberId: payments.memberId })
        .from(payments)
        .where(inArray(payments.id, paymentIds)),
    );
  }
  const adjustmentIds = idsOf("member_adjustments");
  if (some(adjustmentIds)) {
    link(
      "member_adjustments",
      await db
        .select({ id: memberAdjustments.id, memberId: memberAdjustments.memberId })
        .from(memberAdjustments)
        .where(inArray(memberAdjustments.id, adjustmentIds)),
    );
  }
  const fineIds = idsOf("fines");
  if (some(fineIds)) {
    link(
      "fines",
      await db
        .select({ id: fines.id, memberId: fines.memberId })
        .from(fines)
        .where(inArray(fines.id, fineIds)),
    );
  }
  const loanIds = idsOf("loans");
  if (some(loanIds)) {
    link(
      "loans",
      await db
        .select({ id: loans.id, memberId: loans.memberId })
        .from(loans)
        .where(inArray(loans.id, loanIds)),
    );
  }
  const repaymentIds = idsOf("loan_repayments");
  if (some(repaymentIds)) {
    link(
      "loan_repayments",
      await db
        .select({ id: loanRepayments.id, memberId: loans.memberId })
        .from(loanRepayments)
        .innerJoin(loans, eq(loans.id, loanRepayments.loanId))
        .where(inArray(loanRepayments.id, repaymentIds)),
    );
  }
  const expenseIds = idsOf("expenses");
  if (some(expenseIds)) {
    link(
      "expenses",
      await db
        .select({ id: expenses.id, memberId: expenses.submittedBy })
        .from(expenses)
        .where(inArray(expenses.id, expenseIds)),
    );
  }
  for (const row of rows) {
    if (memberOf.has(row.id)) continue;
    if (row.entityType === "members" && row.entityId && UUID.test(row.entityId)) {
      memberOf.set(row.id, row.entityId);
    } else if (isRecord(row.after) && typeof row.after.memberId === "string") {
      memberOf.set(row.id, row.after.memberId);
    }
  }

  const wanted = [...new Set(memberOf.values())].filter((id) => UUID.test(id));
  if (wanted.length === 0) return new Map();
  const names = new Map(
    (
      await db
        .select({ id: members.id, name: members.name })
        .from(members)
        .where(inArray(members.id, wanted))
    ).map((m) => [m.id, m.name]),
  );
  const out = new Map<string, string>();
  for (const [rowId, memberId] of memberOf) {
    const name = names.get(memberId);
    if (name) out.set(rowId, name);
  }
  return out;
}

const AMOUNT_KEYS = [
  "amountPaise",
  "approvedPaise",
  "requestedPaise",
  "fileChargePaise",
  "netPaise",
];

function amountOf(row: Raw): number | null {
  for (const side of [row.after, row.before]) {
    if (!isRecord(side)) continue;
    for (const key of AMOUNT_KEYS) {
      const value = side[key];
      if (typeof value === "number" && Number.isSafeInteger(value)) return value;
    }
  }
  return null;
}

async function toRecords(db: Executor, rows: Raw[]): Promise<AuditRecord[]> {
  const who = await subjects(db, rows);
  return rows.map((row) => ({
    id: row.id,
    at: row.at,
    actor: row.actorId ? { id: row.actorId, name: row.actorName ?? "" } : null,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    subjectName: who.get(row.id) ?? null,
    amountPaise: amountOf(row),
    before: row.before,
    after: row.after,
  }));
}

const PAGE = 50;

/**
 * The log, newest first, in the viewer's scope. Entries that belong to one bulk action come back
 * as a single batch with its items. `nextBefore` is the cursor for the next page, or null.
 */
export async function listAudit(
  db: Executor,
  input: {
    viewer: Viewer;
    entity?: AuditEntity;
    actorId?: string;
    from?: string;
    to?: string;
    before?: string;
    limit?: number;
  },
): Promise<{ items: AuditItem[]; nextBefore: string | null }> {
  const limit = Math.min(Math.max(input.limit ?? PAGE, 1), 200);
  const staffView = input.viewer.role === "chairman" || input.viewer.role === "vice_chairman";
  const scope = scopeOf(input.viewer);

  let cursor: SQL | undefined;
  if (input.before) {
    const [at, id] = input.before.split("|");
    if (!at || !id || !UUID.test(id) || Number.isNaN(Date.parse(at.replace(" ", "T")))) {
      throw new AppError("invalid_input", "That page marker is not valid.", { field: "before" });
    }
    cursor = sql`(${auditLog.at}, ${auditLog.id}) < (${at}::timestamptz, ${id}::uuid)`;
  }

  const page = (await db
    .select(RAW)
    .from(auditLog)
    .leftJoin(members, eq(members.id, auditLog.actorId))
    .where(
      and(
        scope,
        input.entity ? ENTITY[input.entity] : undefined,
        staffView && input.actorId ? eq(auditLog.actorId, input.actorId) : undefined,
        input.from ? sql`${auditLog.at} >= ${istStart(input.from)}::timestamptz` : undefined,
        input.to ? sql`${auditLog.at} < ${istStart(input.to, 1)}::timestamptz` : undefined,
        cursor,
      ),
    )
    .orderBy(desc(auditLog.at), desc(auditLog.id))
    .limit(limit + 1)) as Raw[];

  const more = page.length > limit;
  const rows = page.slice(0, limit);
  const nextBefore = more ? `${rows[rows.length - 1]!.cursor}|${rows[rows.length - 1]!.id}` : null;

  // A batch is shown whole, even where the page ends in the middle of it.
  const batchIds = [...new Set(rows.map(batchOf).filter((id): id is string => id !== null))];
  if (batchIds.length > 0) {
    const have = new Set(rows.map((r) => r.id));
    const rest = (await db
      .select(RAW)
      .from(auditLog)
      .leftJoin(members, eq(members.id, auditLog.actorId))
      .where(
        and(
          scope,
          or(
            inArray(sql`${auditLog.after}->>'batchId'`, batchIds),
            and(inArray(auditLog.entityId, batchIds), like(a, "%.bulk_%")),
          ),
        ),
      )
      .orderBy(desc(auditLog.at), desc(auditLog.id))) as Raw[];
    for (const row of rest) if (!have.has(row.id)) rows.push(row);
    rows.sort((x, y) => y.at.getTime() - x.at.getTime() || y.id.localeCompare(x.id));
  }

  const records = await toRecords(db, rows);
  const batchOfRow = new Map(rows.map((r) => [r.id, batchOf(r)]));
  const groups = new Map<string, AuditRecord[]>();
  for (const record of records) {
    const id = batchOfRow.get(record.id);
    if (id) groups.set(id, [...(groups.get(id) ?? []), record]);
  }

  const items: AuditItem[] = [];
  const done = new Set<string>();
  for (const record of records) {
    const id = batchOfRow.get(record.id);
    const group = id ? groups.get(id)! : null;
    if (!id || !group) {
      items.push({ kind: "entry", entry: record });
      continue;
    }
    if (done.has(id)) continue;
    const summary = group.find((r) => r.action.includes(".bulk_")) ?? null;
    const entries = group.filter((r) => r !== summary);
    if (entries.length === 0) {
      items.push({ kind: "entry", entry: record });
    } else {
      items.push({ kind: "batch", batchId: id, count: entries.length, summary, entries });
    }
    done.add(id);
  }
  return { items, nextBefore };
}
