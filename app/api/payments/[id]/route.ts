import { withHandler } from "@/lib/http/handler";
import { getPaymentDetail } from "@/lib/services/payment-queries";
import { paymentParamsSchema } from "@/lib/validation/payment-flow.schema";

/** GET /api/payments/:id: one payment with its allocations. A member can open only their own. */
export const GET = withHandler<{ id: string }>(async ({ requireSession, params, db }) => {
  const session = await requireSession();
  const { id } = paymentParamsSchema.parse(params);
  return getPaymentDetail(db, { id: session.memberId, role: session.role }, id);
});
