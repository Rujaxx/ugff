import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { PrintButton } from "@/components/reports/print-button";
import { Badge, type Tone } from "@/components/ui/badge";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { fill } from "@/lib/fill";
import { dmy, monthLabel } from "@/lib/format";
import { loadMessages, toLocale } from "@/lib/i18n";
import { formatRupees } from "@/lib/money";
import { getClosing } from "@/lib/services/closing";
import { periodSchema } from "@/lib/validation/closing.schema";
import { ClosingActions } from "./closing-actions";

const TONE = {
  none: "neutral",
  draft: "info",
  submitted: "warn",
  closed: "ok",
} as const satisfies Record<string, Tone>;

/** S29: one month's figures, the count, and the steps to close it. */
export default async function ClosingPage({ params }: PageProps<"/closing/[period]">) {
  const session = await requireSession();
  if (session.role === "member") redirect("/forbidden");
  const parsed = periodSchema.safeParse((await params).period);
  if (!parsed.success) notFound();
  const period = parsed.data;
  const locale = toLocale(await getLocale());
  const all = await loadMessages(locale);
  const t = all.closing;
  const closing = await getClosing(getDb(), {
    viewer: { id: session.memberId, role: session.role },
    period,
  });
  const money = formatRupees;
  const month = monthLabel(period, locale);
  const f = closing.figures;

  const diffText = (paise: number | null) =>
    paise === null
      ? "—"
      : paise === 0
        ? t.diff.none
        : fill(paise < 0 ? t.diff.short : t.diff.over, { amount: money(Math.abs(paise)) });

  const rows: [string, string, string, string][] = [
    [
      t.figures.opening,
      money(f.openingCashPaise),
      money(f.openingBankPaise),
      money(closing.openingPaise),
    ],
    [`+ ${t.figures.receipts}`, money(f.inCashPaise), money(f.inBankPaise), money(f.receiptsPaise)],
    [
      `− ${t.figures.payments}`,
      money(f.outCashPaise),
      money(f.outBankPaise),
      money(f.paymentsPaise),
    ],
    [
      t.figures.expected,
      money(f.expectedCashPaise),
      money(f.expectedBankPaise),
      money(closing.expectedPaise),
    ],
  ];

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Link
        href="/closing"
        className="inline-flex min-h-11 items-center text-body underline print:hidden"
      >
        {t.back}
      </Link>
      <header className="flex items-start justify-between gap-3">
        <h1 className="font-serif text-title">{fill(t.month, { month })}</h1>
        <span data-testid="closing-status">
          <Badge tone={TONE[closing.status]}>{t.status[closing.status]}</Badge>
        </span>
      </header>

      <section aria-labelledby="figures" className="space-y-2">
        <h2 id="figures" className="font-serif text-lead">
          {t.figures.title}
        </h2>
        <div className="overflow-x-auto rounded-card border border-line bg-surface">
          <table className="w-full text-body" data-testid="closing-figures">
            <thead>
              <tr className="border-b border-line text-meta text-ink-muted">
                <th scope="col" className="px-3 py-2 text-left font-medium" />
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t.figures.cash}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t.figures.bank}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t.figures.total}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map(([label, cash, bank, total], i) => (
                <tr key={label} className={i === rows.length - 1 ? "font-medium" : undefined}>
                  <th scope="row" className="px-3 py-2 text-left font-normal">
                    {label}
                  </th>
                  <td className="px-3 py-2 text-right">{cash}</td>
                  <td className="px-3 py-2 text-right">{bank}</td>
                  <td className="px-3 py-2 text-right">{total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-meta text-ink-muted">{t.figures.movesNote}</p>
      </section>

      {closing.countedCashPaise !== null ? (
        <section aria-labelledby="counted" className="space-y-2" data-testid="closing-counted">
          <h2 id="counted" className="font-serif text-lead">
            {t.count.title}
          </h2>
          <dl className="divide-y divide-line rounded-card border border-line bg-surface">
            {[
              [
                t.count.cash,
                money(closing.countedCashPaise),
                diffText(closing.cashDifferencePaise),
              ],
              [
                t.count.bank,
                money(closing.countedBankPaise ?? 0),
                diffText(closing.bankDifferencePaise),
              ],
            ].map(([label, value, diff]) => (
              <div key={label} className="flex items-start justify-between gap-3 px-4 py-2">
                <dt className="text-body">{label}</dt>
                <dd className="text-right">
                  <span className="block text-body font-medium">{value}</span>
                  <span className="block text-meta text-ink-muted">{diff}</span>
                </dd>
              </div>
            ))}
          </dl>
          {closing.differenceNote ? (
            <p className="text-body" data-testid="closing-note">
              {closing.differenceNote}
            </p>
          ) : null}
          {closing.preparedBy ? (
            <p className="text-meta text-ink-muted">
              {fill(t.prepared, { name: closing.preparedBy.name })}
            </p>
          ) : null}
        </section>
      ) : null}

      {closing.status === "closed" ? (
        <section className="space-y-3" data-testid="closing-closed">
          <p className="text-body">{t.closed.locked}</p>
          <p className="text-meta text-ink-muted">
            {fill(t.closed.by, {
              prepared: closing.preparedBy?.name ?? "",
              reviewed: closing.reviewedBy?.name ?? "",
            })}
            {closing.closedAt
              ? ` · ${fill(t.closed.on, { date: dmy(closing.closedAt.slice(0, 10)) })}`
              : ""}
          </p>
          <PrintButton label={t.closed.print} />
        </section>
      ) : closing.ended ? (
        <ClosingActions
          period={period}
          month={month}
          role={session.role}
          memberId={session.memberId}
          status={closing.status}
          preparedById={closing.preparedBy?.id ?? null}
          submittedById={closing.submittedBy?.id ?? null}
          counted={{
            cash: closing.countedCashPaise,
            bank: closing.countedBankPaise,
            note: closing.differenceNote,
          }}
          needsNote={
            (closing.cashDifferencePaise ?? 0) !== 0 || (closing.bankDifferencePaise ?? 0) !== 0
          }
          labels={t}
        />
      ) : (
        <p className="text-body text-ink-muted">{t.notEnded}</p>
      )}
    </div>
  );
}
