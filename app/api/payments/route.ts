import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { recordPayment } from "@/lib/services/payments";
import { recordPaymentSchema } from "@/lib/validation/payment.schema";

/**
 * POST /api/payments: Cashier, President or Owner records a payment for a member. Pending until
 * the member confirms (setting ON), or verified at once (setting OFF). The same method and
 * reference twice is 409; a month more than 3 ahead, or more than is owed, is 422.
 */
export const POST = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["owner", "president", "cashier"]);
  const data = await body(recordPaymentSchema);
  const result = await db.transaction((tx) =>
    recordPayment(tx, { actorId: session.memberId, data, ip }),
  );
  return Response.json({ data: result }, { status: 201 });
});
