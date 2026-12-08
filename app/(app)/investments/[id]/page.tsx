import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { InvestmentActions } from "@/components/investments/forms";
import { Badge } from "@/components/ui/badge";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { fill } from "@/lib/fill";
import { dayTimeIst, dmy } from "@/lib/format";
import { AppError } from "@/lib/http/errors";
import { loadMessages, toLocale } from "@/lib/i18n";
import { formatRupees } from "@/lib/money";
import { istDate } from "@/lib/services/dues";
import { getInvestment } from "@/lib/services/investments";

/** S32: one investment, its value and return history, and what the Chairman can do to it. */
export default async function InvestmentPage({ params }: PageProps<"/investments/[id]">) {
  const session = await requireSession();
  if (session.role === "member") redirect("/forbidden");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const m = await loadMessages(toLocale(await getLocale()));
  const t = m.investments;
  const i = await getInvestment(getDb(), {
    viewer: { id: session.memberId, role: session.role },
    id,
  }).catch((error: unknown) => {
    if (error instanceof AppError && error.code === "not_found") notFound();
    throw error;
  });
  const leader = session.role === "chairman" || session.role === "vice_chairman";
  const d = t.detail;

  const result =
    i.profitPaise === null
      ? null
      : i.profitPaise > 0
        ? `${d.profit}: ${formatRupees(i.profitPaise)}`
        : i.profitPaise < 0
          ? `${d.loss}: ${formatRupees(-i.profitPaise)}`
          : d.even;

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <header className="space-y-1">
        <h1 className="font-serif text-title">{i.name}</h1>
        <p className="text-body text-ink-muted">
          {t.kinds[i.kind as keyof typeof t.kinds]} ·{" "}
          <Badge tone={i.status === "open" ? "info" : "neutral"}>{t.statuses[i.status]}</Badge>
        </p>
      </header>
      <dl className="divide-y divide-line rounded-card border border-line bg-surface">
        {[
          [d.amount, formatRupees(i.amountPaise)],
          [d.value, i.valuePaise === null ? d.noValue : formatRupees(i.valuePaise)],
          [d.returned, formatRupees(i.returnedPaise)],
          [d.investedOn, dmy(i.investedOn)],
          ...(i.maturesOn ? [[d.matures, dmy(i.maturesOn)]] : []),
        ].map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3 px-4 py-3">
            <dt className="text-ink-muted">{label}</dt>
            <dd className="text-right">{value}</dd>
          </div>
        ))}
      </dl>
      {result ? (
        <p data-testid="result" className="font-serif text-lead">
          {result}
        </p>
      ) : null}
      <section className="space-y-2">
        <h2 className="font-serif text-lead">{d.history}</h2>
        {i.events.length === 0 ? (
          <p className="text-body text-ink-muted">{d.noHistory}</p>
        ) : (
          <ul className="divide-y divide-line rounded-card border border-line bg-surface">
            {i.events.map((e) => (
              <li key={e.id} className="px-4 py-3" data-testid="investment-event">
                <p className="text-body">
                  {fill(d.events[e.kind as keyof typeof d.events], {
                    amount: formatRupees(e.amountPaise ?? 0),
                  })}
                </p>
                <p className="text-meta text-ink-muted">
                  {e.note ? `${e.note} · ` : ""}
                  {fill(d.by, { name: e.byName })} · {dayTimeIst(e.createdAt)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
      {leader ? (
        <InvestmentActions
          id={i.id}
          today={istDate(new Date())}
          closed={i.status === "closed"}
          labels={{ ...d, cash: t.form.cash, bank: t.form.bank }}
        />
      ) : null}
    </div>
  );
}
