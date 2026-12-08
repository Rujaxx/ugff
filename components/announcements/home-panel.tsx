import Link from "next/link";
import { getLocale } from "next-intl/server";
import { list, Panel, quietLink } from "@/components/home/parts";
import { getDb } from "@/lib/db/client";
import { loadMessages, toLocale } from "@/lib/i18n";
import { listAnnouncements } from "@/lib/services/announcements";
import type { Viewer } from "@/lib/services/dues";

/** Home, for everyone: what is showing now, pinned first. */
export async function AnnouncementsPanel({ viewer }: { viewer: Viewer }) {
  const t = (await loadMessages(toLocale(await getLocale()))).announcements;
  const all = await listAnnouncements(getDb(), { viewer });
  if (all.length === 0) return null;
  const shown = all.slice(0, 3);
  return (
    <Panel
      title={t.home.title}
      testId="home-announcements"
      aside={
        <Link href="/announcements" className={quietLink}>
          {t.home.all}
        </Link>
      }
    >
      <ul className={list}>
        {shown.map((a) => (
          <li key={a.id} className="px-4 py-3" data-testid="home-announcement">
            <span className="block text-body font-medium">{a.title}</span>
            <span className="mt-1 block text-body text-ink-muted [overflow-wrap:anywhere] whitespace-pre-line">
              {a.body.length > 140 ? `${a.body.slice(0, 140)}…` : a.body}
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
