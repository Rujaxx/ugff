import Link from "next/link";
import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { fill } from "@/lib/fill";
import { dmy } from "@/lib/format";
import { loadMessages, toLocale } from "@/lib/i18n";
import { formatRupees } from "@/lib/money";
import { istDate } from "@/lib/services/dues";
import { listLoans } from "@/lib/services/loans";
import { getSettings } from "@/lib/services/settings";
import { RoundSheet } from "./round-sheet";

/** CAS-21: record a round of loan repayments, one row per loan still owing. */
export default async function RepaymentRoundPage() {
  const session = await requireSession();
  if (session.role === "member") redirect("/forbidden");
  const db = getDb();
  const [messages, settings, loans] = await Promise.all([
    getLocale().then((l) => loadMessages(toLocale(l))),
    getSettings(db),
    listLoans(db, { viewer: { id: session.memberId, role: session.role }, status: "disbursed" }),
  ]);
  const text = messages.loans.round;

  const rows = loans
    .map((loan) => {
      const available = loan.outstandingPaise - loan.pendingPaise;
      return {
        loanId: loan.id,
        name: loan.memberName,
        availablePaise: available,
        suggestedPaise: Math.min(
          loan.overduePaise || loan.nextDue?.amountPaise || available,
          available,
        ),
        earliest: loan.disbursedOn!,
        overdue: loan.overduePaise > 0,
        meta: [
          loan.overduePaise > 0
            ? fill(text.overdue, { amount: formatRupees(loan.overduePaise) })
            : loan.nextDue
              ? fill(text.next, {
                  amount: formatRupees(loan.nextDue.amountPaise),
                  date: dmy(loan.nextDue.dueDate),
                })
              : "",
          fill(text.owed, { amount: formatRupees(available) }),
        ]
          .filter(Boolean)
          .join(" · "),
      };
    })
    .filter((row) => row.availablePaise > 0)
    .sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.name.localeCompare(b.name));

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Link href="/loans" className="inline-flex min-h-11 items-center text-body underline">
        {messages.loans.detail.back}
      </Link>
      <h1 className="font-serif text-title">{text.title}</h1>
      <p className="text-meta text-ink-muted">
        {settings.requireMemberConfirmation
          ? messages.loans.repay.pendingNote
          : messages.loans.repay.postedNote}
      </p>
      <RoundSheet
        rows={rows}
        today={istDate(new Date())}
        labels={text}
        dateError={messages.loans.repay.errDate}
        methods={messages.payments.methods}
      />
    </div>
  );
}
