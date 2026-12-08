import { requireRole } from "@/lib/auth/guards";
import { STAFF_ROLES } from "@/lib/auth/roles";
import { withHandler } from "@/lib/http/handler";
import { listClosings } from "@/lib/services/closing";

/** GET /api/closing: every month with where its closing stands. Chairman, Vice Chairman, Cashier. */
export const GET = withHandler(async ({ requireSession, db }) => {
  const session = await requireSession();
  requireRole(session, STAFF_ROLES);
  const periods = await listClosings(db, {
    viewer: { id: session.memberId, role: session.role },
  });
  return { periods };
});
