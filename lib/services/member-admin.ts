import { and, eq, inArray, isNull, ne, sql, sum } from "drizzle-orm";
import { currentPeriod, monthKey } from "@/lib/dates";
import type { Db, Tx } from "@/lib/db/client";
import {
  contributionRules,
  dues,
  loans,
  members,
  paymentAllocations,
  payments,
} from "@/lib/db/schema";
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

/** Would taking this active member out of their role leave the group without one? */
async function assertRoleKept(
  tx: Tx,
  member: { id: string; role: string; status: string },
  action: "demote" | "deactivate",
): Promise<void> {
  if (member.status !== "active" || !KEPT_ROLES.includes(member.role)) return;
  if (member.role === "chairman") {
    throw new AppError(
      "last_owner",
      action === "demote"
        ? "The Chairman's role cannot be changed."
        : "The Chairman cannot be deactivated.",
    );
  }
  const [others] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(members)
    .where(
      and(eq(members.role, member.role), eq(members.status, "active"), ne(members.id, member.id)),
    );
  if ((others?.n ?? 0) === 0) {
    throw new AppError(
      "last_role",
      `The group must keep an active ${member.role}. Make someone else ${member.role} first.`,
    );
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
  if (changes.role !== undefined) {
    if (member.role === "chairman") {
      throw new AppError("last_owner", "The Chairman's role cannot be changed.", { field: "role" });
    }
    if (changes.role !== member.role) await assertRoleKept(tx, member, "demote");
    note("role", changes.role);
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
