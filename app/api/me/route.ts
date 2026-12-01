import { withHandler } from "@/lib/http/handler";
import { localeCookie, toLocale } from "@/lib/i18n";
import { getProfile, updateProfile } from "@/lib/services/profile";
import { updateProfileSchema } from "@/lib/validation/profile.schema";

/** GET /api/me: the signed-in member's own details. */
export const GET = withHandler(async ({ requireSession, db }) => {
  const session = await requireSession();
  return getProfile(db, session.memberId);
});

/**
 * PATCH /api/me: change own address, emergency contact, email or language. Never role, status
 * or phone. A new language is also remembered in the cookie so it applies at once.
 */
export const PATCH = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  const changes = await body(updateProfileSchema);
  const profile = await db.transaction((tx) =>
    updateProfile(tx, { memberId: session.memberId, changes, ip }),
  );
  return Response.json(
    { data: profile },
    changes.language
      ? { headers: { "set-cookie": localeCookie(toLocale(changes.language)) } }
      : undefined,
  );
});
