import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { recordPaymentsBulk } from "@/lib/services/bulk";
import { bulkRecordSchema } from "@/lib/validation/payment-bulk.schema";

/**
 * POST /api/payments/bulk: the collection sheet. Up to 50 payments at once (422 above that).
 * Each row is a normal payment and is judged on its own: a failed row is reported with its
 * reason and the rest still go through. `dryRun: true` checks everything and saves nothing.
 * The payments of one call share a batch id.
 */
export const POST = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["chairman", "vice_chairman", "cashier"]);
  const { items, dryRun } = await body(bulkRecordSchema);
  const outcome = await recordPaymentsBulk(db, { actorId: session.memberId, items, dryRun, ip });
  return outcome;
});
