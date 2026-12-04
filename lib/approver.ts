import type { Role } from "@/lib/auth/roles";

/**
 * Who decides a loan or expense request (ROLE-03): the President for everyone, except the
 * President's own, which the Owner decides. Nobody decides their own.
 */
export const approverRoleFor = (requester: Role): "president" | "owner" =>
  requester === "president" ? "owner" : "president";

export function mayDecide(
  viewer: { id: string; role: Role },
  requester: { id: string; role: Role },
): boolean {
  return viewer.id !== requester.id && viewer.role === approverRoleFor(requester.role);
}
