import { requireRole } from "@/lib/auth/guards";
import { STAFF_ROLES } from "@/lib/auth/roles";
import { withHandler } from "@/lib/http/handler";
import { payoffLoan, payoffQuote } from "@/lib/services/loan-repayments";
import { loanParamsSchema, payoffSchema } from "@/lib/validation/loan.schema";

/** GET /api/loans/:id/payoff: the exact amount that closes the loan today. */
export const GET = withHandler<{ id: string }>(async ({ requireSession, params, db }) => {
  const session = await requireSession();
  requireRole(session, STAFF_ROLES);
  const { id } = loanParamsSchema.parse(params);
  return { quote: await payoffQuote(db, { id: session.memberId, role: session.role }, id) };
});

/** POST /api/loans/:id/payoff: record one repayment of exactly what is owed. */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, STAFF_ROLES);
    const { id } = loanParamsSchema.parse(params);
    const data = await body(payoffSchema);
    const result = await db.transaction((tx) =>
      payoffLoan(tx, {
        actor: { id: session.memberId, role: session.role },
        loanId: id,
        data,
        ip,
      }),
    );
    return Response.json({ data: result }, { status: 201 });
  },
);
