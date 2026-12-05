import { withHandler } from "@/lib/http/handler";
import { getExpense } from "@/lib/services/expenses";
import { expenseParamsSchema } from "@/lib/validation/expense.schema";

/** GET /api/expenses/:id. A member can read only their own. */
export const GET = withHandler<{ id: string }>(async ({ requireSession, params, db }) => {
  const session = await requireSession();
  const { id } = expenseParamsSchema.parse(params);
  return getExpense(db, { id: session.memberId, role: session.role }, id);
});
