import { withHandler } from "@/lib/http/handler";
import { duesSummary } from "@/lib/services/dues";
import { duesSummaryQuerySchema } from "@/lib/validation/dues.schema";

/** GET /api/dues/summary?period=YYYY-MM: expected, collected, pending and overdue. A member gets their own numbers. */
export const GET = withHandler(async ({ requireSession, query, db }) => {
  const session = await requireSession();
  const { period } = query(duesSummaryQuerySchema);
  return duesSummary(db, { viewer: { id: session.memberId, role: session.role }, period });
});
