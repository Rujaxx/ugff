import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { restructureLoan } from "@/lib/services/loan-installments";
import { loanParamsSchema, restructureSchema } from "@/lib/validation/loan.schema";

/**
 * POST /api/loans/:id/restructure: re-split what is still owed into new installments. The
 * Chairman does it; a Vice Chairman's request waits for the Chairman.
 */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, ["chairman", "vice_chairman"]);
    const { id } = loanParamsSchema.parse(params);
    const data = await body(restructureSchema);
    const installments = await db.transaction((tx) =>
      restructureLoan(tx, {
        actor: { id: session.memberId, role: session.role },
        loanId: id,
        data,
        ip,
      }),
    );
    return { installments };
  },
);
