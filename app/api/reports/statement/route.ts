import { withHandler } from "@/lib/http/handler";
import { statementReport } from "@/lib/services/reports";
import { statementQuerySchema } from "@/lib/validation/report.schema";

/** GET /api/reports/statement?memberId=&from=&to=: a member reads only their own (AT-14). */
export const GET = withHandler(async ({ requireSession, query, db }) => {
  const session = await requireSession();
  const filters = query(statementQuerySchema);
  return statementReport(db, { viewer: { id: session.memberId, role: session.role }, ...filters });
});
