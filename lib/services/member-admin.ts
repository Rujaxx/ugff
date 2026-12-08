import { and, eq, inArray, isNull, ne, or, sql, sum } from "drizzle-orm";
import { currentPeriod, monthKey } from "@/lib/dates";
import type { Db, Tx } from "@/lib/db/client";
import {
  contributionRules,
  dues,
  loans,
  memberRoles,
  members,
  paymentAllocations,
  payments,
} from "@/lib/db/schema";
import { highestRole, type Role } from "@/lib/auth/roles";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";
import { issueInvite } from "@/lib/services/invites";
import { deactivateMember } from "@/lib/services/members";
import { violatedConstraint } from "@/lib/services/setup-chairman";
import type { CreateMemberInput, UpdateMemberInput } from "@/lib/validation/member.schema";

/** Roles the group must always have at least one active holder of (AT-02). */
const KEPT_ROLES = ["chairman", "cashier"];
const OPEN_LOAN_STATUSES = ["requested", "approved", "disbursed"];

/** Serialises role and status changes, so two Chairman taps cannot both remove the last holder. */
async function lockRoles(tx: Tx): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('ugff.member-roles'))`);
}

export function conflictFor(error: unknown): AppError | null {
  const constraint = violatedConstraint(error);
  if (constraint === "members_phone_key") {
    return new AppError("phone_taken", "That phone number already belongs to another member.", {
      field: "phone",
    });
  }
  if (constraint === "members_email_key") {
    return new AppError("email_taken", "That email address already belongs to another member.", {
      field: "email",
    });
  }
  return null;
}

/** Refuse a phone or email that another member already has (a clear error before the index). */
export async function assertFree(
  tx: Tx,
  input: { phone?: string; email?: string | null; exceptId?: string },
): Promise<void> {
  const other = input.exceptId ? ne(members.id, input.exceptId) : undefined;
  if (input.phone) {
    const [taken] = await tx
      .select({ id: members.id })
      .from(members)
      .where(and(eq(members.phone, input.phone), other));
    if (taken) {
      throw new AppError("phone_taken", "That phone number already belongs to another member.", {
        field: "phone",
      });
    }
  }
  if (input.email) {
    const [taken] = await tx
      .select({ id: members.id })
      .from(members)
      .where(and(sql`lower(${members.email}) = ${input.email.toLowerCase()}`, other));
    if (taken) {
      throw new AppError("email_taken", "That email address already belongs to another member.", {
        field: "email",
      });
    }
  }
}

/** Every role a member holds: the main one and any extra. */
async function rolesOf(tx: Tx, memberId: string, primary: string): Promise<string[]> {
  const extra = await tx
    .select({ role: memberRoles.role })
    .from(memberRoles)
    .where(eq(memberRoles.memberId, memberId));
  return [primary, ...extra.map((r) => r.role)].filter((r, i, all) => all.indexOf(r) === i);
}

/** Active holders of a role (main or extra) other than one member. */
async function otherHolders(tx: Tx, role: string, exceptId: string): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(members)
    .where(
      and(
        eq(members.status, "active"),
        ne(members.id, exceptId),
        or(
          eq(members.role, role),
          sql`exists (select 1 from member_roles mr where mr.member_id = ${members.id} and mr.role = ${role})`,
        ),
      ),
    );
  return row?.n ?? 0;
}

/**
 * Would this active member, left holding only `keep`, leave the group without a kept role? The
 * Chairman's role is fixed.
 */
async function assertRoleKept(
  tx: Tx,
  member: { id: string; role: string; status: string },
  action: "demote" | "deactivate",
  keep: string[] = [],
): Promise<void> {
  if (member.status !== "active") return;
  if (member.role === "chairman") {
    throw new AppError(
      "last_owner",
      action === "demote"
        ? "The Chairman's role cannot be changed."
        : "The Chairman cannot be deactivated.",
    );
  }
  const held = await rolesOf(tx, member.id, member.role);
  for (const role of held.filter((r) => KEPT_ROLES.includes(r) && !keep.includes(r))) {
    if ((await otherHolders(tx, role, member.id)) === 0) {
      throw new AppError(
        "last_role",
        `The group must keep an active ${role}. Make someone else ${role} first.`,
      );
    }
  }
}

export interface CreatedMember {
  member: { id: string; name: string; phone: string; role: string };
  inviteToken: string;
  inviteExpiresAt: Date;
}

/**
 * The Chairman adds a member: the row (status "invited"), an optional starting contribution and
 * the one-time invite link, all in one transaction. A phone or email that is taken fails with
 * 409 before anything is written.
 */
export async function createMember(
  tx: Tx,
  input: {
    actorId: string;
    data: CreateMemberInput;
    /** Set when the member is one row of an import. */
    batchId?: string;
    now?: Date;
    ip?: string | null;
  },
): Promise<CreatedMember> {
  const now = input.now ?? new Date();
  const { data } = input;

  const thisMonth = `${monthKey(currentPeriod(now))}-01`;
  const effectiveFrom = data.effectiveFrom ?? thisMonth;
  if (data.contributionPaise !== undefined && effectiveFrom < thisMonth) {
    throw new AppError("invalid_input", "The amount cannot start in a past month.", {
      field: "effectiveFrom",
    });
  }

  await lockRoles(tx);
  await assertFree(tx, { phone: data.phone, email: data.email });

  let created: { id: string };
  try {
    [created] = await tx
      .insert(members)
      .values({
        name: data.name,
        phone: data.phone,
        email: data.email,
        role: data.role,
        status: "invited",
        batchId: input.batchId,
      })
      .returning({ id: members.id });
  } catch (error) {
    throw conflictFor(error) ?? error;
  }

  if (data.contributionPaise !== undefined) {
    await tx.insert(contributionRules).values({
      memberId: created.id,
      amountPaise: data.contributionPaise,
      effectiveFrom,
      createdBy: input.actorId,
    });
  }

  await audit.log(tx, {
    actorId: input.actorId,
    action: "member.create",
    entityType: "members",
    entityId: created.id,
    after: {
      name: data.name,
      phone: data.phone,
      email: data.email,
      role: data.role,
      contributionPaise: data.contributionPaise ?? null,
      effectiveFrom: data.contributionPaise === undefined ? null : effectiveFrom,
      ...(input.batchId ? { batchId: input.batchId } : {}),
    },
    ip: input.ip,
  });

  const invite = await issueInvite(tx, {
    memberId: created.id,
    actorId: input.actorId,
    now,
    ip: input.ip,
  });
  return {
    member: { id: created.id, name: data.name, phone: data.phone, role: data.role },
    inviteToken: invite.token,
    inviteExpiresAt: invite.expiresAt,
  };
}

/**
 * Edit a member's name, phone, email or role. Only what actually changes is written, and the
 * audit row holds the previous values. The Chairman's role is fixed; the last active Vice Chairman or
 * Cashier cannot be moved to another role.
 */
export async function updateMember(
  tx: Tx,
  input: {
    memberId: string;
    actorId: string;
    changes: UpdateMemberInput;
    now?: Date;
    ip?: string | null;
  },
): Promise<void> {
  const now = input.now ?? new Date();
  await lockRoles(tx);

  const [member] = await tx
    .select()
    .from(members)
    .where(eq(members.id, input.memberId))
    .for("update");
  if (!member) throw new AppError("not_found", "That member does not exist.");

  const { changes } = input;
  const patch: Partial<typeof members.$inferInsert> = {};
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  const note = (key: "name" | "phone" | "email" | "role", value: string | null) => {
    if (value === member[key]) return;
    before[key] = member[key];
    after[key] = value;
    patch[key] = value as never;
  };

  if (changes.name !== undefined) note("name", changes.name);
  if (changes.phone !== undefined) note("phone", changes.phone);
  if (changes.email !== undefined) note("email", changes.email);
  const wanted = changes.roles ?? (changes.role !== undefined ? [changes.role] : undefined);
  let nextRoles: Role[] | null = null;
  if (wanted !== undefined) {
    if (member.role === "chairman") {
      throw new AppError("last_owner", "The Chairman's role cannot be changed.", { field: "role" });
    }
    const held = await rolesOf(tx, member.id, member.role);
    const set = [...new Set(wanted)].filter((r) => r !== "member") as Role[];
    nextRoles = set.length > 0 ? set : ["member"];
    const changed = nextRoles.length !== held.length || nextRoles.some((r) => !held.includes(r));
    if (changed) {
      await assertRoleKept(tx, member, "demote", nextRoles);
      const primary = highestRole(nextRoles);
      note("role", primary);
      before.roles = held;
      after.roles = nextRoles;
    } else {
      nextRoles = null;
    }
  }

  if (Object.keys(after).length === 0) return;

  await assertFree(tx, {
    phone: patch.phone ?? undefined,
    email: patch.email ?? undefined,
    exceptId: member.id,
  });
  try {
    await tx
      .update(members)
      .set({ ...patch, updatedAt: now })
      .where(eq(members.id, member.id));
    if (nextRoles) {
      await tx.delete(memberRoles).where(eq(memberRoles.memberId, member.id));
      const extras = nextRoles.filter((r) => r !== "member");
      if (extras.length > 0) {
        await tx.insert(memberRoles).values(extras.map((role) => ({ memberId: member.id, role })));
      }
    }
  } catch (error) {
    throw conflictFor(error) ?? error;
  }
  await audit.log(tx, {
    actorId: input.actorId,
    action: "member.update",
    entityType: "members",
    entityId: member.id,
    before,
    after,
    ip: input.ip,
  });
}

export interface DeactivationImpact {
  openLoans: number;
  unpaidDues: number;
}

/** What switching a member off leaves behind: loans still open and months not fully paid. */
export async function deactivationImpact(
  db: Db | Tx,
  memberId: string,
): Promise<DeactivationImpact> {
  const [loan] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(loans)
    .where(and(eq(loans.memberId, memberId), inArray(loans.status, OPEN_LOAN_STATUSES)));

  const dueRows = await db
    .select({ id: dues.id, amountDuePaise: dues.amountDuePaise })
    .from(dues)
    .where(eq(dues.memberId, memberId));
  let unpaidDues = 0;
  if (dueRows.length > 0) {
    const paidRows = await db
      .select({ dueId: paymentAllocations.dueId, paid: sum(paymentAllocations.amountPaise) })
      .from(paymentAllocations)
      .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
      .where(
        and(
          inArray(
            paymentAllocations.dueId,
            dueRows.map((row) => row.id),
          ),
          eq(paymentAllocations.kind, "due"),
          eq(payments.status, "verified"),
          isNull(paymentAllocations.reversedAt),
        ),
      )
      .groupBy(paymentAllocations.dueId);
    const paid = new Map(paidRows.map((row) => [row.dueId, Number(row.paid ?? 0)]));
    unpaidDues = dueRows.filter((row) => (paid.get(row.id) ?? 0) < row.amountDuePaise).length;
  }
  return { openLoans: loan?.n ?? 0, unpaidDues };
}

/**
 * Switch a member off after the group-level checks: never the last active Vice Chairman or
 * Cashier, and with open loans or unpaid months only when the caller passes `confirm`.
 */
export async function deactivateChecked(
  tx: Tx,
  input: { memberId: string; actorId: string; confirm?: boolean; now?: Date; ip?: string | null },
): Promise<{ endedSessions: number; impact: DeactivationImpact }> {
  await lockRoles(tx);
  const [member] = await tx
    .select({ id: members.id, role: members.role, status: members.status })
    .from(members)
    .where(eq(members.id, input.memberId))
    .for("update");
  if (!member) throw new AppError("not_found", "That member does not exist.");
  if (member.status === "inactive") {
    throw new AppError("wrong_state", "That member is already inactive.");
  }
  await assertRoleKept(tx, member, "deactivate");

  const impact = await deactivationImpact(tx, member.id);
  if ((impact.openLoans > 0 || impact.unpaidDues > 0) && !input.confirm) {
    throw new AppError(
      "wrong_state",
      "This member has open loans or unpaid dues. Confirm to deactivate anyway.",
      { field: "confirm" },
    );
  }
  const { endedSessions } = await deactivateMember(tx, {
    memberId: member.id,
    actorId: input.actorId,
    now: input.now,
    ip: input.ip,
  });
  return { endedSessions, impact };
}

/** Bring an inactive member back. They return to "active" if they ever joined, else "invited". */
export async function reactivateMember(
  tx: Tx,
  input: { memberId: string; actorId: string; now?: Date; ip?: string | null },
): Promise<{ status: "active" | "invited" }> {
  const now = input.now ?? new Date();
  await lockRoles(tx);
  const [member] = await tx
    .select()
    .from(members)
    .where(eq(members.id, input.memberId))
    .for("update");
  if (!member) throw new AppError("not_found", "That member does not exist.");
  if (member.status !== "inactive") {
    throw new AppError("wrong_state", "Only an inactive member can be reactivated.");
  }
  const status = member.passwordHash ? "active" : "invited";
  await tx.update(members).set({ status, updatedAt: now }).where(eq(members.id, member.id));
  await audit.log(tx, {
    actorId: input.actorId,
    action: "member.reactivate",
    entityType: "members",
    entityId: member.id,
    before: { status: member.status },
    after: { status },
    ip: input.ip,
  });
  return { status };
}
