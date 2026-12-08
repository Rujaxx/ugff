import { Pin } from "lucide-react";
import { getLocale } from "next-intl/server";
import { EndButton } from "@/components/announcements/end-button";
import { PostSheet } from "@/components/announcements/post-sheet";
import { Badge } from "@/components/ui/badge";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { fill } from "@/lib/fill";
import { dmy } from "@/lib/format";
import { loadMessages, toLocale } from "@/lib/i18n";
import { listAnnouncements, type AnnouncementItem } from "@/lib/services/announcements";
import { istDate } from "@/lib/services/dues";

/** S28: what is showing now; the Chairman and Vice Chairman also post, end and look back. */
export default async function AnnouncementsPage() {
  const session = await requireSession();
  const t = (await loadMessages(toLocale(await getLocale()))).announcements;
  const viewer = { id: session.memberId, role: session.role };
  const poster = session.role === "chairman" || session.role === "vice_chairman";
  const all = await listAnnouncements(getDb(), { viewer, includeEnded: true });
  const showing = all.filter((a) => a.active);
  const ended = all.filter((a) => !a.active);

  const card = (a: AnnouncementItem) => (
    <li key={a.id} className="space-y-2 px-4 py-3" data-testid="announcement">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-body font-medium">{a.title}</h3>
        {a.pinned ? (
          <Badge icon={Pin} tone="info">
            {t.pinned}
          </Badge>
        ) : null}
        {a.active ? null : <Badge tone="neutral">{t.ended}</Badge>}
      </div>
      <p className="whitespace-pre-line text-body [overflow-wrap:anywhere]">{a.body}</p>
      <p className="text-meta text-ink-muted">
        {fill(t.postedBy, { name: a.postedBy.name })} · {dmy(a.createdAt.toISOString())}
        {a.endsOn ? ` · ${fill(t.until, { date: dmy(a.endsOn) })}` : ""}
      </p>
      {a.canEnd ? (
        <EndButton
          id={a.id}
          labels={{
            end: t.end,
            ending: t.ending,
            title: t.endTitle,
            body: t.endBody,
            yes: t.endYes,
            no: t.endNo,
            failed: t.errors.failed,
          }}
        />
      ) : null}
    </li>
  );

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="font-serif text-title">{t.title}</h1>
      {poster ? (
        <PostSheet today={istDate(new Date())} labels={{ ...t.form, open: t.post }} />
      ) : null}
      {showing.length === 0 ? (
        <p className="py-6 text-body text-ink-muted">{t.none}</p>
      ) : (
        <ul className="divide-y divide-line rounded-card border border-line bg-surface">
          {showing.map(card)}
        </ul>
      )}
      {ended.length > 0 ? (
        <section className="space-y-2">
          <h2 className="font-serif text-lead">{t.endedTitle}</h2>
          <ul className="divide-y divide-line rounded-card border border-line bg-surface">
            {ended.map(card)}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
