import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { setContributionsBulk } from "@/lib/services/member-bulk";
import { bulkContributionSchema } from "@/lib/validation/member-bulk.schema";

/** POST /api/members/bulk-contribution-rules: Chairman only. One amount for many members (OWN-22). */
export const POST = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["chairman", "vice_chairman"]);
  const input = await body(bulkContributionSchema);
  return setContributionsBulk(db, { ...input, actorId: session.memberId, ip });
});
