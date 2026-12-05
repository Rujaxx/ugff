import { CorrectionEntry } from "@/components/corrections/correction-entry";
import { PaymentActions } from "@/components/payments/payment-actions";
import { Badge, type Tone } from "@/components/ui/badge";
import { fill } from "@/lib/fill";
import { dmy } from "@/lib/format";
import type { Messages } from "@/lib/i18n";
import { formatRupees } from "@/lib/money";
import type { Viewer } from "@/lib/services/dues";
import type { LoanDetail, LoanRepaymentLine } from "@/lib/services/loans";

const TONE: Record<string, Tone> = {
  pending_verification: "info",
  verified: "neutral",
  rejected: "bad",
  reversed: "neutral",
};

type Status = "pending_verification" | "verified" | "rejected" | "reversed";
type Action = "confirm" | "dispute" | "verify" | "reject" | "clear-dispute";

/** The money paid back on one loan, newest first, each with what this viewer may do about it. */
export function RepaymentList({
  loan,
  messages,
  viewer,
  needsConfirmation,
}: {
  loan: LoanDetail;
  messages: Messages;
  viewer: Viewer;
  needsConfirmation: boolean;
}) {
  const text = messages.loans.detail;
  const repay = messages.loans.repay;
  const payments = messages.payments;

  /** The same rules as for a payment: the recorder cannot verify their own while confirmation is ON. */
  function actionsFor(r: LoanRepaymentLine): Action[] {
    const pending = r.status === "pending_verification";
    const verified = r.status === "verified";
    const disputed = r.memberResponse === "disputed";
    const selfBlocked = needsConfirmation && r.recordedBy.id === viewer.id;
    const actions: Action[] = [];
    if (loan.viewer.isBorrower && pending) actions.push("confirm");
    if (loan.viewer.canVerify && pending && !selfBlocked) actions.push("verify", "reject");
    if (loan.viewer.canVerify && verified && disputed && !selfBlocked) {
      actions.push("clear-dispute");
    }
    if (loan.viewer.isBorrower && (pending || verified) && !disputed) actions.push("dispute");
    return actions;
  }

  function labelsFor(r: LoanRepaymentLine) {
    const values = {
      amount: formatRupees(r.amountPaise),
      name: loan.memberName,
      date: dmy(r.paidOn),
    };
    return Object.fromEntries(
      Object.entries(repay.actions).map(([key, value]) => [key, fill(value, values)]),
    ) as typeof repay.actions;
  }

  return (
    <section className="space-y-2" aria-label={text.repayments}>
      <h2 className="font-serif text-lead">{text.repayments}</h2>
      {loan.repayments.length === 0 ? (
        <p className="text-body text-ink-muted">{text.noRepayments}</p>
      ) : (
        <ul className="divide-y divide-line rounded-card border border-line bg-surface">
          {loan.repayments.map((r) => {
            const actions = actionsFor(r);
            const waiting = r.status === "pending_verification" && actions.length === 0;
            return (
              <li key={r.id} data-testid="repayment" className="space-y-2 px-4 py-3">
                <p className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{formatRupees(r.amountPaise)}</span>
                  <span className="flex gap-2">
                    <Badge tone={TONE[r.status] ?? "neutral"}>
                      {r.reversesRepaymentId
                        ? payments.list.reversal
                        : payments.list.status[r.status as Status]}
                    </Badge>
                    {r.memberResponse === "disputed" ? (
                      <Badge tone="bad">{payments.list.status.disputed}</Badge>
                    ) : null}
                  </span>
                </p>
                <p className="text-meta break-words text-ink-muted">
                  {[
                    dmy(r.paidOn),
                    payments.methods[r.method as "cash" | "upi" | "bank"],
                    r.reference,
                    r.receiptNo,
                    r.recordedBy.name,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {r.rejectReason ? (
                  <p className="text-meta break-words text-bad">
                    {fill(repay.rejected, { reason: r.rejectReason })}
                  </p>
                ) : null}
                {r.memberResponse === "disputed" && r.disputeNote ? (
                  <p className="text-meta break-words text-bad">
                    {fill(repay.disputed, { note: r.disputeNote })}
                  </p>
                ) : null}
                {waiting ? (
                  <p className="text-meta text-ink-muted">
                    {fill(repay.waiting, { name: loan.memberName })}
                  </p>
                ) : null}
                {r.status === "verified" || (r.status === "reversed" && !r.reversesRepaymentId) ? (
                  <CorrectionEntry viewer={viewer} type="loan_repayment" id={r.id} />
                ) : null}
                {actions.length > 0 ? (
                  <PaymentActions
                    endpoint={`/api/loan-repayments/${r.id}`}
                    actions={actions}
                    labels={labelsFor(r)}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
