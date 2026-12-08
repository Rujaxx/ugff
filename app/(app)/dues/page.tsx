import { isLeader } from "@/lib/auth/roles";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { DuesBadge } from "@/components/ui/dues-badge";
import { requireSession } from "@/lib/auth/server-session";
import { addMonths, currentPeriod, isWithinAdvanceLimit, monthKey } from "@/lib/dates";
import { getDb } from "@/lib/db/client";
import { dmy, monthLabel } from "@/lib/format";
import { toLocale } from "@/lib/i18n";
import { formatRupees } from "@/lib/money";
import {
  duesSummary,
  listDues,
  parsePeriod,
  type DueRow,
  type DueStatus,
} from "@/lib/services/dues";
import type { DueBadge } from "@/lib/services/members";

const FILTERS = ["all", "overdue", "partial", "paid"] as const;
type Filter = (typeof FILTERS)[number];

const BADGE: Record<DueStatus, DueBadge> = {
  upcoming: "none",
  due: "due",
  partial: "part",
  paid: "paid",
  overdue: "overdue",
};

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** S08: dues for a month. Staff see everyone; a member sees their own months. */
export default async function DuesPage({ searchParams }: PageProps<"/dues">) {
  const session = await requireSession();
  const staff = session.role !== "member";
  const [t, rawLocale, query] = await Promise.all([
    getTranslations("payments"),
    getLocale(),
    searchParams,
  ]);
  const locale = toLocale(rawLocale);
  const now = new Date();
  const here = currentPeriod(now);

  const asked = first(query.period);
  let period = monthKey(here);
  if (
    asked &&
    /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) &&
    isWithinAdvanceLimit(parsePeriod(asked), now)
  ) {
    period = asked;
  }
  const filterRaw = first(query.status);
  const filter: Filter = FILTERS.includes(filterRaw as Filter) ? (filterRaw as Filter) : "all";
  const search = (first(query.q) ?? "").trim().slice(0, 60);

  const db = getDb();
  const viewer = { id: session.memberId, role: session.role };
  const [summary, all] = await Promise.all([
    duesSummary(db, { viewer, period, now }),
    // A member's list is their whole history; staff see one month.
    listDues(db, { viewer, period: staff ? period : undefined, now }),
  ]);

  const rows = staff
    ? all.filter(
        (row) =>
          (filter === "all" || row.status === filter) &&
          (search === "" || row.memberName.toLowerCase().includes(search.toLowerCase())),
      )
    : all;

  const prev = monthKey(addMonths(parsePeriod(period), -1));
  const next = monthKey(addMonths(parsePeriod(period), 1));
  const canNext = isWithinAdvanceLimit(parsePeriod(next), now);
  const href = (p: string, extra: Record<string, string> = {}) => {
    const params = new URLSearchParams({ period: p, ...extra });
    return `/dues?${params.toString()}`;
  };
  const keep = (extra: Record<string, string>) => ({
    ...(search ? { q: search } : {}),
    ...(filter !== "all" ? { status: filter } : {}),
    ...extra,
  });

  const stat = (label: string, value: number) => (
    <div className="flex-1 rounded-card border border-line p-3 text-center">
      <p className="text-meta text-ink-muted">{label}</p>
      <p className="font-serif text-lead">{formatRupees(value)}</p>
    </div>
  );

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="font-serif text-title">{t("dues.title")}</h1>

      <nav aria-label={t("dues.month")} className="flex items-center justify-between gap-2">
        <Link
          href={href(prev, keep({}))}
          aria-label={t("dues.prevMonth")}
          className="inline-flex size-12 items-center justify-center rounded-card border border-line"
        >
          <ChevronLeft size={20} aria-hidden="true" />
        </Link>
        <p className="font-serif text-lead" aria-live="polite" data-testid="dues-month">
          {monthLabel(period, locale)}
        </p>
        {canNext ? (
          <Link
            href={href(next, keep({}))}
            aria-label={t("dues.nextMonth")}
            className="inline-flex size-12 items-center justify-center rounded-card border border-line"
          >
            <ChevronRight size={20} aria-hidden="true" />
          </Link>
        ) : (
          <span
            aria-hidden="true"
            className="inline-flex size-12 items-center justify-center rounded-card border border-line opacity-40"
          >
            <ChevronRight size={20} />
          </span>
        )}
      </nav>

      {staff ? (
        <div className="flex gap-2">
          {stat(t("dues.summary.expected"), summary.expectedPaise)}
          {stat(t("dues.summary.collected"), summary.collectedPaise)}
          {stat(t("dues.summary.pending"), summary.pendingPaise)}
        </div>
      ) : (
        <div className="flex gap-2">
          {stat(t("dues.summary.amount"), summary.expectedPaise)}
          {stat(t("dues.summary.paid"), summary.collectedPaise)}
          {stat(t("dues.summary.balance"), summary.pendingPaise)}
        </div>
      )}

      {isLeader(session.role) && (summary.noAmountCount ?? 0) > 0 ? (
        <p role="status" className="rounded-card border border-warn px-3 py-2 text-body text-warn">
          {t("dues.noAmount", { count: summary.noAmountCount ?? 0 })}
        </p>
      ) : null}

      {staff ? (
        <>
          <nav aria-label={t("dues.filters.label")} className="flex flex-wrap gap-2">
            {FILTERS.map((key) => (
              <Link
                key={key}
                href={href(period, {
                  ...(search ? { q: search } : {}),
                  ...(key !== "all" ? { status: key } : {}),
                })}
                aria-current={filter === key ? "page" : undefined}
                className={`inline-flex min-h-11 items-center rounded-card border px-3 text-body ${
                  filter === key ? "border-accent bg-accent-soft font-medium" : "border-line"
                }`}
              >
                {t(`dues.filters.${key}`)}
              </Link>
            ))}
          </nav>
          <form action="/dues" method="get" role="search" className="flex gap-2">
            <input type="hidden" name="period" value={period} />
            {filter !== "all" ? <input type="hidden" name="status" value={filter} /> : null}
            <input
              type="search"
              name="q"
              defaultValue={search}
              aria-label={t("dues.searchLabel")}
              placeholder={t("dues.searchLabel")}
              className="min-h-12 min-w-0 flex-1 rounded-card border border-line bg-surface px-3 text-body"
            />
            <button
              type="submit"
              className="min-h-12 rounded-card border border-line px-4 text-body"
            >
              {t("dues.searchGo")}
            </button>
          </form>
        </>
      ) : (
        <h2 className="font-serif text-lead">{t("dues.history")}</h2>
      )}

      {rows.length === 0 ? (
        <p className="text-body text-ink-muted">
          {!staff
            ? t("dues.emptyMember")
            : all.length === 0
              ? t("dues.empty")
              : t("dues.emptyFiltered")}
        </p>
      ) : (
        <ul className="divide-y divide-line rounded-card border border-line bg-surface">
          {rows.map((row) => (
            <DueCard key={row.id} row={row} staff={staff} locale={locale} t={t} />
          ))}
        </ul>
      )}
    </div>
  );
}

function DueCard({
  row,
  staff,
  locale,
  t,
}: {
  row: DueRow;
  staff: boolean;
  locale: "en" | "hi";
  t: Awaited<ReturnType<typeof getTranslations<"payments">>>;
}) {
  const title = staff ? row.memberName : monthLabel(row.period, locale);
  const heading = staff ? (
    <Link href={`/members/${row.memberId}`} className="text-body font-medium underline-offset-2">
      {title}
    </Link>
  ) : (
    <p className="text-body font-medium">{title}</p>
  );
  return (
    <li className="space-y-1 px-4 py-3" data-testid="due-row">
      <div className="flex items-start justify-between gap-2">
        {heading}
        <DuesBadge state={BADGE[row.status]} label={t(`dues.status.${row.status}`)} />
      </div>
      <p className="text-meta text-ink-muted">
        {t("dues.paidOf", {
          paid: formatRupees(row.paidPaise),
          amount: formatRupees(row.amountDuePaise),
        })}
        {row.balancePaise > 0
          ? ` · ${t("dues.balanceLeft", { balance: formatRupees(row.balancePaise) })}`
          : ""}
      </p>
      {row.status !== "paid" ? (
        <p className="text-meta text-ink-muted">{t("dues.dueBy", { date: dmy(row.dueDate) })}</p>
      ) : null}
      {row.lateFeePaise > 0 ? (
        <p className="text-meta text-bad" data-testid="late-fee">
          {t("dues.lateFee", {
            fee: formatRupees(row.lateFeePaise),
            days: row.lateFeeDays,
            owed: formatRupees(row.lateFeeOutstandingPaise),
          })}
        </p>
      ) : null}
    </li>
  );
}
