import { withHandler } from "@/lib/http/handler";
import { signedInResponse } from "@/lib/http/signed-in";
import { acceptInvite } from "@/lib/services/invites";
import { acceptInviteSchema } from "@/lib/validation/invite.schema";

/** POST /api/invite/accept: public. Sets the password and language, then signs the member in. */
export const POST = withHandler(async ({ req, body, db, ip }) => {
  const input = await body(acceptInviteSchema);
  const result = await db.transaction((tx) =>
    acceptInvite(tx, { ...input, ip, userAgent: req.headers.get("user-agent") }),
  );
  return signedInResponse(
    { member: result.member },
    { ...result, language: result.member.language },
  );
});
