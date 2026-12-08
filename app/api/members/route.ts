import { z } from "zod";
import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { publicOrigin } from "@/lib/http/public-origin";
import { createMember } from "@/lib/services/member-admin";
import { listMembers } from "@/lib/services/members";
import { createMemberSchema } from "@/lib/validation/member.schema";

const querySchema = z.object({
  search: z.string().max(100).optional(),
  role: z.enum(["chairman", "vice_chairman", "cashier", "member"]).optional(),
  sort: z.enum(["name", "role", "dues"]).optional(),
});

/** GET /api/members: Chairman, Vice Chairman and Cashier. The Cashier gets name, phone and dues only. */
export const GET = withHandler(async ({ requireSession, query, db }) => {
  const session = await requireSession();
  requireRole(session, ["chairman", "vice_chairman", "cashier"]);
  const filters = query(querySchema);
  return { members: await listMembers(db, { viewerRole: session.role, ...filters }) };
});

/**
 * POST /api/members: Chairman only. Adds a member and returns their one-time invite link (shown
 * once; only its hash is stored). A phone or email already in use is 409.
 */
export const POST = withHandler(async ({ req, requireSession, body, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["chairman", "vice_chairman"]);
  const data = await body(createMemberSchema);

  const created = await db.transaction((tx) =>
    createMember(tx, { actorId: session.memberId, data, ip }),
  );
  const inviteUrl = `${publicOrigin(req)}/invite/${created.inviteToken}`;
  return Response.json(
    { data: { member: created.member, inviteUrl, expiresAt: created.inviteExpiresAt } },
    { status: 201 },
  );
});
