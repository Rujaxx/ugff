import type { Role } from "@/lib/auth/roles";

/**
 * Who decides a loan or expense request (ROLE-03, Release 3): the Chairman, for everyone,
 * including their own (a Chairman's own decision is flagged in the audit log). The Vice Chairman
 * may also decide anyone else's except another Vice Chairman's; until T16.4 holds those
 * decisions for the Chairman they take effect straight away.
 */
export const approverRoleFor = (): "chairman" => "chairman";

export function mayDecide(
  viewer: { id: string; role: Role },
  requester: { id: string; role: Role },
): boolean {
  if (viewer.role === "chairman") return true;
  return (
    viewer.role === "vice_chairman" &&
    viewer.id !== requester.id &&
    requester.role !== "vice_chairman"
  );
}
