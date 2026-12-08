import { STAFF_ROLES, type Role } from "@/lib/auth/roles";
import type { Session } from "@/lib/auth/session";
import { AppError } from "@/lib/http/errors";

/** 403 unless the session's role is one of `roles`. Call after the session check (401 first). */
export function requireRole(session: Session, roles: readonly Role[]): void {
  if (!roles.includes(session.role)) {
    throw new AppError("forbidden", "You are not allowed to do this.");
  }
}

/**
 * 403 unless the record belongs to the signed-in member. Staff roles (chairman, vice_chairman,
 * cashier) may see any member's record; pass `staffRoles` to narrow or widen that.
 */
export function requireOwnRecord(
  session: Session,
  recordMemberId: string,
  staffRoles: readonly Role[] = STAFF_ROLES,
): void {
  if (session.memberId === recordMemberId) return;
  if (staffRoles.includes(session.role)) return;
  throw new AppError("forbidden", "You can only see your own records.");
}
