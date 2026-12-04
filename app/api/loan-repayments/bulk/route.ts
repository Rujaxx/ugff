import { requireRole } from "@/lib/auth/guards";
import { STAFF_ROLES } from "@/lib/auth/roles";
import { withHandler } from "@/lib/http/handler";
import { recordRepaymentsBulk } from "@/lib/services/bulk";
import { bulkRecordSchema } from "@/lib/validation/payment-bulk.schema";

/** POST /api/loan-repayments/bulk: a repayment round, up to 50 at once (CAS-21). */
export const POST = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  requireRole(session, STAFF_ROLES);
  const { items, dryRun } = await body(bulkRecordSchema);
  return recordRepaymentsBulk(db, {
    actor: { id: session.memberId, role: session.role },
    items,
    dryRun,
    ip,
  });
});
