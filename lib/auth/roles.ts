export const ROLES = ["owner", "president", "cashier", "member"] as const;
export type Role = (typeof ROLES)[number];

/** Roles that may see every member's records (members see only their own: ROLE-05). */
export const STAFF_ROLES: readonly Role[] = ["owner", "president", "cashier"];
