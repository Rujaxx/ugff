import { getConfig } from "@/lib/config";

/**
 * The address people reach the app at, for links that leave it (invite and reset links).
 * `APP_URL` wins when set, so a link never carries the machine's own address. Otherwise it is
 * the host the browser used, as the proxy reports it (Vercel sets `x-forwarded-host`), and last
 * the request's own URL.
 */
export function publicOrigin(req: Request, appUrl: string | undefined = getConfig().APP_URL) {
  if (appUrl) return appUrl.replace(/\/+$/, "");
  const own = new URL(req.url);
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host"))
    ?.split(",")[0]
    ?.trim();
  if (!host) return own.origin;
  const proto =
    req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ?? own.protocol.slice(0, -1);
  return `${proto}://${host}`;
}
