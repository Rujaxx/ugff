import { and, eq, gt, isNull } from "drizzle-orm";
import { hashPassword } from "@/lib/auth/password";
import type { Role } from "@/lib/auth/roles";
import { createSession } from "@/lib/auth/session";
import { generateToken, hashToken } from "@/lib/auth/tokens";
import { istParts } from "@/lib/dates";
import type { Db, Tx } from "@/lib/db/client";
import { invites, members } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";

/** An invite link works once and for seven days. */
export const INVITE_DAYS = 7;
const DAY_MS = 86_400_000;

export interface IssueInviteInput {
  memberId: string;
  /** The Owner creating the invite (the route has already checked the role). */
  actorId: string;
  now?: Date;
  ip?: string | null;
}

/**
 * Create a fresh invite for a member who has not joined yet. Any earlier unused invite for the
 * same member is cancelled (expired on the spot), so only the newest link ever works. Only the
 * hash of the token is stored; the token itself is returned once, for the link.
 */
export async function issueInvite(
  tx: Tx,
  input: IssueInviteInput,
): Promise<{ token: string; expiresAt: Date }> {
  const now = input.now ?? new Date();

  const [member] = await tx
    .select({ id: members.id, status: members.status })
    .from(members)
    .where(eq(members.id, input.memberId))
    .for("update");
  if (!member) throw new AppError("not_found", "That member does not exist.");
  if (member.status !== "invited") {
    throw new AppError("wrong_state", "Only a member who has not joined yet can be invited.");
  }

  const cancelled = await tx
    .update(invites)
    .set({ expiresAt: now })
    .where(and(eq(invites.memberId, member.id), isNull(invites.usedAt), gt(invites.expiresAt, now)))
    .returning({ id: invites.id });

  const { token, hash } = generateToken();
  const expiresAt = new Date(now.getTime() + INVITE_DAYS * DAY_MS);
  const [created] = await tx
    .insert(invites)
    .values({ memberId: member.id, tokenHash: hash, expiresAt, createdBy: input.actorId })
    .returning({ id: invites.id });

  await audit.log(tx, {
    actorId: input.actorId,
    action: "invite.create",
    entityType: "members",
    entityId: member.id,
    after: { inviteId: created.id, expiresAt, cancelledInvites: cancelled.length },
    ip: input.ip,
  });
  return { token, expiresAt };
}

export interface AcceptInviteInput {
  token: string;
  password: string;
  language: "en" | "hi";
  now?: Date;
  ip?: string | null;
  userAgent?: string | null;
}

export interface AcceptInviteResult {
  token: string;
  expiresAt: Date;
  member: { id: string; name: string; role: Role; language: "en" | "hi" };
}

/**
 * Use an invite: set the member's password and language, activate them, mark the invite used
 * and sign them in. Unknown, used and expired tokens each fail with their own clear error. The
 * invite row is locked, so two people opening the same link cannot both succeed.
 */
export async function acceptInvite(tx: Tx, input: AcceptInviteInput): Promise<AcceptInviteResult> {
  const now = input.now ?? new Date();

  const [invite] = await tx
    .select()
    .from(invites)
    .where(eq(invites.tokenHash, hashToken(input.token)))
    .for("update");
  if (!invite) {
    throw new AppError("invite_invalid", "This invite link is not valid. Ask for a new one.");
  }
  if (invite.usedAt) {
    throw new AppError(
      "invite_used",
      "This invite link has already been used. Sign in, or ask for a new link.",
    );
  }
  if (invite.expiresAt <= now) {
    throw new AppError("invite_expired", "This invite link has expired. Ask for a new one.");
  }

  const [member] = await tx
    .select()
    .from(members)
    .where(eq(members.id, invite.memberId))
    .for("update");
  if (!member || member.status !== "invited") {
    throw new AppError("wrong_state", "This invite can no longer be used. Ask for a new one.");
  }

  const passwordHash = await hashPassword(input.password);
  const joined = istParts(now);
  const joinedOn =
    member.joinedOn ??
    `${joined.year}-${String(joined.month).padStart(2, "0")}-${String(joined.day).padStart(2, "0")}`;

  await tx
    .update(members)
    .set({
      passwordHash,
      language: input.language,
      status: "active",
      joinedOn,
      mustChangePassword: 0,
      failedLogins: 0,
      lockedUntil: null,
      updatedAt: now,
    })
    .where(eq(members.id, member.id));
  await tx.update(invites).set({ usedAt: now }).where(eq(invites.id, invite.id));

  const session = await createSession(tx, member.id, { userAgent: input.userAgent, now });
  await audit.log(tx, {
    actorId: member.id,
    action: "invite.accept",
    entityType: "members",
    entityId: member.id,
    before: { status: member.status },
    after: { status: "active", language: input.language, inviteId: invite.id },
    ip: input.ip,
  });
  return {
    token: session.token,
    expiresAt: session.expiresAt,
    member: {
      id: member.id,
      name: member.name,
      role: member.role as Role,
      language: input.language,
    },
  };
}

export type InviteCheck = { state: "ok"; name: string } | { state: "invalid" | "used" | "expired" };

/**
 * Look at an invite link without using it, so the page can greet the member or explain why the
 * link no longer works. Read-only; the real checks run again, under a lock, when it is accepted.
 */
export async function inspectInvite(db: Db, token: string, now = new Date()): Promise<InviteCheck> {
  const [row] = await db
    .select({
      usedAt: invites.usedAt,
      expiresAt: invites.expiresAt,
      name: members.name,
      status: members.status,
    })
    .from(invites)
    .innerJoin(members, eq(members.id, invites.memberId))
    .where(eq(invites.tokenHash, hashToken(token)));
  if (!row) return { state: "invalid" };
  if (row.usedAt) return { state: "used" };
  if (row.expiresAt <= now) return { state: "expired" };
  if (row.status !== "invited") return { state: "invalid" };
  return { state: "ok", name: row.name };
}
