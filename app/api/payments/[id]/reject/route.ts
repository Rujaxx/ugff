import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { rejectPayment } from "@/lib/services/payment-flow";
import { paymentParamsSchema, rejectSchema } from "@/lib/validation/payment-flow.schema";

/** POST /api/payments/:id/reject: Chairman or Vice Chairman rejects a pending payment, with a reason. */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, ["chairman", "vice_chairman"]);
    const { id } = paymentParamsSchema.parse(params);
    const { reason } = await body(rejectSchema);
    return db.transaction((tx) =>
      rejectPayment(tx, {
        paymentId: id,
        actor: { id: session.memberId, role: session.role },
        reason,
        ip,
      }),
    );
  },
);
