import { withHandler } from "@/lib/http/handler";
import { disputeRepayment } from "@/lib/services/loan-repayments";
import { repaymentParamsSchema, disputeSchema } from "@/lib/validation/loan.schema";

/** POST /api/loan-repayments/:id/dispute: the borrower says it is wrong. */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    const { id } = repaymentParamsSchema.parse(params);
    const { note } = await body(disputeSchema);
    return db.transaction((tx) =>
      disputeRepayment(tx, {
        repaymentId: id,
        actor: { id: session.memberId, role: session.role },
        note,
        ip,
      }),
    );
  },
);
