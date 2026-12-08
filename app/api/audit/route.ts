import { withHandler } from "@/lib/http/handler";
import { listAudit } from "@/lib/services/audit-log";
import { auditQuerySchema } from "@/lib/validation/audit.schema";

/**
 * GET /api/audit?entity=&actor=&from=&to=&before=: the Chairman sees all, the Vice Chairman loans,
 * expenses, payments, corrections and member changes, everyone else only their own actions.
 */
export const GET = withHandler(async ({ requireSession, query, db }) => {
  const session = await requireSession();
  const { actor, ...filters } = query(auditQuerySchema);
  return listAudit(db, {
    viewer: { id: session.memberId, role: session.role },
    actorId: actor,
    ...filters,
  });
});
