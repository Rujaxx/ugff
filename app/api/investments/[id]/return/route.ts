import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { recordReturn } from "@/lib/services/investments";
import { investmentReturnSchema, investmentParamsSchema } from "@/lib/validation/investment.schema";

/** POST /api/investments/:id/return: Record money that came back from it. Chairman or Vice Chairman. */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, ["chairman", "vice_chairman"]);
    const { id } = investmentParamsSchema.parse(params);
    const data = await body(investmentReturnSchema);
    return db.transaction((tx) =>
      recordReturn(tx, {
        actor: { id: session.memberId, role: session.role },
        investmentId: id,
        data,
        ip,
      }),
    );
  },
);
