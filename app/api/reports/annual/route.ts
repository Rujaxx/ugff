import { requireRole } from "@/lib/auth/guards";
import { STAFF_ROLES } from "@/lib/auth/roles";
import { withHandler } from "@/lib/http/handler";
import { annualReport } from "@/lib/services/reports-more";
import { annualQuerySchema } from "@/lib/validation/report.schema";
/** GET /api/reports/annual?year=: Chairman, Vice Chairman and Cashier. */
export const GET = withHandler(async ({ requireSession, query, db }) => {
  const session = await requireSession();
  requireRole(session, STAFF_ROLES);
  const filters = query(annualQuerySchema);
  return annualReport(db, { viewer: { id: session.memberId, role: session.role }, ...filters });
});
