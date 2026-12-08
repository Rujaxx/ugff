import { withHandler } from "@/lib/http/handler";
import { listExpenses, submitExpense } from "@/lib/services/expenses";
import { expensesQuerySchema, expenseSubmitSchema } from "@/lib/validation/expense.schema";

/** GET /api/expenses: staff see every expense; a member sees only their own. */
export const GET = withHandler(async ({ requireSession, query, db }) => {
  const session = await requireSession();
  const filters = query(expensesQuerySchema);
  return {
    expenses: await listExpenses(db, {
      viewer: { id: session.memberId, role: session.role },
      ...filters,
    }),
  };
});

/** POST /api/expenses: Chairman, Vice Chairman and Cashier; members only while the setting is on. */
export const POST = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  const data = await body(expenseSubmitSchema);
  const expense = await db.transaction((tx) =>
    submitExpense(tx, { actor: { id: session.memberId, role: session.role }, data, ip }),
  );
  return Response.json({ data: { expense } }, { status: 201 });
});
