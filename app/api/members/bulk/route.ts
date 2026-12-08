import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { publicOrigin } from "@/lib/http/public-origin";
import { importMembers } from "@/lib/services/member-bulk";
import { bulkMembersSchema } from "@/lib/validation/member-bulk.schema";

/**
 * POST /api/members/bulk: Chairman only. Add up to 50 members at once (OWN-21). Each created member
 * gets a one-time invite link, returned once. `dryRun: true` checks every row and saves nothing.
 * Without `skipInvalid`, one bad row means nothing is created.
 */
export const POST = withHandler(async ({ req, requireSession, body, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["chairman", "vice_chairman"]);
  const input = await body(bulkMembersSchema);
  const { links, ...outcome } = await importMembers(db, {
    ...input,
    actorId: session.memberId,
    ip,
  });
  const origin = publicOrigin(req);
  return {
    ...outcome,
    links: links.map((link) => ({
      index: link.index,
      name: link.name,
      inviteUrl: `${origin}/invite/${link.token}`,
      expiresAt: link.expiresAt,
    })),
  };
});
