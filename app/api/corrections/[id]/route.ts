import { requireRole } from "@/lib/auth/guards";
import { STAFF_ROLES } from "@/lib/auth/roles";
import { withHandler } from "@/lib/http/handler";
import { getCorrection } from "@/lib/services/corrections";
import { correctionParamsSchema } from "@/lib/validation/correction.schema";

/** GET /api/corrections/:id: Chairman, Vice Chairman and Cashier. */
export const GET = withHandler<{ id: string }>(async ({ requireSession, params, db }) => {
  const session = await requireSession();
  requireRole(session, STAFF_ROLES);
  const { id } = correctionParamsSchema.parse(params);
  return getCorrection(db, { id: session.memberId, role: session.role }, id);
});
