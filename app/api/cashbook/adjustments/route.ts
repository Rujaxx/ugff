import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { recordAdjustment } from "@/lib/services/cash-moves";
import { adjustmentSchema } from "@/lib/validation/closing.schema";

/** POST /api/cashbook/adjustments: Chairman or Vice Chairman put right a closed month in the open one. */
export const POST = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["chairman", "vice_chairman"]);
  const data = await body(adjustmentSchema);
  const entry = await db.transaction((tx) =>
    recordAdjustment(tx, { actor: { id: session.memberId, role: session.role }, data, ip }),
  );
  return Response.json({ data: { entry } }, { status: 201 });
});
