import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { decideExpense } from "@/lib/services/expenses";
import { expenseParamsSchema, expenseDecisionSchema } from "@/lib/validation/expense.schema";

/** POST /api/expenses/:id/decision: the approver of ROLE-03 approves or rejects. */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, ["chairman", "vice_chairman"]);
    const { id } = expenseParamsSchema.parse(params);
    const data = await body(expenseDecisionSchema);
    const expense = await db.transaction((tx) =>
      decideExpense(tx, {
        actor: { id: session.memberId, role: session.role },
        expenseId: id,
        data,
        ip,
      }),
    );
    return { expense };
  },
);
