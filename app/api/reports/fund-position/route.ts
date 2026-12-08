import { requireRole } from "@/lib/auth/guards";
import { STAFF_ROLES } from "@/lib/auth/roles";
import { withHandler } from "@/lib/http/handler";
import { fundPositionReport } from "@/lib/services/reports";
import { fundPositionQuerySchema } from "@/lib/validation/report.schema";

/** GET /api/reports/fund-position?from=&to=: Chairman, Vice Chairman and Cashier. */
export const GET = withHandler(async ({ requireSession, query, db }) => {
  const session = await requireSession();
  requireRole(session, STAFF_ROLES);
  const filters = query(fundPositionQuerySchema);
  return fundPositionReport(db, {
    viewer: { id: session.memberId, role: session.role },
    ...filters,
  });
});
