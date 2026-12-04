import { withHandler } from "@/lib/http/handler";
import { listLoans, requestLoan } from "@/lib/services/loans";
import { loanRequestSchema, loansQuerySchema } from "@/lib/validation/loan.schema";

/** GET /api/loans: staff see every loan; a member sees only their own. */
export const GET = withHandler(async ({ requireSession, query, db }) => {
  const session = await requireSession();
  const filters = query(loansQuerySchema);
  return {
    loans: await listLoans(db, {
      viewer: { id: session.memberId, role: session.role },
      ...filters,
    }),
  };
});

/** POST /api/loans: anyone asks for a loan for themselves. */
export const POST = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  const data = await body(loanRequestSchema);
  const loan = await db.transaction((tx) =>
    requestLoan(tx, { actor: { id: session.memberId, role: session.role }, data, ip }),
  );
  return Response.json({ data: { loan } }, { status: 201 });
});
