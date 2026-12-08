import Link from "next/link";
import { getLocale } from "next-intl/server";
import { NewVote } from "@/components/votes/forms";
import { Badge } from "@/components/ui/badge";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { fill } from "@/lib/fill";
import { dmy } from "@/lib/format";
import { loadMessages, toLocale } from "@/lib/i18n";
import { istDate } from "@/lib/services/dues";
import { listProposals, type ProposalItem } from "@/lib/services/voting";

/** S30: votes that are open now, and the ones that have finished. */
export default async function VotesPage() {
  const session = await requireSession();
  const t = (await loadMessages(toLocale(await getLocale()))).votes;
  const viewer = { id: session.memberId, role: session.role };
  const all = await listProposals(getDb(), { viewer });
  const open = all.filter((p) => p.status === "open");
  const closed = all.filter((p) => p.status === "closed");
  const leader = session.role === "chairman" || session.role === "vice_chairman";

  const row = (p: ProposalItem) => (
    <li key={p.id}>
      <Link
        href={`/votes/${p.id}`}
        data-testid="proposal"
        className="block min-h-14 space-y-1 px-4 py-3"
      >
        <span className="flex items-start justify-between gap-2">
          <span className="text-body font-medium">{p.title}</span>
          {p.result ? (
            <Badge tone={p.result === "passed" ? "ok" : "neutral"}>{t.results[p.result]}</Badge>
          ) : p.canVote ? (
            <Badge tone="info">{t.detail.vote}</Badge>
          ) : null}
        </span>
        <span className="block text-meta text-ink-muted">
          {p.status === "open"
            ? fill(t.deadline, { date: dmy(istDate(p.closesAt)) })
            : fill(t.turnout, { count: p.turnout, eligible: p.eligibleCount })}
        </span>
      </Link>
    </li>
  );

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="font-serif text-title">{t.title}</h1>
      {leader ? <NewVote today={istDate(new Date())} labels={t.form} open={t.new} /> : null}
      {all.length === 0 ? <p className="py-6 text-body text-ink-muted">{t.none}</p> : null}
      {open.length > 0 ? (
        <section className="space-y-2">
          <h2 className="font-serif text-lead">{t.openTitle}</h2>
          <ul className="divide-y divide-line rounded-card border border-line bg-surface">
            {open.map(row)}
          </ul>
        </section>
      ) : null}
      {closed.length > 0 ? (
        <section className="space-y-2">
          <h2 className="font-serif text-lead">{t.closedTitle}</h2>
          <ul className="divide-y divide-line rounded-card border border-line bg-surface">
            {closed.map(row)}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
