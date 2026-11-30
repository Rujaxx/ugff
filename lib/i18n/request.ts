import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { getCurrentSession } from "@/lib/auth/server-session";
import { LOCALE_COOKIE, loadMessages, toLocale } from "@/lib/i18n";

/**
 * Which language to render: the signed-in member's saved language first, then the cookie
 * (login and invite pages), then English. No locale appears in the URL.
 */
export default getRequestConfig(async () => {
  const session = await getCurrentSession();
  const locale = toLocale(session?.language ?? (await cookies()).get(LOCALE_COOKIE)?.value);
  return { locale, messages: await loadMessages(locale) };
});
