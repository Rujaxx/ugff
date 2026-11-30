import {
  clearedSessionCookie,
  deleteSession,
  readSession,
  tokenFromCookieHeader,
} from "@/lib/auth/session";
import { withHandler } from "@/lib/http/handler";
import { logout } from "@/lib/services/auth";

/** POST /api/auth/logout: ends the session. Safe to call without one: it just clears the cookie. */
export const POST = withHandler(async ({ req, db, ip }) => {
  const token = tokenFromCookieHeader(req.headers.get("cookie"));
  if (token) {
    const session = await readSession(db, token);
    if (session) {
      await db.transaction((tx) => logout(tx, session, token, { ip }));
    } else {
      // Expired, revoked or deactivated: remove the leftover row quietly.
      await deleteSession(db, token);
    }
  }
  return Response.json(
    { data: { ok: true } },
    { headers: { "set-cookie": clearedSessionCookie() } },
  );
});
