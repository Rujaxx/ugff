import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { rejectChange } from "@/lib/services/held-changes";
import { changeParamsSchema, rejectChangeSchema } from "@/lib/validation/change.schema";

/** POST /api/changes/:id/reject: the Chairman turns a held change down; nothing is applied. */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, ["chairman"]);
    const { id } = changeParamsSchema.parse(params);
    const { note } = await body(rejectChangeSchema);
    await rejectChange(db, { actor: { id: session.memberId, role: session.role }, id, note, ip });
    return { rejected: true };
  },
);
