import { withHandler } from "@/lib/http/handler";
import { getLoanDetail } from "@/lib/services/loans";
import { loanParamsSchema } from "@/lib/validation/loan.schema";

/** GET /api/loans/:id: schedule, repayments and what is owed. A member can open only their own. */
export const GET = withHandler<{ id: string }>(async ({ requireSession, params, db }) => {
  const session = await requireSession();
  const { id } = loanParamsSchema.parse(params);
  return getLoanDetail(db, { id: session.memberId, role: session.role }, id);
});
