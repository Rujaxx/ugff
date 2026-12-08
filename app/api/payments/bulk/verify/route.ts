import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { verifyPaymentsBulk } from "@/lib/services/bulk";
import { bulkVerifySchema } from "@/lib/validation/payment-bulk.schema";

/** POST /api/payments/bulk/verify: Chairman or Vice Chairman verifies several pending payments. */
export const POST = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["chairman", "vice_chairman"]);
  const { ids, dryRun } = await body(bulkVerifySchema);
  return verifyPaymentsBulk(db, {
    actor: { id: session.memberId, role: session.role },
    ids,
    dryRun,
    ip,
  });
});
