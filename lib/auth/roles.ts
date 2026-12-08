export const ROLES = ["chairman", "vice_chairman", "cashier", "member"] as const;
export type Role = (typeof ROLES)[number];

/** Roles that may see every member's records (members see only their own: ROLE-05). */
export const STAFF_ROLES: readonly Role[] = ["chairman", "vice_chairman", "cashier"];

/** The leaders: they read everything and take part in approvals. */
export const LEADER_ROLES: readonly Role[] = ["chairman", "vice_chairman"];

export const isLeader = (role: Role): boolean => role === "chairman" || role === "vice_chairman";
