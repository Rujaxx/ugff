import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { verifyRepayment } from "@/lib/services/loan-repayments";
import { repaymentParamsSchema } from "@/lib/validation/loan.schema";

/** POST /api/loan-repayments/:id/verify: Chairman or Vice Chairman. */
export const POST = withHandler<{ id: string }>(async ({ requireSession, params, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["chairman", "vice_chairman"]);
  const { id } = repaymentParamsSchema.parse(params);
  return db.transaction((tx) =>
    verifyRepayment(tx, {
      repaymentId: id,
      actor: { id: session.memberId, role: session.role },
      ip,
    }),
  );
});
