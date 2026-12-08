import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { waiveFine } from "@/lib/services/fines";
import { fineParamsSchema, fineWaiveSchema } from "@/lib/validation/fine.schema";

/** POST /api/fines/:id/waive: waive an unpaid fine with a reason. Chairman; a Vice Chairman's is held. */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, ["chairman", "vice_chairman"]);
    const { id } = fineParamsSchema.parse(params);
    const data = await body(fineWaiveSchema);
    return db.transaction((tx) =>
      waiveFine(tx, {
        actor: { id: session.memberId, role: session.role },
        fineId: id,
        data,
        ip,
      }),
    );
  },
);
