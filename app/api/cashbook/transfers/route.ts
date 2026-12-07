import { requireRole } from "@/lib/auth/guards";
import { STAFF_ROLES } from "@/lib/auth/roles";
import { withHandler } from "@/lib/http/handler";
import { recordTransfer } from "@/lib/services/cash-moves";
import { transferSchema } from "@/lib/validation/cashbook.schema";

/** POST /api/cashbook/transfers: move money between cash and bank (two linked entries). */
export const POST = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  requireRole(session, STAFF_ROLES);
  const data = await body(transferSchema);
  const transfer = await db.transaction((tx) =>
    recordTransfer(tx, { actor: { id: session.memberId, role: session.role }, data, ip }),
  );
  return Response.json({ data: { transfer } }, { status: 201 });
});
