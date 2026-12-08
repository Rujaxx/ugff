import { requireRole } from "@/lib/auth/guards";
import { STAFF_ROLES } from "@/lib/auth/roles";
import { withHandler } from "@/lib/http/handler";
import { loanRegisterReport } from "@/lib/services/reports-more";
import { loanRegisterQuerySchema } from "@/lib/validation/report.schema";
/** GET /api/reports/loan-register?status=: Chairman, Vice Chairman and Cashier. */
export const GET = withHandler(async ({ requireSession, query, db }) => {
  const session = await requireSession();
  requireRole(session, STAFF_ROLES);
  const filters = query(loanRegisterQuerySchema);
  return loanRegisterReport(db, {
    viewer: { id: session.memberId, role: session.role },
    ...filters,
  });
});
