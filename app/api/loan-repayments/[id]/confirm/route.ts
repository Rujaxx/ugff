import { withHandler } from "@/lib/http/handler";
import { confirmRepayment } from "@/lib/services/loan-repayments";
import { repaymentParamsSchema } from "@/lib/validation/loan.schema";

/** POST /api/loan-repayments/:id/confirm: the borrower confirms their own. */
export const POST = withHandler<{ id: string }>(async ({ requireSession, params, db, ip }) => {
  const session = await requireSession();
  const { id } = repaymentParamsSchema.parse(params);
  return db.transaction((tx) =>
    confirmRepayment(tx, {
      repaymentId: id,
      actor: { id: session.memberId, role: session.role },
      ip,
    }),
  );
});
