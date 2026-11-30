import { eq } from "drizzle-orm";
import { z } from "zod";
import { readSession, tokenFromCookieHeader } from "@/lib/auth/session";
import { members } from "@/lib/db/schema";
import { withHandler } from "@/lib/http/handler";
import { LOCALES, localeCookie } from "@/lib/i18n";
import { audit } from "@/lib/services/audit";

const schema = z.object({ language: z.enum(LOCALES, { error: "Choose English or Hindi." }) });

/**
 * POST /api/locale: remember the language in a cookie (works on the login page too), and, when
 * signed in, save it on the member so it follows them to other devices.
 */
export const POST = withHandler(async ({ req, body, db, ip }) => {
  const { language } = await body(schema);
  const token = tokenFromCookieHeader(req.headers.get("cookie"));
  const session = token ? await readSession(db, token) : null;

  if (session && session.language !== language) {
    await db.transaction(async (tx) => {
      await tx
        .update(members)
        .set({ language, updatedAt: new Date() })
        .where(eq(members.id, session.memberId));
      await audit.log(tx, {
        actorId: session.memberId,
        action: "member.language_change",
        entityType: "members",
        entityId: session.memberId,
        before: { language: session.language },
        after: { language },
        ip,
      });
    });
  }
  return Response.json(
    { data: { language } },
    { headers: { "set-cookie": localeCookie(language) } },
  );
});
