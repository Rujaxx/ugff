import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { verifyRepaymentsBulk } from "@/lib/services/bulk";
import { bulkVerifySchema } from "@/lib/validation/payment-bulk.schema";

/** POST /api/loan-repayments/bulk/verify: Owner or President, several at once. */
export const POST = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["owner", "president"]);
  const { ids, dryRun } = await body(bulkVerifySchema);
  return verifyRepaymentsBulk(db, {
    actor: { id: session.memberId, role: session.role },
    ids,
    dryRun,
    ip,
  });
});
