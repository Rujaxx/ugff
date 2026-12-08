import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { clearDispute } from "@/lib/services/payment-flow";
import { disputeSchema, paymentParamsSchema } from "@/lib/validation/payment-flow.schema";

/** POST /api/payments/:id/clear-dispute: Chairman or Vice Chairman closes a dispute on a verified payment. */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, ["chairman", "vice_chairman"]);
    const { id } = paymentParamsSchema.parse(params);
    const { note } = await body(disputeSchema);
    return db.transaction((tx) =>
      clearDispute(tx, {
        paymentId: id,
        actor: { id: session.memberId, role: session.role },
        note,
        ip,
      }),
    );
  },
);
