import { getTranslations } from "next-intl/server";
import { HeldNotice } from "@/components/changes/held-notice";
import { Nav } from "@/components/app-shell/nav";
import { TopBar } from "@/components/app-shell/top-bar";
import { requireSession } from "@/lib/auth/server-session";
import { brand } from "@/lib/brand";
import { getDb } from "@/lib/db/client";
import { navFor, type NavKey } from "@/lib/nav";
import { unreadCount } from "@/lib/services/notifications";

const NAV_KEYS: NavKey[] = [
  "home",
  "dues",
  "loans",
  "alerts",
  "me",
  "collect",
  "payments",
  "approvals",
  "members",
  "cashbook",
  "more",
  "expenses",
  "corrections",
  "reports",
  "closing",
  "announcements",
  "investments",
  "votes",
  "fines",
  "changes",
  "audit",
  "settings",
  "profile",
];

/** The signed-in shell: top bar, role-based nav, and the content between them. */
export default async function AppLayout({ children }: LayoutProps<"/">) {
  const session = await requireSession();
  const t = await getTranslations("common");
  const tc = await getTranslations("changes");
  const unread = await unreadCount(getDb(), session.memberId);

  const labels = Object.fromEntries(NAV_KEYS.map((key) => [key, t(`nav.${key}`)])) as Record<
    NavKey,
    string
  >;

  return (
    <div className="flex min-h-dvh flex-1 flex-col md:pl-60 print:min-h-0 print:pl-0">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-30 focus:rounded-card focus:bg-page focus:px-3 focus:py-2"
      >
        {t("actions.skipToContent")}
      </a>
      <TopBar
        appName={t("app.name")}
        mark={{ src: brand.mark, width: 28, height: 30 }}
        titles={labels}
        unread={unread}
        labels={{
          back: t("topBar.back"),
          notifications: t("topBar.notifications"),
          notificationsUnread: t("topBar.notificationsUnread", { count: unread }),
          capped: t("topBar.unreadCapped"),
        }}
      />
      <main
        id="main"
        className="mx-auto w-full max-w-[960px] flex-1 scroll-mt-16 px-4 pb-[calc(5rem+env(safe-area-inset-bottom))] pt-4 md:pb-8 print:max-w-none print:p-0"
      >
        {children}
      </main>
      {session.role === "vice_chairman" ? <HeldNotice message={tc("sent")} /> : null}
      <Nav
        nav={navFor(session.role)}
        labels={labels}
        navLabel={t("nav.label")}
        logo={{ src: brand.logo, alt: t("app.logoAlt") }}
      />
    </div>
  );
}
