import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ExpenseBadge } from "@/components/expenses/expense-badge";
import { Badge } from "@/components/ui/badge";
import { buttonClass } from "@/components/ui/state-panel";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { dmy } from "@/lib/format";
import { formatRupees } from "@/lib/money";
import { istDate } from "@/lib/services/dues";
import { listExpenses, maySubmitExpense } from "@/lib/services/expenses";
import type { ExpenseStatus } from "@/lib/validation/expense.schema";

const CHIPS = ["all", "requested", "approved", "paid", "rejected"] as const;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** S17: expenses, newest first. Staff see everyone's; a member sees their own. */
export default async function ExpensesPage({ searchParams }: PageProps<"/expenses">) {
  const session = await requireSession();
  const [t, query] = await Promise.all([getTranslations("expenses"), searchParams]);
  const db = getDb();
  const viewer = { id: session.memberId, role: session.role };
  const staff = session.role !== "member";
  const raw = first(query.status);
  const status = CHIPS.find((c) => c === raw && c !== "all") as ExpenseStatus | undefined;

  const all = await listExpenses(db, { viewer });
  const shown = status ? all.filter((e) => e.status === status) : all;
  const chipText = {
    all: t("list.all"),
    requested: t("list.pending"),
    approved: t("list.approved"),
    paid: t("list.paid"),
    rejected: t("list.rejected"),
  };

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="font-serif text-title">{t("list.title")}</h1>

      {(await maySubmitExpense(db, viewer)) ? (
        <Link href="/expenses/new" className={`${buttonClass} w-full md:w-auto`}>
          {t("list.new")}
        </Link>
      ) : null}

      <nav aria-label={t("list.chipsLabel")} className="flex flex-wrap gap-2">
        {CHIPS.map((chip) => {
          const active = (status ?? "all") === chip;
          return (
            <Link
              key={chip}
              href={chip === "all" ? "/expenses" : `/expenses?status=${chip}`}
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
          {all.length > 0 ? t("list.empty") : staff ? t("list.none") : t("list.mineNone")}
        </p>
      ) : (
        <ul className="space-y-2">
          {shown.map((expense) => (
            <li key={expense.id}>
              <Link
                href={`/expenses/${expense.id}`}
                data-testid="expense-card"
                className="block space-y-1 rounded-card border border-line bg-surface p-4"
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0 text-lead font-medium break-words">
                    {staff ? expense.submitterName : expense.purpose}
                  </span>
                  <ExpenseBadge status={expense.status} label={t(`status.${expense.status}`)} />
                </span>
                <span className="block text-body">
                  {expense.category} · {formatRupees(expense.amountPaise)}
                </span>
                {staff ? (
                  <span className="block text-meta break-words text-ink-muted">
                    {expense.purpose}
                  </span>
                ) : null}
                <span className="block text-meta text-ink-muted">
                  {dmy(istDate(expense.createdAt))}
                </span>
                {expense.fundsAvailable ? <Badge tone="ok">{t("list.funds")}</Badge> : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
