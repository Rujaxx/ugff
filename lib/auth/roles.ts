export const ROLES = ["chairman", "vice_chairman", "cashier", "member"] as const;
export type Role = (typeof ROLES)[number];

/** Roles that may see every member's records (members see only their own: ROLE-05). */
export const STAFF_ROLES: readonly Role[] = ["chairman", "vice_chairman", "cashier"];

/** The leaders: they read everything and take part in approvals. */
export const LEADER_ROLES: readonly Role[] = ["chairman", "vice_chairman"];

/** Highest first: the one a person with several roles is shown and checked as. */
const RANK: Record<Role, number> = { chairman: 0, vice_chairman: 1, cashier: 2, member: 3 };

export function highestRole(roles: readonly Role[]): Role {
  return roles.reduce<Role>((best, role) => (RANK[role] < RANK[best] ? role : best), "member");
}

/** Does this set of roles include one of `wanted`? */
export const holdsAny = (roles: readonly Role[], wanted: readonly Role[]): boolean =>
  roles.some((role) => wanted.includes(role));

export const isLeader = (role: Role): boolean => role === "chairman" || role === "vice_chairman";
