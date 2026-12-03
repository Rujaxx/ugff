import { withHandler } from "@/lib/http/handler";
import { confirmPayment } from "@/lib/services/payment-flow";
import { paymentParamsSchema } from "@/lib/validation/payment-flow.schema";

/** POST /api/payments/:id/confirm: the member confirms their own pending payment. */
export const POST = withHandler<{ id: string }>(async ({ requireSession, params, db, ip }) => {
  const session = await requireSession();
  const { id } = paymentParamsSchema.parse(params);
  return db.transaction((tx) =>
    confirmPayment(tx, { paymentId: id, actor: { id: session.memberId, role: session.role }, ip }),
  );
});
