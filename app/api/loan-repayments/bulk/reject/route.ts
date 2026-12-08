import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { rejectRepaymentsBulk } from "@/lib/services/bulk";
import { bulkRejectSchema } from "@/lib/validation/payment-bulk.schema";

/** POST /api/loan-repayments/bulk/reject: Chairman or Vice Chairman, several at once. */
export const POST = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["chairman", "vice_chairman"]);
  const { ids, reason, dryRun } = await body(bulkRejectSchema);
  return rejectRepaymentsBulk(db, {
    actor: { id: session.memberId, role: session.role },
    ids,
    reason,
    dryRun,
    ip,
  });
});
