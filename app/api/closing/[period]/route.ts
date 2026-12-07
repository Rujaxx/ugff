import { requireRole } from "@/lib/auth/guards";
import { STAFF_ROLES } from "@/lib/auth/roles";
import { withHandler } from "@/lib/http/handler";
import { getClosing, prepareClosing } from "@/lib/services/closing";
import { periodSchema, prepareClosingSchema } from "@/lib/validation/closing.schema";

/** GET /api/closing/:period: the month's figures and where its closing stands. */
export const GET = withHandler<{ period: string }>(async ({ requireSession, params, db }) => {
  const session = await requireSession();
  requireRole(session, STAFF_ROLES);
  const period = periodSchema.parse(params.period);
  return {
    closing: await getClosing(db, { viewer: { id: session.memberId, role: session.role }, period }),
  };
});

/** POST /api/closing/:period: save the counted cash and bank balance (a draft). */
export const POST = withHandler<{ period: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, STAFF_ROLES);
    const period = periodSchema.parse(params.period);
    const data = await body(prepareClosingSchema);
    const closing = await db.transaction((tx) =>
      prepareClosing(tx, { actor: { id: session.memberId, role: session.role }, period, data, ip }),
    );
    return { closing };
  },
);
