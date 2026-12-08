import { z } from "zod";

export const AUDIT_ENTITIES = [
  "payments",
  "loans",
  "expenses",
  "members",
  "corrections",
  "settings",
  "logins",
] as const;
export type AuditEntity = (typeof AUDIT_ENTITIES)[number];

const day = z.iso.date("Enter a date, like 2026-12-03.");

/**
 * `GET /api/audit`. `actor` is honoured only for the Chairman and Vice Chairman; everyone else always
 * gets their own actions.
 */
export const auditQuerySchema = z.object({
  entity: z.enum(AUDIT_ENTITIES, { error: "Choose what to look at." }).optional(),
  actor: z.uuid("That member id is not valid.").optional(),
  from: day.optional(),
  to: day.optional(),
  before: z.string().max(100).optional(),
});
