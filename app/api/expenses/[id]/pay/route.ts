import { requireRole } from "@/lib/auth/guards";
import { STAFF_ROLES } from "@/lib/auth/roles";
import { withHandler } from "@/lib/http/handler";
import { payExpense } from "@/lib/services/expenses";
import { expenseParamsSchema, expensePaySchema } from "@/lib/validation/expense.schema";

/** POST /api/expenses/:id/pay: Cashier, Vice Chairman or Chairman records the payment (CAS-08). */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, STAFF_ROLES);
    const { id } = expenseParamsSchema.parse(params);
    const data = await body(expensePaySchema);
    const expense = await db.transaction((tx) =>
      payExpense(tx, {
        actor: { id: session.memberId, role: session.role },
        expenseId: id,
        data,
        ip,
      }),
    );
    return { expense };
  },
);
