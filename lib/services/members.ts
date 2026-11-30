import { and, eq, gt, isNull, ne } from "drizzle-orm";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import type { Session } from "@/lib/auth/session";
import type { Tx } from "@/lib/db/client";
import { invites, members, sessions } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";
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
 * the change is audited. Nothing else about the member is touched (history stays). The Owner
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
  if (member.role === "owner") {
    throw new AppError("last_owner", "The Owner cannot be deactivated.");
  }

  await tx
    .update(members)
    .set({ status: "inactive", updatedAt: now })
    .where(eq(members.id, member.id));
  const ended = await tx
    .delete(sessions)
    .where(eq(sessions.memberId, member.id))
    .returning({ id: sessions.id });
  await tx
    .update(invites)
    .set({ expiresAt: now })
    .where(
      and(eq(invites.memberId, member.id), isNull(invites.usedAt), gt(invites.expiresAt, now)),
    );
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
