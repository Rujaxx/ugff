import { withHandler } from "@/lib/http/handler";
import { disputePayment } from "@/lib/services/payment-flow";
import { disputeSchema, paymentParamsSchema } from "@/lib/validation/payment-flow.schema";

/** POST /api/payments/:id/dispute: the member disputes their own pending or verified payment. */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    const { id } = paymentParamsSchema.parse(params);
    const { note } = await body(disputeSchema);
    return db.transaction((tx) =>
      disputePayment(tx, {
        paymentId: id,
        actor: { id: session.memberId, role: session.role },
        note,
        ip,
      }),
    );
  },
);
