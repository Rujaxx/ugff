import { withHandler } from "@/lib/http/handler";
import { fundView } from "@/lib/services/cashbook";

/** GET /api/fund: the group balance. A member gets the total only (AT-14). */
export const GET = withHandler(async ({ requireSession, db }) => {
  const session = await requireSession();
  return fundView(db, { id: session.memberId, role: session.role });
});
