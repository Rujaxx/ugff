import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { editApproval } from "@/lib/services/loan-approval";
import { editApprovalSchema, loanParamsSchema } from "@/lib/validation/loan.schema";

/**
 * POST /api/loans/:id/edit-approval: change the amount, the number of installments or the first
 * date of an approved loan before the payout. A Vice Chairman's change waits for the Chairman.
 */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, ["chairman", "vice_chairman"]);
    const { id } = loanParamsSchema.parse(params);
    const data = await body(editApprovalSchema);
    const loan = await db.transaction((tx) =>
      editApproval(tx, {
        actor: { id: session.memberId, role: session.role },
        loanId: id,
        data,
        ip,
      }),
    );
    return { loan };
  },
);
