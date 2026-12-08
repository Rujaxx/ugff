import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { VoteButtons } from "@/components/votes/forms";
import { Badge } from "@/components/ui/badge";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { fill } from "@/lib/fill";
import { dmy } from "@/lib/format";
import { AppError } from "@/lib/http/errors";
import { loadMessages, toLocale } from "@/lib/i18n";
import { istDate } from "@/lib/services/dues";
import { getProposal } from "@/lib/services/voting";

/** S30: one vote with its rules, turnout, the buttons, and the result once it has ended. */
export default async function VotePage({ params }: PageProps<"/votes/[id]">) {
  const session = await requireSession();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const t = (await loadMessages(toLocale(await getLocale()))).votes;
  const p = await getProposal(getDb(), {
    viewer: { id: session.memberId, role: session.role },
    id,
  }).catch((error: unknown) => {
    if (error instanceof AppError && error.code === "not_found") notFound();
    throw error;
  });
  const d = t.detail;

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <header className="space-y-1">
        <div className="flex items-start justify-between gap-2">
          <h1 className="font-serif text-title">{p.title}</h1>
          {p.result ? (
            <Badge tone={p.result === "passed" ? "ok" : "neutral"}>{t.results[p.result]}</Badge>
          ) : null}
        </div>
        <p className="text-meta text-ink-muted">{fill(t.by, { name: p.createdByName })}</p>
      </header>
      <p className="whitespace-pre-line text-body [overflow-wrap:anywhere]">{p.description}</p>
      <p className="text-body text-ink-muted">
        {fill(d.rules, {
          quorum: p.quorumPercent,
          eligible: p.eligibleCount,
          approval: p.approvalPercent,
        })}
      </p>
      <p className="text-body" data-testid="turnout">
        {fill(t.turnout, { count: p.turnout, eligible: p.eligibleCount })}
        {p.status === "open" ? ` · ${fill(t.deadline, { date: dmy(istDate(p.closesAt)) })}` : ""}
      </p>

      {p.myChoice ? (
        <p className="font-serif text-lead" data-testid="my-vote">
          {fill(d.yourVote, { choice: t.choices[p.myChoice] })}
        </p>
      ) : null}
      {p.canVote ? (
        <VoteButtons
          id={p.id}
          choices={t.choices}
          labels={{ vote: d.vote, final: d.final, working: d.working, errFailed: d.errFailed }}
        />
      ) : p.status === "closed" ? (
        <p className="text-body text-ink-muted">{d.closed}</p>
      ) : !p.myChoice ? (
        <p className="text-body text-ink-muted">{d.notEligible}</p>
      ) : null}

      {p.counts ? (
        <section className="space-y-1" data-testid="counts">
          <h2 className="font-serif text-lead">{d.counts}</h2>
          <p className="text-body">
            {d.yes}: {p.counts.yes} · {d.no}: {p.counts.no} · {d.abstain}: {p.counts.abstain}
          </p>
        </section>
      ) : null}
      {p.voters ? (
        <section className="space-y-2" data-testid="voters">
          <h2 className="font-serif text-lead">{d.voters}</h2>
          <ul className="divide-y divide-line rounded-card border border-line bg-surface">
            {p.voters.map((v) => (
              <li key={v.memberId} className="flex justify-between gap-3 px-4 py-2 text-body">
                <span>{v.name}</span>
                <span className="text-ink-muted">
                  {v.choice ? t.choices[v.choice] : d.notVoted}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
