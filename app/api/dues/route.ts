import { withHandler } from "@/lib/http/handler";
import { listDues } from "@/lib/services/dues";
import { duesQuerySchema } from "@/lib/validation/dues.schema";

/**
 * GET /api/dues?period=YYYY-MM&memberId=: dues with paid amount, balance and status. The Chairman,
 * Vice Chairman and Cashier see everyone; a member sees only their own (a different memberId is
 * ignored). Missing dues for the month are created first.
 */
export const GET = withHandler(async ({ requireSession, query, db }) => {
  const session = await requireSession();
  const { period, memberId } = query(duesQuerySchema);
  return listDues(db, {
    viewer: { id: session.memberId, role: session.role },
    period,
    memberId,
  });
});
