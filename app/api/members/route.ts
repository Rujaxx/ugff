import { z } from "zod";
import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { listMembers } from "@/lib/services/members";

const querySchema = z.object({
  search: z.string().max(100).optional(),
  role: z.enum(["owner", "president", "cashier", "member"]).optional(),
  sort: z.enum(["name", "role", "dues"]).optional(),
});

/** GET /api/members: Owner, President and Cashier. The Cashier gets name, phone and dues only. */
export const GET = withHandler(async ({ requireSession, query, db }) => {
  const session = await requireSession();
  requireRole(session, ["owner", "president", "cashier"]);
  const filters = query(querySchema);
  return { members: await listMembers(db, { viewerRole: session.role, ...filters }) };
});
