import { withHandler } from "@/lib/http/handler";
import { castVote } from "@/lib/services/voting";
import { proposalParamsSchema, voteSchema } from "@/lib/validation/proposal.schema";

/**
 * POST /api/proposals/:id/vote: any eligible member, once, final. Not a staff change, so a Vice
 * Chairman's own vote is never held.
 */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    const { id } = proposalParamsSchema.parse(params);
    const { choice } = await body(voteSchema);
    return db.transaction((tx) =>
      castVote(tx, {
        actor: { id: session.memberId, role: session.role },
        proposalId: id,
        choice,
        ip,
      }),
    );
  },
);
