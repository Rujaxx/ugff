import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { CorrectionEntry } from "@/components/corrections/correction-entry";
import { LoanBadge } from "@/components/loans/loan-badge";
import { RepaymentList } from "@/components/loans/repayment-list";
import { Badge, type Tone } from "@/components/ui/badge";
import { CancelRequest } from "@/components/ui/cancel-request";
import { PayoutSheet } from "@/components/ui/payout-sheet";
import { Timeline, type TimelineEvent } from "@/components/ui/timeline";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { fill } from "@/lib/fill";
import { dayTimeIst, dmy } from "@/lib/format";
import { AppError } from "@/lib/http/errors";
import { loadMessages, toLocale } from "@/lib/i18n";
import type { InstallmentStatus } from "@/lib/loan-schedule";
import { formatRupees } from "@/lib/money";
import { istDate } from "@/lib/services/dues";
import { borrowerSnapshot } from "@/lib/services/loan-insight";
import { getLoanDetail } from "@/lib/services/loans";
import { memberFigures } from "@/lib/services/member-figures";
import { getSettings } from "@/lib/services/settings";
import { Decision } from "./decision";
import { ApprovedActions } from "./approved-actions";
import { MoneyActions } from "./money-actions";
import { InstallmentActions } from "./installment-actions";
import { RecordRepayment } from "./record-repayment";

const INSTALLMENT_TONE: Record<InstallmentStatus, Tone> = {
  paid: "ok",
  partial: "info",
  due: "neutral",
  overdue: "bad",
};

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
  const decider = session.role === "chairman" || session.role === "vice_chairman";
  const viewer = { id: session.memberId, role: session.role };
  const snapshot =
    loan.viewer.canDecide && decider ? await borrowerSnapshot(db, viewer, loan.memberId) : null;
  const memberBalance =
    loan.viewer.canChangeSchedule && loan.status === "disbursed"
      ? (await memberFigures(db, loan.memberId, new Date())).balancePaise
      : null;

  const rows: [string, string][] = [
    [text.borrower, loan.memberName],
    [text.purpose, loan.purpose],
    [text.installmentsAsked, String(loan.installmentsRequested)],
    ...(loan.approvedPaise === null
      ? []
      : ([[text.asked, formatRupees(loan.requestedPaise)]] as [string, string][])),
    ...(loan.approvedPaise === null || loan.fileChargePaise === 0
      ? []
      : ([
          [text.fileCharge, formatRupees(loan.fileChargePaise)],
          [text.received, formatRupees(loan.netPaise!)],
          [text.repays, formatRupees(loan.owedPaise!)],
        ] as [string, string][])),
  ];

  const events: TimelineEvent[] = [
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

      <Timeline title={text.timeline} events={events} />
      {loan.payoutEntryId ? (
        <CorrectionEntry
          viewer={{ id: session.memberId, role: session.role }}
          type="cash_entry"
          id={loan.payoutEntryId}
          payout
        />
      ) : null}

      {loan.status === "approved" ? (
        <section className="space-y-1" aria-label={text.schedule} data-testid="schedule-later">
          <h2 className="font-serif text-lead">{text.schedule}</h2>
          <p className="text-body">{text.setAtPayout}</p>
          {loan.plannedMonthlyPaise !== null ? (
            <p className="text-body text-ink-muted">
              {fill(text.planned, { amount: formatRupees(loan.plannedMonthlyPaise) })}
            </p>
          ) : null}
          {loan.firstDueOn ? (
            <p className="text-body text-ink-muted">
              {fill(text.firstChosen, { date: dmy(loan.firstDueOn) })}
            </p>
          ) : null}
        </section>
      ) : null}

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
                {item.movedFrom ? (
                  <span className="w-full text-meta text-ink-muted">
                    {fill(labels.schedule.movedFrom, { date: dmy(item.movedFrom) })}
                  </span>
                ) : null}
                {loan.viewer.canChangeSchedule && item.status !== "paid" && item.paidPaise === 0 ? (
                  <InstallmentActions
                    loanId={loan.id}
                    seq={item.seq}
                    dueDate={item.dueDate}
                    today={today}
                    isLast={item.seq === loan.installments.length}
                    labels={labels.schedule}
                    common={labels.actions}
                  />
                ) : null}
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
          viewer={{ id: session.memberId, role: session.role }}
          needsConfirmation={settings.requireMemberConfirmation}
        />
      ) : null}

      {loan.status === "disbursed" && loan.outstandingPaise > 0 ? (
        <section
          data-testid="payoff-card"
          className="space-y-2 rounded-card border border-line bg-surface p-4"
        >
          <h2 className="font-serif text-lead">
            {fill(labels.payoff.card, { amount: formatRupees(loan.outstandingPaise) })}
          </h2>
          <p className="text-body text-ink-muted">
            {loan.pendingPaise > 0 ? labels.payoff.waiting : labels.payoff.cardBody}
          </p>
          {loan.viewer.canRecordRepayment && loan.pendingPaise === 0 ? (
            <RecordRepayment
              loanId={loan.id}
              borrower={loan.memberName}
              availablePaise={loan.outstandingPaise}
              suggestedPaise={loan.outstandingPaise}
              today={today}
              earliest={loan.disbursedOn!}
              needsConfirmation={settings.requireMemberConfirmation}
              labels={labels.repay}
              methods={messages.payments.methods}
              common={labels.actions}
              payoff={labels.payoff}
            />
          ) : null}
        </section>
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

      {snapshot ? (
        <section
          data-testid="borrower-snapshot"
          className="space-y-2 rounded-card border border-line bg-surface p-4"
        >
          <h2 className="font-serif text-lead">{labels.snapshot.title}</h2>
          <dl className="divide-y divide-line">
            {(
              [
                [labels.snapshot.balance, formatRupees(snapshot.balancePaise)],
                [labels.snapshot.dues, formatRupees(snapshot.unpaidDuesPaise)],
                [labels.snapshot.fees, formatRupees(snapshot.unpaidLateFeesPaise)],
                [
                  labels.snapshot.loans,
                  `${snapshot.loansTaken} (${snapshot.loansClosed} ${labels.snapshot.closed})`,
                ],
                [labels.snapshot.late, String(snapshot.latePaidInstallments)],
              ] as [string, string][]
            ).map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3 py-2">
                <dt className="text-ink-muted">{label}</dt>
                <dd className="text-right">{value}</dd>
              </div>
            ))}
          </dl>
        </section>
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
          labels={labels.approve}
          common={labels.actions}
        />
      ) : null}

      {loan.viewer.canDisburse && balance !== null ? (
        <PayoutSheet
          url={`/api/loans/${loan.id}/disburse`}
          dateField="disbursedOn"
          amount={formatRupees(loan.netPaise!)}
          balancePaise={balance}
          today={today}
          earliest={istDate(loan.decidedAt!)}
          labels={labels.disburse}
          common={labels.actions}
        />
      ) : null}

      {loan.viewer.canChangeSchedule && memberBalance !== null && loan.outstandingPaise > 0 ? (
        <MoneyActions
          loanId={loan.id}
          borrower={loan.memberName}
          owedPaise={loan.outstandingPaise}
          memberBalancePaise={memberBalance}
          maxCount={settings.loanMaxInstallments ?? 60}
          today={today}
          labels={labels.restructure}
          settle={labels.settle}
          common={labels.actions}
        />
      ) : null}

      {loan.viewer.canWithdraw ? (
        <ApprovedActions
          loanId={loan.id}
          canEdit={loan.viewer.canEditApproval}
          requestedPaise={loan.requestedPaise}
          approvedPaise={loan.approvedPaise!}
          installments={loan.installmentsApproved ?? loan.installmentsRequested}
          firstDueOn={loan.firstDueOn}
          balancePaise={balance}
          maxCount={settings.loanMaxInstallments ?? 60}
          today={today}
          labels={labels.changeApproval}
          common={labels.actions}
        />
      ) : null}

      {loan.viewer.canCancel ? (
        <CancelRequest
          url={`/api/loans/${loan.id}/cancel`}
          labels={labels.actions}
          body={fill(labels.actions.cancelBody, { amount: formatRupees(loan.requestedPaise) })}
        />
      ) : null}
    </div>
  );
}
