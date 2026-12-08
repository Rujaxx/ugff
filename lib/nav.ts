import type { Role } from "@/lib/auth/roles";

/** Every destination that can appear in the navigation. The key doubles as the label key. */
export type NavKey =
  | "home"
  | "dues"
  | "loans"
  | "alerts"
  | "me"
  | "collect"
  | "payments"
  | "approvals"
  | "members"
  | "cashbook"
  | "more"
  | "expenses"
  | "corrections"
  | "reports"
  | "closing"
  | "announcements"
  | "changes"
  | "investments"
  | "votes"
  | "fines"
  | "audit"
  | "settings"
  | "profile";

export interface NavItem {
  key: NavKey;
  href: string;
}

const item = (key: NavKey, href: string): NavItem => ({ key, href });

const HOME = item("home", "/dashboard");
const DUES = item("dues", "/dues");
const LOANS = item("loans", "/loans");
const ME = item("me", "/profile");

export interface RoleNav {
  /** The bottom bar: at most five items. */
  primary: NavItem[];
  /** What the "More" item opens. Empty for roles whose bar has no More. */
  more: NavItem[];
}

/**
 * Destinations whose screen is not built yet. They keep their place in the role lists below but are
 * not shown, because a menu entry that leads to "not found" reads as a broken app. The task that
 * adds a page deletes its key here (tests/unit/nav.test.ts fails until it does).
 */
export const NOT_BUILT: readonly NavKey[] = [];

const built = (items: NavItem[]) => items.filter((entry) => !NOT_BUILT.includes(entry.key));

/** The nav a role sees today. */
export function navFor(role: Role): RoleNav {
  const { primary, more } = plannedNav(role);
  return { primary: built(primary), more: built(more) };
}

/** USER_STORIES 9.2: nav items per role, as designed. */
function plannedNav(role: Role): RoleNav {
  switch (role) {
    case "member":
      return {
        primary: [HOME, DUES, LOANS, item("alerts", "/notifications"), item("more", "/more")],
        more: [
          item("payments", "/payments"),
          item("expenses", "/expenses"),
          item("announcements", "/announcements"),
          item("votes", "/votes"),
          item("fines", "/fines"),
          ME,
        ],
      };
    case "cashier":
      return {
        primary: [
          HOME,
          item("collect", "/payments/collect"),
          item("payments", "/payments"),
          DUES,
          item("more", "/more"),
        ],
        more: [
          item("investments", "/investments"),
          item("votes", "/votes"),
          item("fines", "/fines"),
          ME,
        ],
      };
    case "vice_chairman":
    case "chairman":
      return {
        primary: [
          HOME,
          item("approvals", "/approvals"),
          item("members", "/members"),
          item("cashbook", "/cashbook"),
          item("more", "/more"),
        ],
        more: [
          LOANS,
          DUES,
          item("payments", "/payments"),
          item("expenses", "/expenses"),
          item("investments", "/investments"),
          item("corrections", "/corrections"),
          item("reports", "/reports"),
          item("closing", "/closing"),
          item("announcements", "/announcements"),
          item("votes", "/votes"),
          item("fines", "/fines"),
          item("audit", "/audit"),
          item("settings", "/settings"),
          item("changes", "/changes"),
          item("profile", "/profile"),
        ],
      };
  }
}

/** The wide-screen rail lists every destination directly, with no "More" step. */
export function railItems(nav: RoleNav): NavItem[] {
  return [...nav.primary.filter((entry) => entry.key !== "more"), ...nav.more];
}

export function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Which bar item is lit for a path. "More" is lit for anything it contains. */
export function activeKey(nav: RoleNav, pathname: string): NavKey | null {
  const direct = nav.primary.find(
    (entry) => entry.key !== "more" && isActive(pathname, entry.href),
  );
  if (direct) return direct.key;
  const inMore = nav.more.some((entry) => isActive(pathname, entry.href));
  if (inMore || isActive(pathname, "/more"))
    return nav.primary.some((e) => e.key === "more") ? "more" : null;
  return null;
}

const TITLES: NavItem[] = [
  HOME,
  DUES,
  LOANS,
  ME,
  item("alerts", "/notifications"),
  item("collect", "/payments/collect"),
  item("payments", "/payments"),
  item("approvals", "/approvals"),
  item("members", "/members"),
  item("cashbook", "/cashbook"),
  item("more", "/more"),
  item("expenses", "/expenses"),
  item("corrections", "/corrections"),
  item("reports", "/reports"),
  item("closing", "/closing"),
  item("announcements", "/announcements"),
  item("audit", "/audit"),
  item("settings", "/settings"),
  item("changes", "/changes"),
  item("investments", "/investments"),
  item("votes", "/votes"),
  item("fines", "/fines"),
];

/** The page title key for a path (longest matching route), or null for an unknown path. */
export function titleKeyFor(pathname: string): NavKey | null {
  const match = TITLES.filter((entry) => isActive(pathname, entry.href)).sort(
    (a, b) => b.href.length - a.href.length,
  )[0];
  return match?.key ?? null;
}

/**
 * Detail screens (a record, or a "new" form) get a back arrow instead of the logo mark.
 * Top-level destinations, including /payments/collect, do not.
 */
export function isDetailPath(pathname: string): boolean {
  if (TITLES.some((entry) => entry.href === pathname)) return false;
  return pathname.split("/").filter(Boolean).length >= 2;
}
