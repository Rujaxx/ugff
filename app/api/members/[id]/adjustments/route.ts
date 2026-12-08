import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { adjustAccount, listAdjustments } from "@/lib/services/member-account";
import { inviteParamsSchema } from "@/lib/validation/invite.schema";
import { adjustAccountSchema } from "@/lib/validation/payment-amend.schema";

/** GET /api/members/:id/adjustments: the adjustments on an account, newest first. A member sees their own. */
export const GET = withHandler<{ id: string }>(async ({ requireSession, params, db }) => {
  const session = await requireSession();
  const { id } = inviteParamsSchema.parse(params);
  return {
    adjustments: await listAdjustments(db, {
      viewer: { id: session.memberId, role: session.role },
      memberId: id,
    }),
  };
});

/** POST /api/members/:id/adjustments: add to or deduct from a member's account, with a reason. */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, ["chairman", "vice_chairman"]);
    const { id } = inviteParamsSchema.parse(params);
    const data = await body(adjustAccountSchema);
    return db.transaction((tx) =>
      adjustAccount(tx, {
        actor: { id: session.memberId, role: session.role },
        memberId: id,
        data,
        ip,
      }),
    );
  },
);
