import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { dayGroup, isKnownType, textArgs, type DayGroup } from "@/lib/notification-text";
import { listNotifications } from "@/lib/services/notifications";
import { ensureReminders } from "@/lib/services/reminders";
import { NotificationList, type ListGroup } from "./notification-list";

const ORDER: DayGroup[] = ["today", "yesterday", "earlier"];

/** S24: my notifications, grouped by day. Open to every signed-in member. */
export default async function NotificationsPage({ searchParams }: PageProps<"/notifications">) {
  const session = await requireSession();
  const [t, format] = await Promise.all([getTranslations("notifications"), getFormatter()]);
  const raw = (await searchParams).before;
  const parsed = typeof raw === "string" ? new Date(raw) : null;
  const before = parsed && !Number.isNaN(parsed.getTime()) ? parsed : undefined;
  await ensureReminders(getDb());
  const { items, unread, nextBefore } = await listNotifications(getDb(), session.memberId, {
    before,
  });

  const now = new Date();
  const groups: ListGroup[] = ORDER.map((key) => ({
    key,
    heading: t(`groups.${key}`),
    items: items
      .filter((n) => dayGroup(n.createdAt, now) === key)
      .map((n) => ({
        id: n.id,
        type: n.type,
        text: t(isKnownType(n.type) ? `types.${n.type}` : "types.unknown", textArgs(n.params)),
        when: format.relativeTime(n.createdAt, now),
        link: n.link,
        unread: !n.read,
      })),
  })).filter((group) => group.items.length > 0);

  return (
    <section className="space-y-4">
      <h1 className="font-serif text-title">{t("title")}</h1>
      {items.length === 0 ? (
        <p className="text-body text-ink-muted">{t("empty")}</p>
      ) : (
        <NotificationList
          groups={groups}
          hasUnread={unread > 0}
          labels={{
            markAllRead: t("markAllRead"),
            unread: t("unread"),
            errFailed: t("errFailed"),
          }}
        />
      )}
      {nextBefore ? (
        <Link
          href={`/notifications?before=${encodeURIComponent(nextBefore)}`}
          className="inline-flex min-h-11 items-center text-body text-accent"
        >
          {t("showOlder")}
        </Link>
      ) : null}
    </section>
  );
}
