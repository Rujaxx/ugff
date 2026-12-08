import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { verifyPayment } from "@/lib/services/payment-flow";
import { paymentParamsSchema } from "@/lib/validation/payment-flow.schema";

/**
 * POST /api/payments/:id/verify: Chairman or Vice Chairman verifies a pending payment. Not the one who
 * recorded it while member confirmation is on (422). A payment already decided is 409.
 */
export const POST = withHandler<{ id: string }>(async ({ requireSession, params, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["chairman", "vice_chairman"]);
  const { id } = paymentParamsSchema.parse(params);
  return db.transaction((tx) =>
    verifyPayment(tx, { paymentId: id, actor: { id: session.memberId, role: session.role }, ip }),
  );
});
