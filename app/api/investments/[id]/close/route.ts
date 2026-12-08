import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { closeInvestment } from "@/lib/services/investments";
import { investmentCloseSchema, investmentParamsSchema } from "@/lib/validation/investment.schema";

/** POST /api/investments/:id/close: Close it; returns can still be recorded. Chairman or Vice Chairman. */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, ["chairman", "vice_chairman"]);
    const { id } = investmentParamsSchema.parse(params);
    const data = await body(investmentCloseSchema);
    return db.transaction((tx) =>
      closeInvestment(tx, {
        actor: { id: session.memberId, role: session.role },
        investmentId: id,
        data,
        ip,
      }),
    );
  },
);
