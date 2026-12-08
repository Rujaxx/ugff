import { and, eq, gt, isNull } from "drizzle-orm";
import { hashPassword } from "@/lib/auth/password";
import type { Role } from "@/lib/auth/roles";
import { createSession, deleteAllSessions } from "@/lib/auth/session";
import { generateToken, hashToken } from "@/lib/auth/tokens";
import { istParts } from "@/lib/dates";
import type { Db, Tx } from "@/lib/db/client";
import { invites, members } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";

/**
 * What a link is for. The same one-time link joins a new member or, for someone who has already
 * joined, sets a new password (AUTH-06). It follows from the member's status, so it is not stored.
 * The Chairman never gets a link once joined: their recovery is `setup:chairman`.
 */
export type InvitePurpose = "join" | "reset";

function purposeFor(member: { status: string; role: string }): InvitePurpose | null {
  if (member.status === "invited") return "join";
  if (member.status === "active" && member.role !== "chairman") return "reset";
  return null;
}

/** Make every unused link of a member stop working now. Returns how many there were. */
export async function cancelOpenInvites(tx: Tx, memberId: string, now: Date): Promise<number> {
  const cancelled = await tx
    .update(invites)
    .set({ expiresAt: now })
    .where(and(eq(invites.memberId, memberId), isNull(invites.usedAt), gt(invites.expiresAt, now)))
    .returning({ id: invites.id });
  return cancelled.length;
}

/** An invite link works once and for seven days. */
export const INVITE_DAYS = 7;
const DAY_MS = 86_400_000;

export interface IssueInviteInput {
  memberId: string;
  /** The Chairman creating the invite (the route has already checked the role). */
  actorId: string;
  now?: Date;
  ip?: string | null;
}

/**
 * Create a fresh link: an invite for a member who has not joined yet, or a password reset for one
 * who has. The old password keeps working until the link is used. Any earlier unused link for the
 * same member is cancelled, so only the newest one ever works. Only the hash of the token is
 * stored; the token itself is returned once, for the link.
 */
export async function issueInvite(
  tx: Tx,
  input: IssueInviteInput,
): Promise<{ token: string; expiresAt: Date }> {
  const now = input.now ?? new Date();

  const [member] = await tx
    .select({ id: members.id, status: members.status, role: members.role })
    .from(members)
    .where(eq(members.id, input.memberId))
    .for("update");
  if (!member) throw new AppError("not_found", "That member does not exist.");
  const purpose = purposeFor(member);
  if (!purpose) {
    throw new AppError(
      "wrong_state",
      "A link cannot be created for an inactive member or for the Chairman.",
    );
  }

  const cancelled = await cancelOpenInvites(tx, member.id, now);

  const { token, hash } = generateToken();
  const expiresAt = new Date(now.getTime() + INVITE_DAYS * DAY_MS);
  const [created] = await tx
    .insert(invites)
    .values({ memberId: member.id, tokenHash: hash, expiresAt, createdBy: input.actorId })
    .returning({ id: invites.id });

  await audit.log(tx, {
    actorId: input.actorId,
    action: purpose === "join" ? "invite.create" : "password.reset_link",
    entityType: "members",
    entityId: member.id,
    after: { inviteId: created.id, expiresAt, cancelledInvites: cancelled },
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
 * Use a link: set the member's password and language, mark the link used and sign them in. A new
 * member is activated; for a password reset every other session ends first. Unknown, used and
 * expired tokens each fail with their own clear error. The invite row is locked, so two people
 * opening the same link cannot both succeed.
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
  const purpose = member ? purposeFor(member) : null;
  if (!member || !purpose) {
    throw new AppError("wrong_state", "This invite can no longer be used. Ask for a new one.");
  }

  const passwordHash = await hashPassword(input.password);
  const today = istParts(now);
  const joinedOn =
    purpose === "join"
      ? (member.joinedOn ??
        `${today.year}-${String(today.month).padStart(2, "0")}-${String(today.day).padStart(2, "0")}`)
      : member.joinedOn;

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

  // Whoever knew the old password, or still holds a signed-in phone, is signed out.
  const endedSessions = purpose === "reset" ? await deleteAllSessions(tx, member.id) : 0;
  const session = await createSession(tx, member.id, { userAgent: input.userAgent, now });
  await audit.log(tx, {
    actorId: member.id,
    action: purpose === "join" ? "invite.accept" : "password.reset",
    entityType: "members",
    entityId: member.id,
    before: { status: member.status },
    after: {
      status: "active",
      language: input.language,
      inviteId: invite.id,
      ...(purpose === "reset" ? { endedSessions } : {}),
    },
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

export type InviteCheck =
  { state: "ok"; name: string; purpose: InvitePurpose } | { state: "invalid" | "used" | "expired" };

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
      role: members.role,
    })
    .from(invites)
    .innerJoin(members, eq(members.id, invites.memberId))
    .where(eq(invites.tokenHash, hashToken(token)));
  if (!row) return { state: "invalid" };
  if (row.usedAt) return { state: "used" };
  if (row.expiresAt <= now) return { state: "expired" };
  const purpose = purposeFor(row);
  if (!purpose) return { state: "invalid" };
  return { state: "ok", name: row.name, purpose };
}
