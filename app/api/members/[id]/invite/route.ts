import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { issueInvite } from "@/lib/services/invites";
import { inviteParamsSchema } from "@/lib/validation/invite.schema";

/**
 * POST /api/members/:id/invite: Owner only. Creates (or reissues) the one-time invite link for
 * a member who has not joined yet. The link is shown once; only its hash is stored.
 */
export const POST = withHandler<{ id: string }>(async ({ req, params, requireSession, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["owner"]);
  const { id } = inviteParamsSchema.parse(params);

  const { token, expiresAt } = await db.transaction((tx) =>
    issueInvite(tx, { memberId: id, actorId: session.memberId, ip }),
  );
  const inviteUrl = `${new URL(req.url).origin}/invite/${token}`;
  return Response.json({ data: { inviteUrl, expiresAt } }, { status: 201 });
});
