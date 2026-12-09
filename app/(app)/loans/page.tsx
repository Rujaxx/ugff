import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { LoanBadge } from "@/components/loans/loan-badge";
import { Badge } from "@/components/ui/badge";
import { secondaryButton } from "@/components/home/parts";
import { buttonClass } from "@/components/ui/state-panel";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { dmy } from "@/lib/format";
import { formatRupees } from "@/lib/money";
import { ACTIVE_LOAN_STATUSES, listLoans } from "@/lib/services/loans";
import type { LoanStatus } from "@/lib/validation/loan.schema";

const CHIPS = ["all", "requested", "approved", "disbursed", "closed"] as const;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** S14: loans, newest first. Staff see everyone's; a member sees their own. */
export default async function LoansPage({ searchParams }: PageProps<"/loans">) {
  const session = await requireSession();
  const [t, query] = await Promise.all([getTranslations("loans"), searchParams]);
  const staff = session.role !== "member";
  const raw = first(query.status);
  const status = CHIPS.find((c) => c === raw && c !== "all") as LoanStatus | undefined;

  const all = await listLoans(getDb(), { viewer: { id: session.memberId, role: session.role } });
  const mineActive = all.find(
    (l) => l.memberId === session.memberId && ACTIVE_LOAN_STATUSES.includes(l.status),
  );
  const shown = status ? all.filter((l) => l.status === status) : all;
  const chipText = {
    all: t("list.all"),
    requested: t("list.pending"),
    approved: t("list.approved"),
    disbursed: t("list.disbursed"),
    closed: t("list.closed"),
  };

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="font-serif text-title">{t("list.title")}</h1>

      {mineActive ? (
        <p className="text-meta text-ink-muted">{t("list.blocked")}</p>
      ) : (
        <Link href="/loans/new" className={`${buttonClass} w-full md:w-auto`}>
          {t("list.request")}
        </Link>
      )}

      {staff ? (
        <Link href="/loans/repayments" className={`${secondaryButton} w-full md:w-auto`}>
          {t("round.open")}
        </Link>
      ) : null}

      {staff ? (
        <Link href="/loans/behind" className={`${secondaryButton} w-full md:w-auto`}>
          {t("behind.open")}
        </Link>
      ) : null}

      <nav aria-label={t("list.chipsLabel")} className="flex flex-wrap gap-2">
        {CHIPS.map((chip) => {
          const active = (status ?? "all") === chip;
          return (
            <Link
              key={chip}
              href={chip === "all" ? "/loans" : `/loans?status=${chip}`}
              aria-current={active ? "page" : undefined}
              className={`inline-flex min-h-11 items-center rounded-card border px-3 text-body ${
                active ? "border-accent bg-accent-soft font-medium" : "border-line"
              }`}
            >
              {chipText[chip]}
            </Link>
          );
        })}
      </nav>

      {shown.length === 0 ? (
        <p className="py-6 text-body text-ink-muted">
          {!staff && all.length === 0 ? t("list.none") : t("list.empty")}
        </p>
      ) : (
        <ul className="space-y-2">
          {shown.map((loan) => (
            <li key={loan.id}>
              <Link
                href={`/loans/${loan.id}`}
                data-testid="loan-card"
                className="block space-y-1 rounded-card border border-line bg-surface p-4"
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="text-lead font-medium">
                    {staff ? loan.memberName : loan.purpose}
                  </span>
                  <LoanBadge status={loan.status} label={t(`status.${loan.status}`)} />
                </span>
                <span className="block text-body">
                  {t("list.asked", { amount: formatRupees(loan.requestedPaise) })}
                  {loan.approvedPaise === null
                    ? ""
                    : ` · ${t("list.approvedAmount", { amount: formatRupees(loan.approvedPaise) })}`}
                </span>
                {loan.status === "disbursed" ? (
                  <span className="block text-body">
                    {t("list.outstanding", { amount: formatRupees(loan.outstandingPaise) })}
                  </span>
                ) : null}
                {loan.nextDue ? (
                  <span className="block text-meta text-ink-muted">
                    {t("list.next", {
                      amount: formatRupees(loan.nextDue.amountPaise),
                      date: dmy(loan.nextDue.dueDate),
                    })}
                  </span>
                ) : null}
                {loan.overduePaise > 0 ? (
                  <span className="block text-meta text-bad">
                    {t("list.overdue", { amount: formatRupees(loan.overduePaise) })}
                  </span>
                ) : null}
                {loan.fundsAvailable ? <Badge tone="ok">{t("list.funds")}</Badge> : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
