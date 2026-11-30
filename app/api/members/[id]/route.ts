import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { getMemberDetail } from "@/lib/services/members";
import { inviteParamsSchema } from "@/lib/validation/invite.schema";

/** GET /api/members/:id: Owner and President in full; the Cashier a limited view. */
export const GET = withHandler<{ id: string }>(async ({ requireSession, params, db }) => {
  const session = await requireSession();
  requireRole(session, ["owner", "president", "cashier"]);
  const { id } = inviteParamsSchema.parse(params);
  return { member: await getMemberDetail(db, { memberId: id, viewerRole: session.role }) };
});
