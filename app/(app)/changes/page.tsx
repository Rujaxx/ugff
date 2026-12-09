import { getLocale } from "next-intl/server";
import { redirect } from "next/navigation";
import { ChangeActions } from "@/components/changes/change-actions";
import { Badge } from "@/components/ui/badge";
import { isLeader } from "@/lib/auth/roles";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { fill } from "@/lib/fill";
import { describeChanges, type DescribeLabels } from "@/lib/held/describe";
import { dmy } from "@/lib/format";
import { loadMessages, toLocale } from "@/lib/i18n";
import { listChanges, type ChangeItem } from "@/lib/services/held-changes";

/** The Chairman decides what a Vice Chairman sent; a Vice Chairman follows their own. */
export default async function ChangesPage() {
  const session = await requireSession();
  if (!isLeader(session.role)) redirect("/forbidden");
  const t = (await loadMessages(toLocale(await getLocale()))).changes;
  const chairman = session.role === "chairman";
  const all = await listChanges(getDb(), { viewer: { id: session.memberId, role: session.role } });
  const waiting = all.filter((c) => c.status === "pending" || c.status === "applying");
  const decided = all.filter((c) => c.status !== "pending" && c.status !== "applying");
  const routes = t.routes as Record<string, string>;
  const described = await describeChanges(getDb(), all, {
    fields: t.fields as Record<string, string>,
    yes: t.yes,
    no: t.no,
    installments: t.installments,
    items: t.items,
    target: t.target,
  } satisfies DescribeLabels);

  const card = (c: ChangeItem) => (
    <li key={c.id} className="space-y-2 px-4 py-3" data-testid="held-change">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-body font-medium">{routes[c.route] ?? c.route}</h3>
        <Badge
          tone={
            c.status === "approved"
              ? "ok"
              : c.status === "failed"
                ? "bad"
                : c.status === "pending"
                  ? "info"
                  : "neutral"
          }
        >
          {t.status[c.status]}
        </Badge>
      </div>
      <p className="text-meta text-ink-muted">
        {fill(t.by, { name: c.requestedBy.name })} · {dmy(c.createdAt.toISOString())}
      </p>
      {described.get(c.id)?.target ? (
        <p className="text-body" data-testid="held-target">
          {described.get(c.id)?.target}
        </p>
      ) : null}
      <dl className="space-y-1 text-body">
        {(described.get(c.id)?.lines ?? []).map((line) => (
          <div key={line.label} className="flex gap-2">
            <dt className="text-ink-muted">{line.label}</dt>
            <dd className="[overflow-wrap:anywhere]">{line.value}</dd>
          </div>
        ))}
      </dl>
      {c.status === "failed" && c.result?.message ? (
        <p className="text-body text-bad">{fill(t.failedNote, { message: c.result.message })}</p>
      ) : null}
      {c.decisionNote ? <p className="text-meta text-ink-muted">{c.decisionNote}</p> : null}
      {chairman && c.status === "pending" ? (
        <ChangeActions
          id={c.id}
          labels={{
            approve: t.approve,
            reject: t.reject,
            working: t.working,
            approveTitle: t.approveTitle,
            approveBody: t.approveBody,
            rejectTitle: t.rejectTitle,
            rejectNote: t.rejectNote,
            rejectYes: t.rejectYes,
            rejectNo: t.rejectNo,
            failed: t.errFailed,
          }}
        />
      ) : null}
    </li>
  );

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="font-serif text-title">{t.title}</h1>
      <p className="text-body text-ink-muted">{chairman ? t.intro : t.introVice}</p>
      {waiting.length === 0 ? (
        <p className="py-6 text-body text-ink-muted">{t.none}</p>
      ) : (
        <ul className="divide-y divide-line rounded-card border border-line bg-surface">
          {waiting.map(card)}
        </ul>
      )}
      {decided.length > 0 ? (
        <section className="space-y-2">
          <h2 className="font-serif text-lead">{t.doneTitle}</h2>
          <ul className="divide-y divide-line rounded-card border border-line bg-surface">
            {decided.map(card)}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
