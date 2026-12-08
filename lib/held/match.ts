import { HELD_ROUTES } from "@/lib/held-routes.generated";

export interface RouteMatch {
  /** Like "POST /loans/[id]/decision". */
  key: string;
  params: Record<string, string>;
}

/** Find the registered write route for a method and an /api path; static parts win over [id]. */
export function matchRoute(method: string, pathname: string): RouteMatch | null {
  const path = pathname.replace(/^\/api/, "");
  const parts = path.split("/").filter(Boolean);
  let best: { match: RouteMatch; statics: number } | null = null;
  for (const key of Object.keys(HELD_ROUTES)) {
    const space = key.indexOf(" ");
    if (key.slice(0, space) !== method) continue;
    const pattern = key
      .slice(space + 1)
      .split("/")
      .filter(Boolean);
    if (pattern.length !== parts.length) continue;
    const params: Record<string, string> = {};
    let statics = 0;
    const ok = pattern.every((segment, i) => {
      const dynamic = /^\[(\w+)\]$/.exec(segment);
      if (dynamic) {
        params[dynamic[1]!] = decodeURIComponent(parts[i]!);
        return true;
      }
      if (segment === parts[i]) {
        statics += 1;
        return true;
      }
      return false;
    });
    if (ok && (!best || statics > best.statics)) best = { match: { key, params }, statics };
  }
  return best?.match ?? null;
}
