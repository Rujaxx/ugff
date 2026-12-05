import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { CorrectionBadge, targetKind } from "@/components/corrections/correction-badge";
import { Badge } from "@/components/ui/badge";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { fill } from "@/lib/fill";
import { dayTimeIst, dmy } from "@/lib/format";
import { AppError } from "@/lib/http/errors";
import { loadMessages, toLocale } from "@/lib/i18n";
import { formatRupees } from "@/lib/money";
import { getCorrection } from "@/lib/services/corrections";
import { Decision } from "./decision";

const card = "space-y-1 rounded-card border border-line bg-surface p-3";

/** S18: one correction, and once approved the original beside the entry that reverses it. */
export default async function CorrectionPage({ params }: PageProps<"/corrections/[id]">) {
  const session = await requireSession();
  if (session.role === "member") redirect("/forbidden");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const correction = await getCorrection(
    getDb(),
    { id: session.memberId, role: session.role },
    id,
  ).catch((error: unknown) => {
    if (error instanceof AppError && error.code === "not_found") notFound();
    throw error;
  });
  const labels = (await loadMessages(toLocale(await getLocale()))).corrections;
  const text = labels.detail;
  const { target, reversal } = correction;
  const amount = formatRupees(target.amountPaise);
  const kind = labels.kind[targetKind(target)];
  const what = target.memberName ? `${kind} · ${target.memberName}` : kind;

  const rows: [string, string | null][] = [
    [text.entry, kind],
    [text.member, target.memberName],
    [text.date, dmy(target.date)],
    [text.reference, target.reference],
    [text.receipt, target.receiptNo],
    [text.askedBy, `${correction.requestedByName}, ${dayTimeIst(correction.createdAt)}`],
    [text.reason, correction.reason],
  ];

  return (
    <div className="mx-auto max-w-xl space-y-5 pb-4">
      <Link href="/corrections" className="inline-flex min-h-11 items-center text-body underline">
        {text.back}
      </Link>
      <header className="space-y-2 text-center">
        <h1 className="sr-only">{text.title}</h1>
        <p className="font-serif text-money" data-testid="correction-amount">
          {amount}
        </p>
        <CorrectionBadge status={correction.status} label={labels.status[correction.status]} />
      </header>

      <dl className="divide-y divide-line rounded-card border border-line bg-surface">
        {rows.map(([label, value]) =>
          value ? (
            <div key={label} className="flex justify-between gap-3 px-4 py-3">
              <dt className="shrink-0 text-ink-muted">{label}</dt>
              <dd className="min-w-0 text-right break-words">{value}</dd>
            </div>
          ) : null,
        )}
      </dl>

      <Link href={target.href} className="inline-flex min-h-11 items-center text-body underline">
        {text.open}
      </Link>

      {reversal ? (
        <div className="grid grid-cols-2 gap-3">
          <section className={card} aria-label={text.original} data-testid="original-entry">
            <h2 className="text-meta text-ink-muted">{text.original}</h2>
            <p className="font-serif text-lead text-ink-muted line-through">{amount}</p>
            <p className="text-meta">
              {reversal.direction === "out" ? text.in : text.out} · {dmy(target.date)}
            </p>
            <Badge>{text.reversedBadge}</Badge>
          </section>
          <section className={card} aria-label={text.reversing} data-testid="reversing-entry">
            <h2 className="text-meta text-ink-muted">{text.reversing}</h2>
            <p className="font-serif text-lead">{formatRupees(reversal.amountPaise)}</p>
            <p className="text-meta">
              {text[reversal.direction]} · {dmy(reversal.entryDate)}
            </p>
          </section>
        </div>
      ) : null}

      {correction.decidedAt ? (
        <section className="space-y-1">
          <p className="text-body">
            {fill(text.decidedBy, {
              status: labels.status[correction.status],
              name: correction.decidedByName ?? "",
              at: dayTimeIst(correction.decidedAt),
            })}
          </p>
          {correction.decisionNote ? (
            <p className="text-body break-words text-ink-muted">{correction.decisionNote}</p>
          ) : null}
        </section>
      ) : null}

      {correction.viewer.canDecide ? (
        <Decision correctionId={correction.id} amount={amount} what={what} labels={labels.decide} />
      ) : correction.status === "requested" ? (
        <p className="text-body text-ink-muted">
          {fill(text.waitingFor, { role: text[correction.approverRole] })}
        </p>
      ) : null}
    </div>
  );
}
