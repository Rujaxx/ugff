import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { updateMember } from "@/lib/services/member-admin";
import { getMemberDetail } from "@/lib/services/members";
import { inviteParamsSchema } from "@/lib/validation/invite.schema";
import { updateMemberSchema } from "@/lib/validation/member.schema";

/** GET /api/members/:id: Chairman and Vice Chairman in full; the Cashier a limited view. */
export const GET = withHandler<{ id: string }>(async ({ requireSession, params, db }) => {
  const session = await requireSession();
  requireRole(session, ["chairman", "vice_chairman", "cashier"]);
  const { id } = inviteParamsSchema.parse(params);
  return { member: await getMemberDetail(db, { memberId: id, viewerRole: session.role }) };
});

/** PATCH /api/members/:id: Chairman only. Name, phone, email and role; never status. */
export const PATCH = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, ["chairman", "vice_chairman"]);
    const { id } = inviteParamsSchema.parse(params);
    const changes = await body(updateMemberSchema);
    await db.transaction((tx) =>
      updateMember(tx, { memberId: id, actorId: session.memberId, changes, ip }),
    );
    return { member: await getMemberDetail(db, { memberId: id, viewerRole: session.role }) };
  },
);
