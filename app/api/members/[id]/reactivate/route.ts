import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { reactivateMember } from "@/lib/services/member-admin";
import { inviteParamsSchema } from "@/lib/validation/invite.schema";

/** POST /api/members/:id/reactivate: Chairman only. Brings an inactive member back. */
export const POST = withHandler<{ id: string }>(async ({ requireSession, params, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["chairman", "vice_chairman"]);
  const { id } = inviteParamsSchema.parse(params);
  return db.transaction((tx) =>
    reactivateMember(tx, { memberId: id, actorId: session.memberId, ip }),
  );
});
