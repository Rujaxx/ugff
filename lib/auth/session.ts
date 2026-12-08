import { and, eq, gt, isNull } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db/client";
import { memberRoles, members, sessions } from "@/lib/db/schema";
import { generateToken, hashToken } from "@/lib/auth/tokens";
import { highestRole, type Role } from "@/lib/auth/roles";
import { loadConfig } from "@/lib/config";

type Executor = Db | Tx;

export const SESSION_COOKIE = "ugff_session";
export const SESSION_DAYS = 14;
const DAY_MS = 86_400_000;
/** `last_seen_at` is refreshed at most this often, to avoid a write on every request. */
const TOUCH_AFTER_MS = 5 * 60_000;

export interface Session {
  id: string;
  memberId: string;
  /** The highest role held; access is the union of `roles`. */
  role: Role;
  /** Every role held: the main one first, then any extra. */
  roles: Role[];
  name: string;
  language: "en" | "hi";
}

/** Start a session. Only the hash of the returned token is stored. */
export async function createSession(
  db: Executor,
  memberId: string,
  options: { userAgent?: string | null; now?: Date } = {},
): Promise<{ token: string; expiresAt: Date }> {
  const { token, hash } = generateToken();
  const now = options.now ?? new Date();
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * DAY_MS);
  await db.insert(sessions).values({
    memberId,
    tokenHash: hash,
    expiresAt,
    userAgent: options.userAgent?.slice(0, 300) ?? null,
  });
  return { token, expiresAt };
}

/** The session for a presented token, or null if unknown, expired, revoked or the member is not active. */
export async function readSession(
  db: Executor,
  token: string,
  now: Date = new Date(),
): Promise<Session | null> {
  if (!token) return null;
  const [row] = await db
    .select({
      id: sessions.id,
      lastSeenAt: sessions.lastSeenAt,
      memberId: members.id,
      role: members.role,
      name: members.name,
      language: members.language,
    })
    .from(sessions)
    .innerJoin(members, eq(members.id, sessions.memberId))
    .where(
      and(
        eq(sessions.tokenHash, hashToken(token)),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, now),
        eq(members.status, "active"),
      ),
    )
    .limit(1);
  if (!row) return null;

  if (now.getTime() - row.lastSeenAt.getTime() > TOUCH_AFTER_MS) {
    await db.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.id, row.id));
  }
  const extra = await db
    .select({ role: memberRoles.role })
    .from(memberRoles)
    .where(eq(memberRoles.memberId, row.memberId));
  const roles = [row.role as Role, ...extra.map((r) => r.role as Role)].filter(
    (role, i, all) => all.indexOf(role) === i,
  );
  return {
    id: row.id,
    memberId: row.memberId,
    role: highestRole(roles),
    roles,
    name: row.name,
    language: row.language as "en" | "hi",
  };
}

/** A member's roles as a session shows them, for running a held change as them. */
export async function sessionOfMember(db: Executor, memberId: string): Promise<Session | null> {
  const [row] = await db
    .select({ id: members.id, role: members.role, name: members.name, language: members.language })
    .from(members)
    .where(and(eq(members.id, memberId), eq(members.status, "active")));
  if (!row) return null;
  const extra = await db
    .select({ role: memberRoles.role })
    .from(memberRoles)
    .where(eq(memberRoles.memberId, row.id));
  const roles = [row.role as Role, ...extra.map((r) => r.role as Role)].filter(
    (role, i, all) => all.indexOf(role) === i,
  );
  return {
    id: "held",
    memberId: row.id,
    role: highestRole(roles),
    roles,
    name: row.name,
    language: row.language as "en" | "hi",
  };
}

/** Logout: the row is deleted, so the token stops working immediately. */
export async function deleteSession(db: Executor, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
}

/** End every session of a member (deactivation, password change). Returns how many ended. */
export async function deleteAllSessions(db: Executor, memberId: string): Promise<number> {
  const removed = await db
    .delete(sessions)
    .where(eq(sessions.memberId, memberId))
    .returning({ id: sessions.id });
  return removed.length;
}

/**
 * `Secure` everywhere except `next dev`: a phone that opens the dev server by IP over plain HTTP
 * would silently drop a Secure cookie, so every login would look expired. Production, tests and
 * `next start` keep it.
 */
function cookieFlags(): string {
  return `Path=/; HttpOnly; ${loadConfig().NODE_ENV === "development" ? "" : "Secure; "}SameSite=Lax`;
}
/** The Set-Cookie value that logs the browser in. */
export function sessionCookie(token: string, expiresAt: Date): string {
  return (
    `${SESSION_COOKIE}=${token}; ${cookieFlags()}; Max-Age=${SESSION_DAYS * 86_400}; ` +
    `Expires=${expiresAt.toUTCString()}`
  );
}

/** The Set-Cookie value that logs the browser out. */
export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; ${cookieFlags()}; Max-Age=0; Expires=${new Date(0).toUTCString()}`;
}

/** Pull the session token out of a Cookie request header. */
export function tokenFromCookieHeader(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE) return rest.join("=") || null;
  }
  return null;
}
