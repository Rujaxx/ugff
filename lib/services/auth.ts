import { eq } from "drizzle-orm";
import { verifyAgainstNothing, verifyPassword } from "@/lib/auth/password";
import type { Role } from "@/lib/auth/roles";
import { createSession, deleteSession, type Session } from "@/lib/auth/session";
import type { Tx } from "@/lib/db/client";
import { members } from "@/lib/db/schema";
import { audit } from "@/lib/services/audit";
import { normalizePhone } from "@/lib/validation/phone";

/** Five wrong passwords lock the phone number for fifteen minutes (AUTH-04). */
export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MINUTES = 15;

export interface LoginInput {
  phone: string;
  password: string;
  now?: Date;
  ip?: string | null;
  userAgent?: string | null;
}

export type LoginResult =
  | {
      ok: true;
      token: string;
      expiresAt: Date;
      member: { id: string; name: string; role: Role; language: "en" | "hi" };
    }
  | { ok: false; reason: "invalid" }
  | { ok: false; reason: "locked"; lockedUntil: Date };

/**
 * Check a phone number and password. Bad credentials are returned as a value, not thrown, so
 * the caller's transaction commits the failed-attempt counter and its audit row.
 *
 * - Unknown phone, inactive member, member without a password and wrong password all give the
 *   same `invalid` result, and all spend about the same time hashing.
 * - The member row is locked for the whole check, so parallel guesses queue up and cannot
 *   beat the limit.
 * - Unknown phone numbers are not audited: there is no member to attribute them to, and the
 *   audit table can never be pruned, so anyone could fill it.
 */
export async function login(tx: Tx, input: LoginInput): Promise<LoginResult> {
  const now = input.now ?? new Date();
  const phone = normalizePhone(input.phone);

  const [member] = phone
    ? await tx.select().from(members).where(eq(members.phone, phone)).for("update")
    : [];

  if (!member || member.status !== "active" || !member.passwordHash) {
    await verifyAgainstNothing(input.password);
    return { ok: false, reason: "invalid" };
  }

  if (member.lockedUntil && member.lockedUntil > now) {
    return { ok: false, reason: "locked", lockedUntil: member.lockedUntil };
  }

  if (!(await verifyPassword(member.passwordHash, input.password))) {
    const failed = member.failedLogins + 1;
    if (failed >= MAX_FAILED_LOGINS) {
      const lockedUntil = new Date(now.getTime() + LOCKOUT_MINUTES * 60_000);
      // The counter restarts from zero when the lock ends.
      await tx
        .update(members)
        .set({ failedLogins: 0, lockedUntil, updatedAt: now })
        .where(eq(members.id, member.id));
      await audit.log(tx, {
        actorId: member.id,
        action: "auth.login_failed",
        entityType: "members",
        entityId: member.id,
        after: { failedLogins: failed },
        ip: input.ip,
      });
      await audit.log(tx, {
        actorId: member.id,
        action: "auth.locked",
        entityType: "members",
        entityId: member.id,
        after: { lockedUntil },
        ip: input.ip,
      });
      return { ok: false, reason: "locked", lockedUntil };
    }
    await tx
      .update(members)
      .set({ failedLogins: failed, updatedAt: now })
      .where(eq(members.id, member.id));
    await audit.log(tx, {
      actorId: member.id,
      action: "auth.login_failed",
      entityType: "members",
      entityId: member.id,
      after: { failedLogins: failed },
      ip: input.ip,
    });
    return { ok: false, reason: "invalid" };
  }

  await tx
    .update(members)
    .set({ failedLogins: 0, lockedUntil: null, updatedAt: now })
    .where(eq(members.id, member.id));
  const { token, expiresAt } = await createSession(tx, member.id, {
    userAgent: input.userAgent,
    now,
  });
  await audit.log(tx, {
    actorId: member.id,
    action: "auth.login",
    entityType: "members",
    entityId: member.id,
    ip: input.ip,
  });
  return {
    ok: true,
    token,
    expiresAt,
    member: {
      id: member.id,
      name: member.name,
      role: member.role as Role,
      language: member.language as "en" | "hi",
    },
  };
}

/** End the session behind `token` and record who did it. */
export async function logout(
  tx: Tx,
  session: Session,
  token: string,
  options: { ip?: string | null } = {},
): Promise<void> {
  await deleteSession(tx, token);
  await audit.log(tx, {
    actorId: session.memberId,
    action: "auth.logout",
    entityType: "members",
    entityId: session.memberId,
    ip: options.ip,
  });
}
