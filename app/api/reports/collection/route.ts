import { requireRole } from "@/lib/auth/guards";
import { STAFF_ROLES } from "@/lib/auth/roles";
import { withHandler } from "@/lib/http/handler";
import { collectionReport } from "@/lib/services/reports";
import { collectionQuerySchema } from "@/lib/validation/report.schema";

/** GET /api/reports/collection?period=: Chairman, Vice Chairman and Cashier. */
export const GET = withHandler(async ({ requireSession, query, db }) => {
  const session = await requireSession();
  requireRole(session, STAFF_ROLES);
  const filters = query(collectionQuerySchema);
  return collectionReport(db, { viewer: { id: session.memberId, role: session.role }, ...filters });
});
