import { withHandler } from "@/lib/http/handler";
import { cancelExpense } from "@/lib/services/expenses";
import { expenseParamsSchema } from "@/lib/validation/expense.schema";

/** POST /api/expenses/:id/cancel: the submitter, while it is still waiting. */
export const POST = withHandler<{ id: string }>(async ({ requireSession, params, db, ip }) => {
  const session = await requireSession();
  const { id } = expenseParamsSchema.parse(params);
  const expense = await db.transaction((tx) =>
    cancelExpense(tx, { actor: { id: session.memberId, role: session.role }, expenseId: id, ip }),
  );
  return { expense };
});
