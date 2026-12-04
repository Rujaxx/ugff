import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { LoanBadge } from "@/components/loans/loan-badge";
import { RepaymentList } from "@/components/loans/repayment-list";
import { Badge, type Tone } from "@/components/ui/badge";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { fill } from "@/lib/fill";
import { dayTimeIst, dmy } from "@/lib/format";
import { AppError } from "@/lib/http/errors";
import { loadMessages, toLocale } from "@/lib/i18n";
import { addMonthsToDate, type InstallmentStatus } from "@/lib/loan-schedule";
import { formatRupees } from "@/lib/money";
import { istDate } from "@/lib/services/dues";
import { getLoanDetail } from "@/lib/services/loans";
import { getSettings } from "@/lib/services/settings";
import { CancelRequest } from "./cancel-request";
import { Decision } from "./decision";
import { Disburse } from "./disburse";
import { RecordRepayment } from "./record-repayment";

const INSTALLMENT_TONE: Record<InstallmentStatus, Tone> = {
  paid: "ok",
  partial: "info",
  due: "neutral",
  overdue: "bad",
};

interface Event {
  key: string;
  label: string;
  who: string | null;
  when: string;
  note?: string | null;
  open?: boolean;
}

/** S16: one loan, what happened to it and what this viewer may do with it. */
export default async function LoanPage({ params, searchParams }: PageProps<"/loans/[id]">) {
  const session = await requireSession();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = getDb();
  const loan = await getLoanDetail(db, { id: session.memberId, role: session.role }, id).catch(
    (error: unknown) => {
      if (error instanceof AppError && error.code === "not_found") notFound();
      throw error;
    },
  );
  const messages = await loadMessages(toLocale(await getLocale()));
  const labels = messages.loans;
  const text = labels.detail;
  const settings = await getSettings(db);
  const justAsked = (await searchParams).requested === "1" && loan.status === "requested";
  const today = istDate(new Date());
  const balance = loan.fundBalancePaise;
  const waiting = loan.status === "requested" || loan.status === "approved";
  const decider = session.role === "owner" || session.role === "president";

  const rows: [string, string][] = [
    [text.borrower, loan.memberName],
    [text.purpose, loan.purpose],
    [text.installmentsAsked, String(loan.installmentsRequested)],
    ...(loan.approvedPaise === null
      ? []
      : ([[text.asked, formatRupees(loan.requestedPaise)]] as [string, string][])),
  ];

  const events: Event[] = [
    {
      key: "requested",
      label: text.requested,
      who: loan.memberName,
      when: dayTimeIst(loan.createdAt),
    },
  ];
  if (loan.status === "requested") {
    events.push({
      key: "waiting",
      label: fill(text.decisionBy, { role: text[loan.approverRole] }),
      who: null,
      when: "",
      open: true,
    });
  } else if (loan.status === "cancelled") {
    events.push({ key: "cancelled", label: text.cancelledEvent, who: loan.memberName, when: "" });
  } else if (loan.decidedAt) {
    events.push({
      key: "decided",
      label: loan.status === "rejected" ? text.rejectedEvent : text.approvedEvent,
      who: loan.decidedBy,
      when: dayTimeIst(loan.decidedAt),
      note: loan.decisionNote,
    });
  }
  if (loan.disbursedOn) {
    events.push({
      key: "paid-out",
      label: text.paidOutEvent,
      who: loan.disbursedBy,
      when: dmy(loan.disbursedOn),
      note: [
        loan.disbursementMethod
          ? labels.disburse[loan.disbursementMethod as "cash" | "upi" | "bank"]
          : "",
        loan.disbursementRef,
      ]
        .filter(Boolean)
        .join(" · "),
    });
  }
  if (loan.status === "closed") {
    const last = loan.repayments.find((r) => r.status === "verified");
    events.push({
      key: "closed",
      label: text.closedEvent,
      who: null,
      when: last?.verifiedAt ? dayTimeIst(last.verifiedAt) : "",
    });
  }

  return (
    <div className="mx-auto max-w-xl space-y-5 pb-4">
      <Link href="/loans" className="inline-flex min-h-11 items-center text-body underline">
        {text.back}
      </Link>
      <header className="space-y-2 text-center">
        <h1 className="sr-only">{text.title}</h1>
        <p className="text-meta text-ink-muted">
          {loan.approvedPaise === null ? text.asked : text.approved}
        </p>
        <p className="font-serif text-money" data-testid="loan-amount">
          {formatRupees(loan.approvedPaise ?? loan.requestedPaise)}
        </p>
        <LoanBadge status={loan.status} label={labels.status[loan.status]} />
      </header>

      {justAsked ? (
        <p role="status" className="rounded-card border border-ok px-3 py-2 text-body text-ok">
          {text.notified}
        </p>
      ) : null}

      {loan.status === "disbursed" || loan.status === "closed" ? (
        <section className="rounded-card border border-line bg-surface p-4 text-center">
          <p className="text-meta text-ink-muted">{text.outstanding}</p>
          <p className="font-serif text-title" data-testid="outstanding">
            {formatRupees(loan.outstandingPaise)}
          </p>
          {loan.pendingPaise > 0 ? (
            <p className="text-meta text-info">
              {text.waiting}: {formatRupees(loan.pendingPaise)}
            </p>
          ) : null}
        </section>
      ) : null}

      <dl className="divide-y divide-line rounded-card border border-line bg-surface">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3 px-4 py-3">
            <dt className="shrink-0 text-ink-muted">{label}</dt>
            <dd className="text-right break-words">{value}</dd>
          </div>
        ))}
      </dl>

      {waiting && balance !== null ? (
        <section className="space-y-2 rounded-card border border-info px-4 py-3">
          <p className="text-body" data-testid="group-balance">
            {fill(text.balance, { amount: formatRupees(balance) })}
          </p>
          {loan.fundsAvailable ? (
            <Badge tone="ok">{text.funds}</Badge>
          ) : (
            <p className="text-meta text-ink-muted">{text.noFunds}</p>
          )}
        </section>
      ) : null}

      <section className="space-y-2" aria-label={text.timeline}>
        <h2 className="font-serif text-lead">{text.timeline}</h2>
        <ol className="space-y-2">
          {events.map((event) => (
            <li key={event.key} className="flex gap-3 text-body">
              <span
                aria-hidden="true"
                className={`mt-2 size-2 shrink-0 rounded-full border border-accent ${
                  event.open ? "" : "bg-accent"
                }`}
              />
              <span className="min-w-0 flex-1 break-words">
                {event.label}
                {event.who ? <span className="text-ink-muted"> · {event.who}</span> : null}
                {event.note ? (
                  <span className="block text-meta text-ink-muted">{event.note}</span>
                ) : null}
              </span>
              <span className="text-meta text-ink-muted">{event.when}</span>
            </li>
          ))}
        </ol>
      </section>

      {loan.installments.length > 0 ? (
        <section className="space-y-2" aria-label={text.schedule}>
          <h2 className="font-serif text-lead">{text.schedule}</h2>
          <ul className="divide-y divide-line rounded-card border border-line bg-surface">
            {loan.installments.map((item) => (
              <li
                key={item.seq}
                data-testid="installment"
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
              >
                <span>{dmy(item.dueDate)}</span>
                <span className="font-medium">{formatRupees(item.amountPaise)}</span>
                <Badge tone={INSTALLMENT_TONE[item.status]}>{text.inst[item.status]}</Badge>
                {item.status !== "paid" && item.paidPaise > 0 ? (
                  <span className="w-full text-meta text-ink-muted">
                    {fill(text.instPaid, { amount: formatRupees(item.paidPaise) })}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {loan.disbursedOn ? (
        <RepaymentList
          loan={loan}
          messages={messages}
          viewerId={session.memberId}
          needsConfirmation={settings.requireMemberConfirmation}
        />
      ) : null}

      {loan.viewer.canRecordRepayment && loan.outstandingPaise > loan.pendingPaise ? (
        <RecordRepayment
          loanId={loan.id}
          borrower={loan.memberName}
          availablePaise={loan.outstandingPaise - loan.pendingPaise}
          suggestedPaise={Math.min(
            loan.overduePaise || loan.nextDue?.amountPaise || loan.outstandingPaise,
            loan.outstandingPaise - loan.pendingPaise,
          )}
          today={today}
          earliest={loan.disbursedOn!}
          needsConfirmation={settings.requireMemberConfirmation}
          labels={labels.repay}
          methods={messages.payments.methods}
          common={labels.actions}
        />
      ) : null}

      {loan.viewer.isBorrower && decider && loan.status === "requested" ? (
        <p className="text-body text-ink-muted">{text.own}</p>
      ) : null}

      {loan.viewer.canDecide && balance !== null ? (
        <Decision
          loanId={loan.id}
          borrower={loan.memberName}
          requestedPaise={loan.requestedPaise}
          balancePaise={balance}
          startCount={Math.min(loan.installmentsRequested, settings.loanMaxInstallments ?? 60)}
          maxCount={settings.loanMaxInstallments ?? 60}
          today={today}
          firstDue={addMonthsToDate(today, 1)}
          labels={labels.approve}
          common={labels.actions}
        />
      ) : null}

      {loan.viewer.canDisburse && balance !== null ? (
        <Disburse
          loanId={loan.id}
          amount={formatRupees(loan.approvedPaise!)}
          balancePaise={balance}
          today={today}
          earliest={istDate(loan.decidedAt!)}
          labels={labels.disburse}
          common={labels.actions}
        />
      ) : null}

      {loan.viewer.canCancel ? (
        <CancelRequest
          loanId={loan.id}
          labels={labels.actions}
          body={fill(labels.actions.cancelBody, { amount: formatRupees(loan.requestedPaise) })}
        />
      ) : null}
    </div>
  );
}
