import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { updateValue } from "@/lib/services/investments";
import { investmentValueSchema, investmentParamsSchema } from "@/lib/validation/investment.schema";

/** POST /api/investments/:id/value: Note what it is worth today. Chairman or Vice Chairman. */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, ["chairman", "vice_chairman"]);
    const { id } = investmentParamsSchema.parse(params);
    const data = await body(investmentValueSchema);
    return db.transaction((tx) =>
      updateValue(tx, {
        actor: { id: session.memberId, role: session.role },
        investmentId: id,
        data,
        ip,
      }),
    );
  },
);
