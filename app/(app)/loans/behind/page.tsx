import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { dmy } from "@/lib/format";
import { formatRupees } from "@/lib/money";
import { loansBehindSchedule } from "@/lib/services/loan-insight";

/** S14b: loans with an installment past its date. Staff only. No penalty is added. */
export default async function LoansBehindPage() {
  const session = await requireSession();
  if (session.role === "member") redirect("/forbidden");
  const t = await getTranslations("loans.behind");
  const rows = await loansBehindSchedule(getDb(), { id: session.memberId, role: session.role });

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Link href="/loans" className="inline-flex min-h-11 items-center text-body underline">
        {t("back")}
      </Link>
      <h1 className="font-serif text-title">{t("title")}</h1>
      <p className="text-meta text-ink-muted">{t("note")}</p>
      {rows.length === 0 ? (
        <p className="py-6 text-body text-ink-muted">{t("none")}</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li key={row.loanId}>
              <Link
                href={`/loans/${row.loanId}`}
                data-testid="behind-card"
                className="block space-y-1 rounded-card border border-line bg-surface p-4"
              >
                <span className="block text-lead font-medium">{row.memberName}</span>
                <span className="block text-body text-bad">
                  {t("overdue", { amount: formatRupees(row.overduePaise), days: row.daysLate })}
                </span>
                {row.nextDue ? (
                  <span className="block text-meta text-ink-muted">
                    {t("next", {
                      amount: formatRupees(row.nextDue.amountPaise),
                      date: dmy(row.nextDue.dueDate),
                    })}
                  </span>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
