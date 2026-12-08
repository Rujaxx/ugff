import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { AnnouncementsPanel } from "@/components/announcements/home-panel";
import { card, list, Panel, quietLink, RowLink, Tile } from "@/components/home/parts";
import { LoanBadge } from "@/components/loans/loan-badge";
import { Badge } from "@/components/ui/badge";
import type { Session } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { dmy, monthLabel } from "@/lib/format";
import { toLocale } from "@/lib/i18n";
import { formatRupees } from "@/lib/money";
import { fundView } from "@/lib/services/cashbook";
import { ownMonth } from "@/lib/services/dashboard";
import { listExpenses, maySubmitExpense } from "@/lib/services/expenses";
import { ACTIVE_LOAN_STATUSES, listLoans } from "@/lib/services/loans";
import { listPayments } from "@/lib/services/payment-queries";

type Method = "cash" | "upi" | "bank";
type Status = "pending_verification" | "verified" | "rejected" | "reversed";

/** S03: my month, the group fund total and my last payments. */
export async function MemberHome({ session }: { session: Session }) {
  const db = getDb();
  const viewer = { id: session.memberId, role: session.role };
  const now = new Date();
  const [t, tp, td, tl, rawLocale] = await Promise.all([
    getTranslations("home"),
    getTranslations("payments"),
    getTranslations("payments.dues"),
    getTranslations("loans"),
    getLocale(),
  ]);
  const locale = toLocale(rawLocale);
  const month = await ownMonth(db, viewer, now);
  const fund = await fundView(db, viewer);
  const recent = (await listPayments(db, { viewer: { ...viewer, role: "member" }, limit: 3 }))
    .items;
  const loan = (await listLoans(db, { viewer: { ...viewer, role: "member" }, now })).find((l) =>
    ACTIVE_LOAN_STATUSES.includes(l.status),
  );
  // A member's way to expenses: there while they may submit one, or have submitted one before.
  const maySubmit = await maySubmitExpense(db, viewer);
  const spent = (await listExpenses(db, { viewer: { ...viewer, role: "member" } })).length;
  const due = month.current;
  const paidInFull = due?.status === "paid";

  return (
    <>
      <AnnouncementsPanel viewer={viewer} />
      <Link
        href="/dues"
        data-testid="month-card"
        className={`${card} block space-y-1 ${paidInFull ? "!bg-accent-soft" : ""}`}
      >
        <span className="flex items-center justify-between gap-2">
          <span className="text-body font-medium">{monthLabel(month.period, locale)}</span>
          {due ? (
            <Badge tone={due.status === "overdue" ? "bad" : "neutral"}>
              {td(`status.${due.status}`)}
            </Badge>
          ) : null}
        </span>
        {due ? (
          <>
            <span className="block font-serif text-money">{formatRupees(due.amountDuePaise)}</span>
            <span className="block text-body">
              {paidInFull
                ? t("month.paidFull")
                : t("month.paidBalance", {
                    paid: formatRupees(due.paidPaise),
                    balance: formatRupees(due.balancePaise),
                  })}
            </span>
            {paidInFull ? null : (
              <span className="block text-meta text-ink-muted">
                {t("month.onTime", { date: dmy(due.dueDate) })}
              </span>
            )}
          </>
        ) : (
          <span className="block text-body">{t("month.none")}</span>
        )}
        {month.arrearsPaise > 0 ? (
          <span className="block text-body text-bad">
            {t("month.arrears", { amount: formatRupees(month.arrearsPaise) })}
          </span>
        ) : null}
      </Link>
      <p className="text-meta text-ink-muted">{t("month.hint")}</p>

      {loan ? (
        <Link
          href={`/loans/${loan.id}`}
          data-testid="loan-card-home"
          className={`${card} block space-y-1`}
        >
          <span className="flex items-center justify-between gap-2">
            <span className="text-body font-medium">{t("loans.mine")}</span>
            <LoanBadge status={loan.status} label={tl(`status.${loan.status}`)} />
          </span>
          <span className="block font-serif text-title">
            {formatRupees(
              loan.status === "disbursed"
                ? loan.outstandingPaise
                : (loan.approvedPaise ?? loan.requestedPaise),
            )}
          </span>
          {loan.nextDue ? (
            <span className="block text-meta text-ink-muted">
              {tl("list.next", {
                amount: formatRupees(loan.nextDue.amountPaise),
                date: dmy(loan.nextDue.dueDate),
              })}
            </span>
          ) : null}
          {loan.pendingPaise > 0 ? (
            <span className="block text-body text-info">
              {t("loans.confirm", { amount: formatRupees(loan.pendingPaise) })}
            </span>
          ) : null}
        </Link>
      ) : null}

      <Tile label={t("fund.title")} value={formatRupees(fund.totalPaise)} testId="fund-tile" />

      {maySubmit || spent > 0 ? (
        <Panel title={t("expenses.title")} testId="home-expenses">
          <ul className={list}>
            <RowLink href="/expenses">
              <span className="text-body">{t("expenses.mine")}</span>
              <span className="font-serif text-title">{spent}</span>
            </RowLink>
            {maySubmit ? (
              <RowLink href="/expenses/new">
                <span className="text-body">{t("expenses.new")}</span>
              </RowLink>
            ) : null}
          </ul>
        </Panel>
      ) : null}

      <Panel
        title={t("recent.title")}
        aside={
          <Link href="/payments" className={quietLink}>
            {t("recent.all")}
          </Link>
        }
      >
        {recent.length === 0 ? (
          <p className="text-body text-ink-muted">{t("recent.empty")}</p>
        ) : (
          <ul className={list}>
            {recent.map((p) => (
              <RowLink key={p.id} href={`/payments/${p.id}`}>
                <span>
                  <span className="block text-body">
                    {dmy(p.paidOn)} · {tp(`methods.${p.method as Method}`)}
                  </span>
                  <span className="block text-meta text-ink-muted">
                    {tp(`list.status.${p.status as Status}`)}
                  </span>
                </span>
                <span className="font-serif text-lead">{formatRupees(p.amountPaise)}</span>
              </RowLink>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
