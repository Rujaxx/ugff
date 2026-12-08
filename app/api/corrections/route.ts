import { requireRole } from "@/lib/auth/guards";
import { STAFF_ROLES } from "@/lib/auth/roles";
import { withHandler } from "@/lib/http/handler";
import { listCorrections, requestCorrection } from "@/lib/services/corrections";
import {
  correctionRequestSchema,
  correctionsQuerySchema,
} from "@/lib/validation/correction.schema";

/** GET /api/corrections: Chairman, Vice Chairman and Cashier. */
export const GET = withHandler(async ({ requireSession, query, db }) => {
  const session = await requireSession();
  requireRole(session, STAFF_ROLES);
  const filters = query(correctionsQuerySchema);
  return {
    corrections: await listCorrections(db, {
      viewer: { id: session.memberId, role: session.role },
      ...filters,
    }),
  };
});

/** POST /api/corrections: staff ask for a posted entry to be reversed. */
export const POST = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  requireRole(session, STAFF_ROLES);
  const data = await body(correctionRequestSchema);
  const correction = await db.transaction((tx) =>
    requestCorrection(tx, { actor: { id: session.memberId, role: session.role }, data, ip }),
  );
  return Response.json({ data: { correction } }, { status: 201 });
});
