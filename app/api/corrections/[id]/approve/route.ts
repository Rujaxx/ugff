import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { decideCorrection } from "@/lib/services/corrections";
import {
  correctionParamsSchema,
  correctionApproveSchema,
} from "@/lib/validation/correction.schema";

/** POST /api/corrections/:id/approve: the President, or the Owner when the President is concerned. */
export const POST = withHandler<{ id: string }>(
  async ({ requireSession, params, body, db, ip }) => {
    const session = await requireSession();
    requireRole(session, ["owner", "president"]);
    const { id } = correctionParamsSchema.parse(params);
    const data = await body(correctionApproveSchema);
    const correction = await db.transaction((tx) =>
      decideCorrection(tx, {
        actor: { id: session.memberId, role: session.role },
        correctionId: id,
        data: { decision: "approve", ...data },
        ip,
      }),
    );
    return { correction };
  },
);
