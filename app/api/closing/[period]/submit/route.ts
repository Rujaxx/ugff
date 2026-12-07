import { requireRole } from "@/lib/auth/guards";
import { STAFF_ROLES } from "@/lib/auth/roles";
import { withHandler } from "@/lib/http/handler";
import { submitClosing } from "@/lib/services/closing";
import { periodSchema } from "@/lib/validation/closing.schema";

/** POST /api/closing/:period/submit: send the prepared month for confirmation. */
export const POST = withHandler<{ period: string }>(async ({ requireSession, params, db, ip }) => {
  const session = await requireSession();
  requireRole(session, STAFF_ROLES);
  const period = periodSchema.parse(params.period);
  const closing = await db.transaction((tx) =>
    submitClosing(tx, { actor: { id: session.memberId, role: session.role }, period, ip }),
  );
  return { closing };
});
