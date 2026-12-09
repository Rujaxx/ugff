import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { settleLoanFromBalance } from "@/lib/services/loan-repayments";
import { loanParamsSchema } from "@/lib/validation/loan.schema";

/**
 * POST /api/loans/:id/settle: repay a loan from the member's own balance and close it. The
 * Chairman does it; a Vice Chairman's request waits for the Chairman.
 */
export const POST = withHandler<{ id: string }>(async ({ requireSession, params, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["chairman", "vice_chairman"]);
  const { id } = loanParamsSchema.parse(params);
  const result = await db.transaction((tx) =>
    settleLoanFromBalance(tx, {
      actor: { id: session.memberId, role: session.role },
      loanId: id,
      ip,
    }),
  );
  return Response.json({ data: result }, { status: 201 });
});
