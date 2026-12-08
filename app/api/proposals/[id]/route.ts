import { withHandler } from "@/lib/http/handler";
import { getProposal } from "@/lib/services/voting";
import { proposalParamsSchema } from "@/lib/validation/proposal.schema";

/** GET /api/proposals/:id: one proposal. Who voted what is for the Chairman and Vice Chairman only. */
export const GET = withHandler<{ id: string }>(async ({ requireSession, params, db }) => {
  const session = await requireSession();
  const { id } = proposalParamsSchema.parse(params);
  return getProposal(db, { viewer: { id: session.memberId, role: session.role }, id });
});
