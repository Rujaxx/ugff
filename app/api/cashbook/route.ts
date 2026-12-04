import { requireRole } from "@/lib/auth/guards";
import { STAFF_ROLES } from "@/lib/auth/roles";
import { withHandler } from "@/lib/http/handler";
import { listCashbook } from "@/lib/services/cashbook";
import { cashbookQuerySchema } from "@/lib/validation/cashbook.schema";

/** GET /api/cashbook?account=&from=&to=: one account's entries with a running balance. */
export const GET = withHandler(async ({ requireSession, query, db }) => {
  const session = await requireSession();
  requireRole(session, STAFF_ROLES);
  const filters = query(cashbookQuerySchema);
  return listCashbook(db, { viewer: { id: session.memberId, role: session.role }, ...filters });
});
