import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { amendPayment } from "@/lib/services/payment-amend";
import { paymentParamsSchema } from "@/lib/validation/payment-flow.schema";
import { amendPaymentSchema } from "@/lib/validation/payment-amend.schema";

/** POST /api/payments/:id/amend: edit or adjust a payment. The old one is reversed and a new one linked to it. */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, ["chairman", "vice_chairman"]);
    const { id } = paymentParamsSchema.parse(params);
    const data = await body(amendPaymentSchema);
    return db.transaction((tx) =>
      amendPayment(tx, {
        actor: { id: session.memberId, role: session.role },
        paymentId: id,
        data,
        ip,
      }),
    );
  },
);
