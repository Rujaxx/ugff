import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { createProposal, listProposals } from "@/lib/services/voting";
import { proposalCreateSchema } from "@/lib/validation/proposal.schema";

/** GET /api/proposals: everyone reads. Counts show once closed (live for the Chairman and Vice Chairman). */
export const GET = withHandler(async ({ requireSession, db }) => {
  const session = await requireSession();
  return {
    proposals: await listProposals(db, { viewer: { id: session.memberId, role: session.role } }),
  };
});

/** POST /api/proposals: open a vote. The active members now are the eligible voters. */
export const POST = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["chairman", "vice_chairman"]);
  const data = await body(proposalCreateSchema);
  return db.transaction((tx) =>
    createProposal(tx, { actor: { id: session.memberId, role: session.role }, data, ip }),
  );
});
