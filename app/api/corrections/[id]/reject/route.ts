import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { decideCorrection } from "@/lib/services/corrections";
import { correctionParamsSchema, correctionRejectSchema } from "@/lib/validation/correction.schema";

/** POST /api/corrections/:id/reject: the Vice Chairman, or the Chairman when the Vice Chairman is concerned. */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, ["chairman", "vice_chairman"]);
    const { id } = correctionParamsSchema.parse(params);
    const { reason } = await body(correctionRejectSchema);
    const correction = await db.transaction((tx) =>
      decideCorrection(tx, {
        actor: { id: session.memberId, role: session.role },
        correctionId: id,
        data: { decision: "reject", note: reason },
        ip,
      }),
    );
    return { correction };
  },
);
