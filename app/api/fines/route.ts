import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { createFine, listFines } from "@/lib/services/fines";
import { fineCreateSchema } from "@/lib/validation/fine.schema";

/** GET /api/fines: staff see all; a member sees their own. */
export const GET = withHandler(async ({ requireSession, db }) => {
  const session = await requireSession();
  return { fines: await listFines(db, { viewer: { id: session.memberId, role: session.role } }) };
});

/** POST /api/fines: fine a member. Chairman or Vice Chairman (held). */
export const POST = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["chairman", "vice_chairman"]);
  const data = await body(fineCreateSchema);
  return db.transaction((tx) =>
    createFine(tx, { actor: { id: session.memberId, role: session.role }, data, ip }),
  );
});
