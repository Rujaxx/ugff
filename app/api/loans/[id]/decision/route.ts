import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { decideLoan } from "@/lib/services/loans";
import { loanDecisionSchema, loanParamsSchema } from "@/lib/validation/loan.schema";

/**
 * POST /api/loans/:id/decision: the approver of ROLE-03 (Vice Chairman, or the Chairman for the
 * Vice Chairman's own) approves with a schedule, or rejects with a note. Nobody decides their own.
 */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, ["chairman", "vice_chairman"]);
    const { id } = loanParamsSchema.parse(params);
    const data = await body(loanDecisionSchema);
    const loan = await db.transaction((tx) =>
      decideLoan(tx, {
        actor: { id: session.memberId, role: session.role },
        loanId: id,
        data,
        ip,
      }),
    );
    return { loan };
  },
);
