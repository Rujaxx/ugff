import { requireRole } from "@/lib/auth/guards";
import { STAFF_ROLES } from "@/lib/auth/roles";
import { withHandler } from "@/lib/http/handler";
import { disburseLoan } from "@/lib/services/loans";
import { disburseSchema, loanParamsSchema } from "@/lib/validation/loan.schema";

/**
 * POST /api/loans/:id/disburse: record that an approved loan was handed over. Any of Cashier,
 * Vice Chairman or Chairman may record it (record book); the balance is checked again.
 */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, STAFF_ROLES);
    const { id } = loanParamsSchema.parse(params);
    const data = await body(disburseSchema);
    const loan = await db.transaction((tx) =>
      disburseLoan(tx, {
        actor: { id: session.memberId, role: session.role },
        loanId: id,
        data,
        ip,
      }),
    );
    return { loan };
  },
);
