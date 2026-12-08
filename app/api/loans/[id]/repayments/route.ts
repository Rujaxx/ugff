import { requireRole } from "@/lib/auth/guards";
import { STAFF_ROLES } from "@/lib/auth/roles";
import { withHandler } from "@/lib/http/handler";
import { recordRepayment } from "@/lib/services/loan-repayments";
import { loanParamsSchema, repaymentSchema } from "@/lib/validation/loan.schema";

/** POST /api/loans/:id/repayments: Cashier, Vice Chairman or Chairman records money paid back. */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, STAFF_ROLES);
    const { id } = loanParamsSchema.parse(params);
    const data = await body(repaymentSchema);
    const result = await db.transaction((tx) =>
      recordRepayment(tx, {
        actor: { id: session.memberId, role: session.role },
        loanId: id,
        data,
        ip,
      }),
    );
    return Response.json({ data: result }, { status: 201 });
  },
);
