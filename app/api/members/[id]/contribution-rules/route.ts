import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { setContributionRule } from "@/lib/services/contribution-rules";
import { inviteParamsSchema } from "@/lib/validation/invite.schema";
import { contributionRuleSchema } from "@/lib/validation/member.schema";

/**
 * POST /api/members/:id/contribution-rules: Chairman only. What the member owes from a month on
 * (first of a month, not in the past). Dues that already exist are not changed.
 */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, ["chairman", "vice_chairman"]);
    const { id } = inviteParamsSchema.parse(params);
    const data = await body(contributionRuleSchema);
    await db.transaction((tx) =>
      setContributionRule(tx, { memberId: id, actorId: session.memberId, ip, ...data }),
    );
    return Response.json({ data: { ok: true } }, { status: 201 });
  },
);
