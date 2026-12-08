import { requireRole } from "@/lib/auth/guards";
import { STAFF_ROLES } from "@/lib/auth/roles";
import { withHandler } from "@/lib/http/handler";
import { expenseRegisterReport } from "@/lib/services/reports-more";
import { expenseRegisterQuerySchema } from "@/lib/validation/report.schema";
/** GET /api/reports/expense-register?from=&to=&category=&status=: Chairman, Vice Chairman and Cashier. */
export const GET = withHandler(async ({ requireSession, query, db }) => {
  const session = await requireSession();
  requireRole(session, STAFF_ROLES);
  const filters = query(expenseRegisterQuerySchema);
  return expenseRegisterReport(db, {
    viewer: { id: session.memberId, role: session.role },
    ...filters,
  });
});
