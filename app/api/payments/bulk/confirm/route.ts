import { withHandler } from "@/lib/http/handler";
import { confirmPaymentsBulk } from "@/lib/services/bulk";
import { bulkConfirmSchema } from "@/lib/validation/payment-bulk.schema";

/**
 * POST /api/payments/bulk/confirm: a member confirms their own pending payments, either the ids
 * they send or all of them (`{ all: true }`). Someone else's id is refused for that row only.
 */
export const POST = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  const input = await body(bulkConfirmSchema);
  return confirmPaymentsBulk(db, {
    actor: { id: session.memberId, role: session.role },
    ...("all" in input ? { all: true } : { ids: input.ids }),
    dryRun: input.dryRun,
    ip,
  });
});
