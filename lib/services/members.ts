import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  like,
  ne,
  or,
  sum,
  type SQL,
} from "drizzle-orm";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import type { Role } from "@/lib/auth/roles";
import type { Session } from "@/lib/auth/session";
import { currentPeriod, istParts, monthKey } from "@/lib/dates";
import type { Db, Tx } from "@/lib/db/client";
import {
  contributionRules,
  loans,
  dues,
  memberRoles,
  members,
  paymentAllocations,
  payments,
  sessions,
} from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";
import { cancelOpenInvites } from "@/lib/services/invites";
import { allRules, resolveAmount, type RuleRow } from "@/lib/services/contribution-rules";
import { LOCKOUT_MINUTES, MAX_FAILED_LOGINS } from "@/lib/services/auth";

export type ChangePasswordResult =
  | { ok: true; endedSessions: number }
  | { ok: false; reason: "wrong_current" }
  | { ok: false; reason: "locked"; lockedUntil: Date };

/**
 * A signed-in member changes their own password. The current password must be right (wrong
 * guesses count towards the same 5-strike lock as login, so a stolen session cannot be used to
 * guess it). On success every OTHER session ends and this one stays. Failures are returned as
 * values, not thrown, so the strike is saved.
 */
export async function changePassword(
  tx: Tx,
  input: {
    session: Session;
    currentPassword: string;
    newPassword: string;
    now?: Date;
    ip?: string | null;
  },
): Promise<ChangePasswordResult> {
  const now = input.now ?? new Date();
  const { session } = input;

  const [member] = await tx
    .select()
    .from(members)
    .where(eq(members.id, session.memberId))
    .for("update");
  if (!member || member.status !== "active") {
    throw new AppError("unauthenticated", "Please sign in again.");
  }
  if (member.lockedUntil && member.lockedUntil > now) {
    return { ok: false, reason: "locked", lockedUntil: member.lockedUntil };
  }

  if (!(await verifyPassword(member.passwordHash, input.currentPassword))) {
    const failed = member.failedLogins + 1;
    const lock = failed >= MAX_FAILED_LOGINS;
    const lockedUntil = new Date(now.getTime() + LOCKOUT_MINUTES * 60_000);
    await tx
      .update(members)
      .set(
        lock
          ? { failedLogins: 0, lockedUntil, updatedAt: now }
          : { failedLogins: failed, updatedAt: now },
      )
      .where(eq(members.id, member.id));
    await audit.log(tx, {
      actorId: member.id,
      action: "auth.password_change_failed",
      entityType: "members",
      entityId: member.id,
      after: lock ? { failedLogins: failed, lockedUntil } : { failedLogins: failed },
      ip: input.ip,
    });
    return lock
      ? { ok: false, reason: "locked", lockedUntil }
      : { ok: false, reason: "wrong_current" };
  }

  if (input.newPassword === input.currentPassword) {
    throw new AppError("invalid_input", "Choose a password different from the current one.", {
      field: "newPassword",
    });
  }

  await tx
    .update(members)
    .set({
      passwordHash: await hashPassword(input.newPassword),
      mustChangePassword: 0,
      failedLogins: 0,
      lockedUntil: null,
      updatedAt: now,
    })
    .where(eq(members.id, member.id));
  const ended = await tx
    .delete(sessions)
    .where(and(eq(sessions.memberId, member.id), ne(sessions.id, session.id)))
    .returning({ id: sessions.id });
  await cancelOpenInvites(tx, member.id, now);
  await audit.log(tx, {
    actorId: member.id,
    action: "member.password_change",
    entityType: "members",
    entityId: member.id,
    after: { endedSessions: ended.length },
    ip: input.ip,
  });
  return { ok: true, endedSessions: ended.length };
}

/**
 * Switch a member off. Every session they have ends at once, any unused invite is cancelled, and
 * the change is audited. Nothing else about the member is touched (history stays). The Chairman
 * cannot be deactivated here: the group must always have one.
 */
export async function deactivateMember(
  tx: Tx,
  input: { memberId: string; actorId: string; now?: Date; ip?: string | null },
): Promise<{ endedSessions: number }> {
  const now = input.now ?? new Date();

  const [member] = await tx
    .select({ id: members.id, status: members.status, role: members.role })
    .from(members)
    .where(eq(members.id, input.memberId))
    .for("update");
  if (!member) throw new AppError("not_found", "That member does not exist.");
  if (member.status === "inactive") {
    throw new AppError("wrong_state", "That member is already inactive.");
  }
  if (member.role === "chairman") {
    throw new AppError("last_owner", "The Chairman cannot be deactivated.");
  }

  const [running] = await tx
    .select({ id: loans.id })
    .from(loans)
    .where(and(eq(loans.memberId, member.id), eq(loans.status, "disbursed")))
    .limit(1);
  if (running) {
    throw new AppError(
      "wrong_state",
      "This member still owes a loan. Settle it from their balance, or have it repaid, first.",
    );
  }
  await tx
    .update(members)
    .set({ status: "inactive", updatedAt: now })
    .where(eq(members.id, member.id));
  const ended = await tx
    .delete(sessions)
    .where(eq(sessions.memberId, member.id))
    .returning({ id: sessions.id });
  await cancelOpenInvites(tx, member.id, now);
  await audit.log(tx, {
    actorId: input.actorId,
    action: "member.deactivate",
    entityType: "members",
    entityId: member.id,
    before: { status: member.status },
    after: { status: "inactive", endedSessions: ended.length },
    ip: input.ip,
  });
  return { endedSessions: ended.length };
}

/* ------------------------------------------------------------------------------------------ *
 * Reading members (S19, S20)
 * ------------------------------------------------------------------------------------------ */

/** How a month's dues stand. "none" means no dues row exists for that month yet. */
export type DueBadge = "none" | "due" | "part" | "paid" | "overdue";

export interface MemberSummary {
  id: string;
  name: string;
  phone: string;
  /** This month's dues. */
  dues: DueBadge;
  /** Not sent to the Cashier. */
  role?: string;
  status?: string;
  /** Chairman and Vice Chairman only: no contribution amount applies to this month. */
  noAmount?: boolean;
}

export interface DueLine {
  period: string;
  amountDuePaise: number;
  paidPaise: number;
  badge: DueBadge;
}

export interface ContributionStep {
  amountPaise: number;
  /** YYYY-MM-DD, the first of a month. */
  from: string;
}

export interface MemberDetail extends MemberSummary {
  /** Everything below is for the Chairman and Vice Chairman only, never the Cashier. */
  email?: string | null;
  language?: string;
  joinedOn?: string | null;
  contribution?: ContributionStep[];
  /** Newest period first. */
  history: DueLine[];
}

export type MemberSort = "name" | "role" | "dues";

/** Unpaid and past its last on-time day is overdue; any payment short of the amount is "part". */
export function dueBadge(
  due: { amountDuePaise: number; dueDate: string },
  paidPaise: number,
  today: string,
): DueBadge {
  if (paidPaise >= due.amountDuePaise) return "paid";
  if (today > due.dueDate) return "overdue";
  return paidPaise > 0 ? "part" : "due";
}

function istToday(now: Date): string {
  const p = istParts(now);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** Verified money applied to each due. Pending, rejected and reversed payments do not count. */
export async function paidByDue(db: Db | Tx, dueIds: string[]): Promise<Map<string, number>> {
  if (dueIds.length === 0) return new Map();
  const rows = await db
    .select({ dueId: paymentAllocations.dueId, paid: sum(paymentAllocations.amountPaise) })
    .from(paymentAllocations)
    .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
    .where(
      and(
        inArray(paymentAllocations.dueId, dueIds),
        eq(paymentAllocations.kind, "due"),
        eq(payments.status, "verified"),
        isNull(paymentAllocations.reversedAt),
      ),
    )
    .groupBy(paymentAllocations.dueId);
  return new Map(rows.map((row) => [row.dueId, Number(row.paid ?? 0)]));
}

const DUES_RANK: Record<DueBadge, number> = { overdue: 0, part: 1, due: 2, none: 3, paid: 4 };
const ROLE_RANK: Record<string, number> = { chairman: 0, vice_chairman: 1, cashier: 2, member: 3 };

/**
 * Everyone in the group with this month's dues badge. The Cashier gets name, phone and dues only:
 * the role, status and any filter by role are ignored for them, on the server.
 */
export async function listMembers(
  db: Db | Tx,
  input: {
    viewerRole: Role;
    search?: string;
    role?: string;
    sort?: MemberSort;
    now?: Date;
  },
): Promise<MemberSummary[]> {
  const now = input.now ?? new Date();
  const staffView = input.viewerRole !== "cashier";

  const filters: SQL[] = [];
  const search = input.search?.trim();
  if (search) {
    const digits = search.replace(/\D/g, "");
    const byName = ilike(members.name, `%${search.replace(/[%_\\]/g, "\\$&")}%`);
    const byPhone = digits.length >= 3 ? like(members.phone, `%${digits}%`) : undefined;
    filters.push(byPhone ? (or(byName, byPhone) as SQL) : byName);
  }
  if (staffView && input.role) filters.push(eq(members.role, input.role));

  const rows = await db
    .select({
      id: members.id,
      name: members.name,
      phone: members.phone,
      role: members.role,
      status: members.status,
    })
    .from(members)
    .where(filters.length > 0 ? and(...filters) : undefined);

  const key = monthKey(currentPeriod(now));
  const today = istToday(now);
  const dueRows = await db
    .select({
      id: dues.id,
      memberId: dues.memberId,
      amountDuePaise: dues.amountDuePaise,
      dueDate: dues.dueDate,
    })
    .from(dues)
    .where(eq(dues.period, key));
  const paid = await paidByDue(
    db,
    dueRows.map((row) => row.id),
  );
  const badgeOf = new Map(
    dueRows.map((row) => [row.memberId, dueBadge(row, paid.get(row.id) ?? 0, today)]),
  );

  const rules = staffView ? await allRules(db) : [];
  const list: MemberSummary[] = rows.map((row) => ({
    id: row.id,
    name: row.name,
    phone: row.phone,
    dues: badgeOf.get(row.id) ?? "none",
    ...(staffView
      ? {
          role: row.role,
          status: row.status,
          noAmount: row.status !== "inactive" && resolveAmount(rules, row.id, key) === null,
        }
      : {}),
  }));

  const sort = staffView ? (input.sort ?? "name") : input.sort === "dues" ? "dues" : "name";
  list.sort((a, b) => {
    if (sort === "dues" && DUES_RANK[a.dues] !== DUES_RANK[b.dues]) {
      return DUES_RANK[a.dues] - DUES_RANK[b.dues];
    }
    if (sort === "role" && a.role !== b.role) {
      return (ROLE_RANK[a.role ?? ""] ?? 9) - (ROLE_RANK[b.role ?? ""] ?? 9);
    }
    return a.name.localeCompare(b.name);
  });
  return list;
}

/** One member: header, this month's dues, the dues history, and (not for the Cashier) the rest. */
export async function getMemberDetail(
  db: Db | Tx,
  input: { memberId: string; viewerRole: Role; now?: Date },
): Promise<MemberDetail> {
  const now = input.now ?? new Date();
  const [member] = await db.select().from(members).where(eq(members.id, input.memberId));
  if (!member) throw new AppError("not_found", "That member does not exist.");

  const dueRows = await db
    .select()
    .from(dues)
    .where(eq(dues.memberId, member.id))
    .orderBy(desc(dues.period))
    .limit(36);
  const paid = await paidByDue(
    db,
    dueRows.map((row) => row.id),
  );
  const today = istToday(now);
  const history: DueLine[] = dueRows.map((row) => {
    const paidPaise = paid.get(row.id) ?? 0;
    return {
      period: row.period,
      amountDuePaise: row.amountDuePaise,
      paidPaise,
      badge: dueBadge(row, paidPaise, today),
    };
  });
  const thisMonth = history.find((line) => line.period === monthKey(currentPeriod(now)));

  const base: MemberDetail = {
    id: member.id,
    name: member.name,
    phone: member.phone,
    dues: thisMonth?.badge ?? "none",
    history,
  };
  if (input.viewerRole === "cashier") return base;

  // The member's own amounts, or the group default when they have none.
  const rules = await db
    .select({
      memberId: contributionRules.memberId,
      amountPaise: contributionRules.amountPaise,
      from: contributionRules.effectiveFrom,
    })
    .from(contributionRules)
    .where(or(eq(contributionRules.memberId, member.id), isNull(contributionRules.memberId)))
    .orderBy(asc(contributionRules.effectiveFrom));
  const own = rules.filter((rule) => rule.memberId === member.id);
  const defaults = rules.filter((rule) => rule.memberId === null);
  // The group default up to the member's first own amount, then their own amounts.
  const chosen =
    own.length > 0 ? [...defaults.filter((d) => d.from < own[0].from), ...own] : defaults;
  const asRules: RuleRow[] = rules.map((r) => ({
    memberId: r.memberId,
    amountPaise: r.amountPaise,
    effectiveFrom: r.from,
  }));

  return {
    ...base,
    role: member.role,
    status: member.status,
    email: member.email,
    language: member.language,
    joinedOn: member.joinedOn,
    contribution: chosen.map(({ amountPaise, from }) => ({ amountPaise, from })),
    noAmount:
      member.status !== "inactive" &&
      resolveAmount(asRules, member.id, monthKey(currentPeriod(now))) === null,
  };
}

/** Every role a member holds: the main one first, then any extra. */
export async function rolesOfMember(
  db: Db | Tx,
  memberId: string,
  primary: string,
): Promise<Role[]> {
  const extra = await db
    .select({ role: memberRoles.role })
    .from(memberRoles)
    .where(eq(memberRoles.memberId, memberId));
  return [primary, ...extra.map((r) => r.role)].filter(
    (r, i, all) => all.indexOf(r) === i,
  ) as Role[];
}
