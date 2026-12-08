import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { rejectPaymentsBulk } from "@/lib/services/bulk";
import { bulkRejectSchema } from "@/lib/validation/payment-bulk.schema";

/** POST /api/payments/bulk/reject: Chairman or Vice Chairman rejects several, with one shared reason. */
export const POST = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["chairman", "vice_chairman"]);
  const { ids, reason, dryRun } = await body(bulkRejectSchema);
  return rejectPaymentsBulk(db, {
    actor: { id: session.memberId, role: session.role },
    ids,
    reason,
    dryRun,
    ip,
  });
});
