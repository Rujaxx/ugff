import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { CorrectionEntry } from "@/components/corrections/correction-entry";
import { Badge } from "@/components/ui/badge";
import { inputClass } from "@/components/ui/field";
import { buttonClass } from "@/components/ui/state-panel";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { dmy } from "@/lib/format";
import { formatRupees } from "@/lib/money";
import { listCashbook, type CashbookEntry } from "@/lib/services/cashbook";
import { sourceHref } from "@/lib/source-link";
import { cashbookQuerySchema } from "@/lib/validation/cashbook.schema";

type Category = "opening" | "contribution" | "loan_out" | "loan_back" | "expense" | "adjustment";

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** S22: one account's ledger with the running balance. Read only. */
export default async function CashbookPage({ searchParams }: PageProps<"/cashbook">) {
  const session = await requireSession();
  if (session.role === "member") redirect("/forbidden");

  const query = await searchParams;
  /** One query parameter if it is valid on its own; a bad one is ignored, not an error. */
  const day = (key: "from" | "to") => {
    const parsed = cashbookQuerySchema.shape[key].safeParse(first(query[key]) || undefined);
    return parsed.success ? parsed.data : undefined;
  };
  const account = first(query.account) === "bank" ? "bank" : "cash";
  const from = day("from");
  const to = day("to");

  const t = await getTranslations("cashbook");
  const book = await listCashbook(getDb(), {
    viewer: { id: session.memberId, role: session.role },
    account,
    from,
    to,
  });

  const href = (change: { account?: string; dates?: boolean }) => {
    const params = new URLSearchParams({ account: change.account ?? account });
    if (change.dates !== false) {
      if (from) params.set("from", from);
      if (to) params.set("to", to);
    }
    return `/cashbook?${params.toString()}`;
  };
  const money = (paise: number) => formatRupees(paise);
  const filtered = Boolean(from || to);

  const line = (entry: CashbookEntry) => {
    const source = sourceHref(entry.sourceType, entry.sourceId, entry.loanId);
    const category = t(`categories.${entry.category as Category}`);
    const body = (
      <span className="flex items-start justify-between gap-3 px-4 py-3">
        <span className="space-y-1">
          <span className="block text-meta text-ink-muted">{dmy(entry.entryDate)}</span>
          <span className={`block text-body ${entry.reversed ? "line-through" : ""}`}>
            {entry.memberName ?? entry.narration ?? category}
          </span>
          <span className="flex flex-wrap gap-1">
            <Badge>{category}</Badge>
            {entry.reversed ? <Badge tone="warn">{t("reversed")}</Badge> : null}
            {entry.reversesEntryId ? <Badge tone="warn">{t("reversal")}</Badge> : null}
          </span>
        </span>
        <span className="flex flex-col items-end gap-1">
          <span
            className={`font-serif text-lead ${entry.reversed ? "text-ink-muted line-through" : ""}`}
          >
            {money(entry.amountPaise)}
          </span>
          <span className="text-meta font-medium">{t(entry.direction)}</span>
          <span className="text-meta text-ink-muted">
            {t("balance", { amount: money(entry.balancePaise) })}
          </span>
        </span>
      </span>
    );
    return (
      <li key={entry.id} data-testid="cash-entry">
        {source ? (
          <Link href={source} className="block min-h-14">
            {body}
          </Link>
        ) : (
          body
        )}
        {entry.category === "opening" && !entry.reversesEntryId ? (
          <div className="px-4 pb-2">
            <CorrectionEntry
              viewer={{ id: session.memberId, role: session.role }}
              type="cash_entry"
              id={entry.id}
            />
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="font-serif text-title">{t("title")}</h1>

      <nav aria-label={t("accounts.label")} className="flex gap-2">
        {(["cash", "bank"] as const).map((key) => (
          <Link
            key={key}
            href={href({ account: key })}
            aria-current={account === key ? "page" : undefined}
            className={`inline-flex min-h-11 flex-1 items-center justify-center rounded-card border px-3 text-body ${
              account === key ? "border-accent bg-accent-soft font-medium" : "border-line"
            }`}
          >
            {t(`accounts.${key}`)}
          </Link>
        ))}
      </nav>

      <details className="rounded-card border border-line" open={filtered}>
        <summary className="flex min-h-12 cursor-pointer items-center px-4 text-body">
          {t("filters")}
        </summary>
        <form action="/cashbook" method="get" className="space-y-3 px-4 pb-4">
          <input type="hidden" name="account" value={account} />
          {(["from", "to"] as const).map((key) => (
            <label key={key} className="block space-y-1.5">
              <span className="block text-body font-medium">{t(key)}</span>
              <input
                type="date"
                name={key}
                defaultValue={(key === "from" ? from : to) ?? ""}
                className={inputClass}
              />
            </label>
          ))}
          <div className="flex gap-2">
            <button type="submit" className={`${buttonClass} flex-1`}>
              {t("apply")}
            </button>
            <Link
              href={href({ dates: false })}
              className="inline-flex min-h-12 flex-1 items-center justify-center rounded-card border border-line text-body"
            >
              {t("clear")}
            </Link>
          </div>
        </form>
      </details>

      <dl
        className="rounded-card border border-line bg-surface px-4 py-3"
        data-testid="cash-summary"
      >
        <dt className="text-meta text-ink-muted">{t("closing")}</dt>
        <dd className="font-serif text-money" data-testid="closing-balance">
          {money(book.closingPaise)}
        </dd>
        <dd className="text-meta text-ink-muted">
          {t("broughtForward")} {money(book.openingPaise)} · {t("totalIn")} {money(book.inPaise)} ·{" "}
          {t("totalOut")} {money(book.outPaise)}
        </dd>
      </dl>

      {book.entries.length === 0 ? (
        <p className="py-6 text-body text-ink-muted">
          {filtered ? t("emptyFiltered") : t("empty")}
        </p>
      ) : (
        <ul className="divide-y divide-line rounded-card border border-line bg-surface">
          {book.entries.map(line)}
        </ul>
      )}
    </div>
  );
}
