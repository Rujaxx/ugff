import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { readSession, SESSION_COOKIE, type Session } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";

/**
 * The signed-in member for a Server Component, or null. Cached for the request, so the layout,
 * the page and the i18n config share one lookup.
 */
export const getCurrentSession = cache(async (): Promise<Session | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? readSession(getDb(), token) : null;
});

/** The signed-in member, or a redirect to the login page with the "please log in again" banner. */
export async function requireSession(): Promise<Session> {
  const session = await getCurrentSession();
  if (!session) redirect("/login?expired=1");
  return session;
}
