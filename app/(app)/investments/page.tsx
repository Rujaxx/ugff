import Link from "next/link";
import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { NewInvestment } from "@/components/investments/forms";
import { Badge } from "@/components/ui/badge";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { dmy } from "@/lib/format";
import { loadMessages, toLocale } from "@/lib/i18n";
import { formatRupees } from "@/lib/money";
import { istDate } from "@/lib/services/dues";
import { investedTotal, listInvestments, type InvestmentItem } from "@/lib/services/investments";

/** S32: the group's investments. The Chairman and Vice Chairman record; the Cashier only reads. */
export default async function InvestmentsPage() {
  const session = await requireSession();
  if (session.role === "member") redirect("/forbidden");
  const t = (await loadMessages(toLocale(await getLocale()))).investments;
  const db = getDb();
  const viewer = { id: session.memberId, role: session.role };
  const [all, total] = await Promise.all([listInvestments(db, { viewer }), investedTotal(db)]);
  const open = all.filter((i) => i.status === "open");
  const closed = all.filter((i) => i.status === "closed");
  const leader = session.role === "chairman" || session.role === "vice_chairman";

  const row = (i: InvestmentItem) => (
    <li key={i.id}>
      <Link
        href={`/investments/${i.id}`}
        data-testid="investment"
        className="flex min-h-14 items-center justify-between gap-3 px-4 py-3"
      >
        <span>
          <span className="block text-body font-medium">{i.name}</span>
          <span className="block text-meta text-ink-muted">
            {t.kinds[i.kind as keyof typeof t.kinds]} · {dmy(i.investedOn)}
          </span>
        </span>
        <span className="text-right">
          <span className="block font-serif text-lead">{formatRupees(i.amountPaise)}</span>
          <Badge tone={i.status === "open" ? "info" : "neutral"}>{t.statuses[i.status]}</Badge>
        </span>
      </Link>
    </li>
  );

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="font-serif text-title">{t.title}</h1>
      <div className="rounded-card border border-line bg-surface p-4" data-testid="invested-total">
        <span className="block text-meta text-ink-muted">{t.invested}</span>
        <span className="block font-serif text-title">{formatRupees(total)}</span>
      </div>
      {leader ? (
        <NewInvestment today={istDate(new Date())} kinds={t.kinds} labels={t.form} open={t.new} />
      ) : null}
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
