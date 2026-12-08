import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { confirmClosing } from "@/lib/services/closing";
import { periodSchema } from "@/lib/validation/closing.schema";

/** POST /api/closing/:period/confirm: Chairman or Vice Chairman close the month; never its preparer. */
export const POST = withHandler<{ period: string }>(async ({ requireSession, params, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["chairman", "vice_chairman"]);
  const period = periodSchema.parse(params.period);
  const closing = await db.transaction((tx) =>
    confirmClosing(tx, { actor: { id: session.memberId, role: session.role }, period, ip }),
  );
  return { closing };
});
