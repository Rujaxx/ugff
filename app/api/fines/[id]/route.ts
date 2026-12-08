import { withHandler } from "@/lib/http/handler";
import { getFine } from "@/lib/services/fines";
import { fineParamsSchema } from "@/lib/validation/fine.schema";

/** GET /api/fines/:id: staff any fine; a member only their own. */
export const GET = withHandler<{ id: string }>(async ({ requireSession, params, db }) => {
  const session = await requireSession();
  const { id } = fineParamsSchema.parse(params);
  return getFine(db, { viewer: { id: session.memberId, role: session.role }, id });
});
