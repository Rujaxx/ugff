import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { getInvestment } from "@/lib/services/investments";
import { investmentParamsSchema } from "@/lib/validation/investment.schema";

/** GET /api/investments/:id: one investment with its history. Staff only. */
export const GET = withHandler<{ id: string }>(async ({ requireSession, params, db }) => {
  const session = await requireSession();
  requireRole(session, ["chairman", "vice_chairman", "cashier"]);
  const { id } = investmentParamsSchema.parse(params);
  return getInvestment(db, { viewer: { id: session.memberId, role: session.role }, id });
});
