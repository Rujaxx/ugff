import { sessionCookie } from "@/lib/auth/session";
import { localeCookie, type Locale } from "@/lib/i18n";

/** A `{ data }` response that starts the session and remembers the member's language. */
export function signedInResponse(
  data: unknown,
  session: { token: string; expiresAt: Date; language: Locale },
  status = 200,
): Response {
  const headers = new Headers();
  headers.append("set-cookie", sessionCookie(session.token, session.expiresAt));
  headers.append("set-cookie", localeCookie(session.language));
  return Response.json({ data }, { status, headers });
}
