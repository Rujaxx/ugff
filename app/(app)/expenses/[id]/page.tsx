import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { CorrectionEntry } from "@/components/corrections/correction-entry";
import { ExpenseBadge } from "@/components/expenses/expense-badge";
import { Badge } from "@/components/ui/badge";
import { CancelRequest } from "@/components/ui/cancel-request";
import { PayoutSheet } from "@/components/ui/payout-sheet";
import { Timeline, type TimelineEvent } from "@/components/ui/timeline";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { fill } from "@/lib/fill";
import { dayTimeIst, dmy } from "@/lib/format";
import { AppError } from "@/lib/http/errors";
import { loadMessages, toLocale } from "@/lib/i18n";
import { formatRupees } from "@/lib/money";
import { istDate } from "@/lib/services/dues";
import { getExpense } from "@/lib/services/expenses";
import { Decision } from "./decision";

/** S17: one expense, what happened to it and what this viewer may do with it. */
export default async function ExpensePage({ params, searchParams }: PageProps<"/expenses/[id]">) {
  const session = await requireSession();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const viewer = { id: session.memberId, role: session.role };
  const expense = await getExpense(getDb(), viewer, id).catch((error: unknown) => {
    if (error instanceof AppError && error.code === "not_found") notFound();
    throw error;
  });
  const labels = (await loadMessages(toLocale(await getLocale()))).expenses;
  const text = labels.detail;
  const justAsked = (await searchParams).requested === "1" && expense.status === "requested";
  const today = istDate(new Date());
  const amount = formatRupees(expense.amountPaise);
  const balance = expense.fundBalancePaise;
  const waiting = expense.status === "requested" || expense.status === "approved";
  const leader = session.role === "chairman" || session.role === "vice_chairman";

  const rows: [string, string][] = [
    [text.submitter, expense.submitterName],
    [text.category, expense.category],
    [text.purpose, expense.purpose],
  ];

  const events: TimelineEvent[] = [
    {
      key: "requested",
      label: text.requested,
      who: expense.submitterName,
      when: dayTimeIst(expense.createdAt),
    },
  ];
  if (expense.status === "requested") {
    events.push({
      key: "waiting",
      label: fill(text.decisionBy, { role: text[expense.approverRole] }),
      who: null,
      when: "",
      open: true,
    });
  } else if (expense.status === "cancelled") {
    events.push({
      key: "cancelled",
      label: text.cancelledEvent,
      who: expense.submitterName,
      when: "",
    });
  } else if (expense.decidedAt) {
    events.push({
      key: "decided",
      label: expense.status === "rejected" ? text.rejectedEvent : text.approvedEvent,
      who: expense.decidedBy,
      when: dayTimeIst(expense.decidedAt),
      note: expense.decisionNote,
    });
  }
  if (expense.status === "approved") {
    events.push({ key: "to-pay", label: text.toPayEvent, who: null, when: "", open: true });
  }
  if (expense.paidOn) {
    events.push({
      key: "paid",
      label: text.paidEvent,
      who: expense.paidBy,
      when: dmy(expense.paidOn),
      note: [
        expense.method ? labels.pay[expense.method as "cash" | "upi" | "bank"] : "",
        expense.reference,
      ]
        .filter(Boolean)
        .join(" · "),
    });
  }

  return (
    <div className="mx-auto max-w-xl space-y-5 pb-4">
      <Link href="/expenses" className="inline-flex min-h-11 items-center text-body underline">
        {text.back}
      </Link>
      <header className="space-y-2 text-center">
        <h1 className="sr-only">{text.title}</h1>
        <p className="text-meta text-ink-muted">{text.amount}</p>
        <p className="font-serif text-money" data-testid="expense-amount">
          {amount}
        </p>
        <ExpenseBadge status={expense.status} label={labels.status[expense.status]} />
      </header>

      {justAsked ? (
        <p role="status" className="rounded-card border border-ok px-3 py-2 text-body text-ok">
          {text.notified}
        </p>
      ) : null}

      <dl className="divide-y divide-line rounded-card border border-line bg-surface">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3 px-4 py-3">
            <dt className="shrink-0 text-ink-muted">{label}</dt>
            <dd className="min-w-0 text-right break-words">{value}</dd>
          </div>
        ))}
      </dl>

      {waiting && balance !== null ? (
        <section className="space-y-2 rounded-card border border-info px-4 py-3">
          <p className="text-body" data-testid="group-balance">
            {fill(text.balance, { amount: formatRupees(balance) })}
          </p>
          {expense.fundsAvailable ? (
            <Badge tone="ok">{text.funds}</Badge>
          ) : (
            <p className="text-meta text-ink-muted">{text.noFunds}</p>
          )}
        </section>
      ) : null}

      <Timeline title={text.timeline} events={events} />
      {expense.paidOn ? <CorrectionEntry viewer={viewer} type="expense" id={expense.id} /> : null}

      {expense.viewer.isSubmitter && leader && expense.status === "requested" ? (
        <p className="text-body text-ink-muted">{text.own}</p>
      ) : null}

      {expense.viewer.canDecide && balance !== null ? (
        <Decision
          expenseId={expense.id}
          name={expense.submitterName}
          amount={amount}
          overBalance={expense.amountPaise > balance}
          balance={formatRupees(balance)}
          labels={labels.decide}
          common={labels.actions}
        />
      ) : null}

      {expense.viewer.canPay && balance !== null ? (
        <PayoutSheet
          url={`/api/expenses/${expense.id}/pay`}
          dateField="paidOn"
          amount={amount}
          balancePaise={balance}
          today={today}
          earliest={istDate(expense.decidedAt!)}
          labels={labels.pay}
          common={labels.actions}
        />
      ) : null}

      {expense.viewer.canCancel ? (
        <CancelRequest
          url={`/api/expenses/${expense.id}/cancel`}
          labels={labels.actions}
          body={fill(labels.actions.cancelBody, { amount })}
        />
      ) : null}
    </div>
  );
}
