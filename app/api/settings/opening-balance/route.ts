import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { getOpeningBalance, setOpeningBalance } from "@/lib/services/cashbook";
import { openingBalanceSchema } from "@/lib/validation/cashbook.schema";

/** GET /api/settings/opening-balance: Owner only. Whether it is set, and the amounts. */
export const GET = withHandler(async ({ requireSession, db }) => {
  requireRole(await requireSession(), ["owner"]);
  return { openingBalance: await getOpeningBalance(db) };
});

/** PUT /api/settings/opening-balance: Owner only, once, before any other cash entry (else 409). */
export const PUT = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["owner"]);
  const input = await body(openingBalanceSchema);
  const openingBalance = await db.transaction((tx) =>
    setOpeningBalance(tx, { ...input, actorId: session.memberId, ip }),
  );
  return { openingBalance };
});
