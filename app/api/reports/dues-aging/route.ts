import { requireRole } from "@/lib/auth/guards";
import { STAFF_ROLES } from "@/lib/auth/roles";
import { withHandler } from "@/lib/http/handler";
import { duesAgingReport } from "@/lib/services/reports-more";

/** GET /api/reports/dues-aging: Chairman, Vice Chairman and Cashier. */
export const GET = withHandler(async ({ requireSession, db }) => {
  const session = await requireSession();
  requireRole(session, STAFF_ROLES);
  return duesAgingReport(db, { viewer: { id: session.memberId, role: session.role } });
});
