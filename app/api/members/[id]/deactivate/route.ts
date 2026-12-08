import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { deactivateChecked } from "@/lib/services/member-admin";
import { inviteParamsSchema } from "@/lib/validation/invite.schema";
import { deactivateSchema } from "@/lib/validation/member.schema";

/**
 * POST /api/members/:id/deactivate: Chairman only. Ends every session of the member. With open
 * loans or unpaid dues the body must carry `confirm: true`, else 409 (field "confirm").
 */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, ["chairman", "vice_chairman"]);
    const { id } = inviteParamsSchema.parse(params);
    const { confirm } = await body(deactivateSchema);
    const result = await db.transaction((tx) =>
      deactivateChecked(tx, { memberId: id, actorId: session.memberId, confirm, ip }),
    );
    return result;
  },
);
