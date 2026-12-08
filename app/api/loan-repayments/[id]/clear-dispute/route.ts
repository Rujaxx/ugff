import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { clearRepaymentDispute } from "@/lib/services/loan-repayments";
import { repaymentParamsSchema, disputeSchema } from "@/lib/validation/loan.schema";

/** POST /api/loan-repayments/:id/clear-dispute: Chairman or Vice Chairman closes a dispute. */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, ["chairman", "vice_chairman"]);
    const { id } = repaymentParamsSchema.parse(params);
    const { note } = await body(disputeSchema);
    return db.transaction((tx) =>
      clearRepaymentDispute(tx, {
        repaymentId: id,
        actor: { id: session.memberId, role: session.role },
        note,
        ip,
      }),
    );
  },
);
