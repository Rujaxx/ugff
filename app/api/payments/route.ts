import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { listPayments } from "@/lib/services/payment-queries";
import { recordPayment } from "@/lib/services/payments";
import { paymentsQuerySchema, recordPaymentSchema } from "@/lib/validation/payment.schema";

/**
 * POST /api/payments: Cashier, Vice Chairman or Chairman records a payment for a member. Pending until
 * the member confirms (setting ON), or verified at once (setting OFF). The same method and
 * reference twice is 409; a month more than 3 ahead, or more than is owed, is 422.
 */
export const POST = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["chairman", "vice_chairman", "cashier"]);
  const data = await body(recordPaymentSchema);
  const result = await db.transaction((tx) =>
    recordPayment(tx, { actorId: session.memberId, data, ip }),
  );
  return Response.json({ data: result }, { status: 201 });
});

/**
 * GET /api/payments: payments newest first, with filters (status, period, member, method). Staff
 * see everyone's; a member sees only their own (a different memberId is ignored).
 */
export const GET = withHandler(async ({ requireSession, query, db }) => {
  const session = await requireSession();
  const { before, ...rest } = query(paymentsQuerySchema);
  return listPayments(db, {
    viewer: { id: session.memberId, role: session.role },
    ...rest,
    before: before ? new Date(before) : undefined,
  });
});
