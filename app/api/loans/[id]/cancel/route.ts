import { withHandler } from "@/lib/http/handler";
import { cancelLoan } from "@/lib/services/loans";
import { loanParamsSchema } from "@/lib/validation/loan.schema";

/** POST /api/loans/:id/cancel: the requester, while the request is still waiting. */
export const POST = withHandler<{ id: string }>(async ({ requireSession, params, db, ip }) => {
  const session = await requireSession();
  const { id } = loanParamsSchema.parse(params);
  const loan = await db.transaction((tx) =>
    cancelLoan(tx, { actor: { id: session.memberId, role: session.role }, loanId: id, ip }),
  );
  return { loan };
});
