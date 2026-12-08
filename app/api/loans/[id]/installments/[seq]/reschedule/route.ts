import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { rescheduleInstallment } from "@/lib/services/loan-installments";
import { installmentParamsSchema, rescheduleSchema } from "@/lib/validation/loan.schema";

/**
 * POST /api/loans/:id/installments/:seq/reschedule: move an unpaid installment to a later date.
 * The Chairman does it; a Vice Chairman's request waits for the Chairman.
 */
export const POST = withHandler<{ id: string; seq: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, ["chairman", "vice_chairman"]);
    const { id, seq } = installmentParamsSchema.parse(params);
    const data = await body(rescheduleSchema);
    const installments = await db.transaction((tx) =>
      rescheduleInstallment(tx, {
        actor: { id: session.memberId, role: session.role },
        loanId: id,
        seq,
        data,
        ip,
      }),
    );
    return { installments };
  },
);
