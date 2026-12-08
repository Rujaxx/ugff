import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { listChanges } from "@/lib/services/held-changes";

/** GET /api/changes: the Chairman reads every held change, a Vice Chairman their own. */
export const GET = withHandler(async ({ requireSession, db }) => {
  const session = await requireSession();
  requireRole(session, ["chairman", "vice_chairman"]);
  return {
    changes: await listChanges(db, { viewer: { id: session.memberId, role: session.role } }),
  };
});
