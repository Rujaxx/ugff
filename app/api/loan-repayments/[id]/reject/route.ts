import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { rejectRepayment } from "@/lib/services/loan-repayments";
import { repaymentParamsSchema, rejectSchema } from "@/lib/validation/loan.schema";

/** POST /api/loan-repayments/:id/reject: Chairman or Vice Chairman, with a reason. */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, ["chairman", "vice_chairman"]);
    const { id } = repaymentParamsSchema.parse(params);
    const { reason } = await body(rejectSchema);
    return db.transaction((tx) =>
      rejectRepayment(tx, {
        repaymentId: id,
        actor: { id: session.memberId, role: session.role },
        reason,
        ip,
      }),
    );
  },
);
