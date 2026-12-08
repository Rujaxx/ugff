import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { payFine } from "@/lib/services/fines";
import { fineParamsSchema, finePaySchema } from "@/lib/validation/fine.schema";

/** POST /api/fines/:id/payments: record the payment of a fine. Cashier, Chairman or Vice Chairman. */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, ["chairman", "vice_chairman", "cashier"]);
    const { id } = fineParamsSchema.parse(params);
    const data = await body(finePaySchema);
    return db.transaction((tx) =>
      payFine(tx, {
        actor: { id: session.memberId, role: session.role },
        fineId: id,
        data,
        ip,
      }),
    );
  },
);
