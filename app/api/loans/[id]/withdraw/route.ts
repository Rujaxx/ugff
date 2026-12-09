import { requireRole } from "@/lib/auth/guards";
import { ROLES } from "@/lib/auth/roles";
import { withHandler } from "@/lib/http/handler";
import { withdrawApproval } from "@/lib/services/loan-approval";
import { loanParamsSchema, withdrawSchema } from "@/lib/validation/loan.schema";

/**
 * POST /api/loans/:id/withdraw: the borrower or the Chairman takes back an approval before the
 * payout. A Vice Chairman's request waits for the Chairman.
 */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, ROLES);
    const { id } = loanParamsSchema.parse(params);
    const data = await body(withdrawSchema);
    const loan = await db.transaction((tx) =>
      withdrawApproval(tx, {
        actor: { id: session.memberId, role: session.role },
        loanId: id,
        data,
        ip,
      }),
    );
    return { loan };
  },
);
