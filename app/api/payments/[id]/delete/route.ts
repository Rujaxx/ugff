import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { deletePayment } from "@/lib/services/payment-amend";
import { paymentParamsSchema } from "@/lib/validation/payment-flow.schema";
import { deletePaymentSchema } from "@/lib/validation/payment-amend.schema";

/** POST /api/payments/:id/delete: take a payment out of the totals; it stays in the history. */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, ["chairman", "vice_chairman"]);
    const { id } = paymentParamsSchema.parse(params);
    const data = await body(deletePaymentSchema);
    return db.transaction((tx) =>
      deletePayment(tx, {
        actor: { id: session.memberId, role: session.role },
        paymentId: id,
        data,
        ip,
      }),
    );
  },
);
