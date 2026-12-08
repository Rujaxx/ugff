import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { approveChange } from "@/lib/services/held-changes";
import { changeParamsSchema } from "@/lib/validation/change.schema";

/** POST /api/changes/:id/approve: the Chairman lets a Vice Chairman's change take effect. */
export const POST = withHandler<{ id: string }>(async ({ requireSession, params, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["chairman"]);
  const { id } = changeParamsSchema.parse(params);
  return approveChange(db, { actor: { id: session.memberId, role: session.role }, id, ip });
});
