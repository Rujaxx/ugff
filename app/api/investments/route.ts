import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { createInvestment, investedTotal, listInvestments } from "@/lib/services/investments";
import { investmentCreateSchema } from "@/lib/validation/investment.schema";

/** GET /api/investments: staff get the list; a member gets only the group's invested total. */
export const GET = withHandler(async ({ requireSession, db }) => {
  const session = await requireSession();
  const total = await investedTotal(db);
  if (session.role === "member") return { investedPaise: total };
  return {
    investedPaise: total,
    investments: await listInvestments(db, {
      viewer: { id: session.memberId, role: session.role },
    }),
  };
});

/** POST /api/investments: invest the group's money (pays it out of the fund). */
export const POST = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["chairman", "vice_chairman"]);
  const data = await body(investmentCreateSchema);
  return db.transaction((tx) =>
    createInvestment(tx, { actor: { id: session.memberId, role: session.role }, data, ip }),
  );
});
