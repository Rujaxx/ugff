import { requireRole } from "@/lib/auth/guards";
import { STAFF_ROLES } from "@/lib/auth/roles";
import { withHandler } from "@/lib/http/handler";
import { recordIncome } from "@/lib/services/cash-moves";
import { incomeSchema } from "@/lib/validation/cashbook.schema";

/** POST /api/cashbook/income: Chairman, Vice Chairman and Cashier record interest, a donation or other income. */
export const POST = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  requireRole(session, STAFF_ROLES);
  const data = await body(incomeSchema);
  const entry = await db.transaction((tx) =>
    recordIncome(tx, { actor: { id: session.memberId, role: session.role }, data, ip }),
  );
  return Response.json({ data: { entry } }, { status: 201 });
});
