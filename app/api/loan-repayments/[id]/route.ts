import { withHandler } from "@/lib/http/handler";
import { getRepayment } from "@/lib/services/loan-repayments";
import { repaymentParamsSchema } from "@/lib/validation/loan.schema";

/** GET /api/loan-repayments/:id. A member can read only one on their own loan. */
export const GET = withHandler<{ id: string }>(async ({ requireSession, params, db }) => {
  const session = await requireSession();
  const { id } = repaymentParamsSchema.parse(params);
  return getRepayment(db, { id: session.memberId, role: session.role }, id);
});
